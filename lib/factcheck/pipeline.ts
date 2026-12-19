import { toWesternDigits } from "../digits";
import type { AiFailure, FactCheckAI } from "./ai";
import { checkSources, normalizeUrl } from "./origins";
import { allowedDomains } from "./outlets";
import { EXTRACT_SYSTEM, JUDGE_SYSTEM, extractPrompt, judgePrompt } from "./prompts";
import { STATUS_RULES, storyStatus } from "./status";
import {
  ExtractionSchema,
  JudgementSchema,
  type Claim,
  type Extraction,
  type FactCheckReport,
  type FoundSource,
  type SubmissionKind,
} from "./types";
import { DEFAULT_RULES, decideVerdicts, outsideCheck, type VerdictRules } from "./verdicts";

/*
 * The automatic fact check for one account:
 *   1. pull out the claims and how the writer knows each one,
 *   2. search approved outlets for outside evidence,
 *   3. give each claim a verdict, then the account an outside-check result
 *      and a provisional story status.
 * The AI does the reading; the rules in verdicts.ts and status.ts decide.
 */

/** Keeps the cost of one check bounded. Core claims are kept first. */
export const MAX_CLAIMS = 25;
export const MAX_SOURCES = 40;
export const MAX_LINKS = 5;

export interface AccountToCheck {
  contributorId: string;
  text: string;
  approxPlace: string | null;
  eventDate: string | null; // YYYY-MM-DD
  submittedAt: string; // YYYY-MM-DD
  /** Contributor trust, 0.2 (new) to 1.0. Defaults to a new contributor. */
  trust?: number;
}

export type CheckOutcome =
  | { ok: true; report: FactCheckReport }
  | { ok: false; stage: "extract" | "research" | "judge"; reason: AiFailure };

export async function checkAccount(
  account: AccountToCheck,
  ai: FactCheckAI,
  options: { rules?: VerdictRules; now?: Date } = {},
): Promise<CheckOutcome> {
  // 1. Claims.
  const extracted = await ai.model.generate({
    schema: ExtractionSchema,
    system: EXTRACT_SYSTEM,
    prompt: extractPrompt(account),
    effort: "medium",
  });
  if (!extracted.ok) return { ok: false, stage: "extract", reason: extracted.reason };
  const extraction = extracted.value;

  const { claims, dropped } = traceClaims(extraction.claims, account.text);
  const submissionKind = kindOf(claims);
  const citedOutlets = [...new Set(claims.flatMap((c) => (c.basis === "reported" && c.attributedTo ? [c.attributedTo] : [])))];
  const citedUrls = linksIn(account.text);
  const needsEditor = extraction.safety.deaths_or_injuries || extraction.safety.names_private_individual;

  const base = {
    version: 1 as const,
    checkedAt: (options.now ?? new Date()).toISOString(),
    provider: ai.model.name === ai.search.name ? ai.model.name : `${ai.model.name} + ${ai.search.name}`,
    language: extraction.language,
    eventSummary: extraction.event_summary,
    submissionKind,
    citedOutlets,
    citedUrls,
    safety: extraction.safety,
    claims,
    droppedClaims: dropped,
  };
  const status = (outside: FactCheckReport["outside"]["result"]) =>
    storyStatus({
      accounts: [{ contributorId: account.contributorId, kind: submissionKind, trust: account.trust ?? STATUS_RULES.newContributorTrust }],
      consistency: null,
      outside,
      needsEditor,
    });

  if (claims.length === 0) {
    // Nothing checkable (for example only opinions): no search, no cost.
    const outside = { result: "no_coverage" as const, coreOrigins: [], needsCorrection: [] };
    return {
      ok: true,
      report: { ...base, sources: [], verdicts: [], outside, provisionalStatus: status(outside.result), searches: 0 },
    };
  }

  // 2. Outside research, limited to approved outlets.
  const research = await ai.search.research({
    claims,
    eventSummary: extraction.event_summary,
    language: extraction.language,
    approxPlace: account.approxPlace,
    eventDate: account.eventDate,
    submittedAt: account.submittedAt,
    citedOutlets,
    citedUrls,
    allowedDomains: allowedDomains(),
  });
  if (!research.ok) return { ok: false, stage: "research", reason: research.reason };
  const found = mergeSources(research.value.sources).slice(0, MAX_SOURCES);

  // 3. Verdicts. Sources are numbered first so the judge can cite them by id;
  // origins are then settled with the judge's view of who copied whom.
  const numbered = checkSources(found);
  const judged = await ai.model.generate({
    schema: JudgementSchema,
    system: JUDGE_SYSTEM,
    prompt: judgePrompt(claims, numbered, research.value.notes),
    effort: "high",
  });
  if (!judged.ok) return { ok: false, stage: "judge", reason: judged.reason };

  const sources = checkSources(found, new Map(judged.value.sources.map((s) => [s.id, s.origin])));
  const verdicts = decideVerdicts(claims, sources, judged.value, options.rules ?? DEFAULT_RULES);
  const outside = outsideCheck(claims, verdicts);

  return {
    ok: true,
    report: {
      ...base,
      sources,
      verdicts,
      outside,
      provisionalStatus: status(outside.result),
      searches: research.value.searches,
    },
  };
}

/**
 * First-hand if the writer witnessed at least one claim. Otherwise a news
 * report if it relays outlets or officials (a pasted article), else hearsay.
 * Only first-hand accounts count as witnesses.
 */
export function kindOf(claims: Claim[]): SubmissionKind {
  if (claims.some((c) => c.basis === "witnessed")) return "first_hand";
  if (claims.some((c) => c.basis === "reported")) return "news_report";
  return "hearsay";
}

/**
 * Keep only claims whose quote can be found in the account (the design: any
 * claim the bot cannot trace back to the original text is removed), core
 * claims first, up to MAX_CLAIMS, numbered in the account's order.
 */
export function traceClaims(proposed: Extraction["claims"], text: string): { claims: Claim[]; dropped: number } {
  const haystack = comparable(text);
  const traced = proposed.filter((c) => {
    const parts = c.quote.split(/\.{3}|…/).map(comparable).filter(Boolean);
    return parts.length > 0 && parts.every((p) => haystack.includes(p));
  });
  const keep = new Set([...traced.filter((c) => c.role === "core"), ...traced.filter((c) => c.role === "detail")].slice(0, MAX_CLAIMS));
  const claims = traced
    .filter((c) => keep.has(c))
    .map((c, i) => ({
      id: `C${i + 1}`,
      text: c.text,
      quote: c.quote,
      role: c.role,
      basis: c.basis,
      attributedTo: c.basis === "reported" ? c.attributed_to : null,
      isStatement: c.is_statement,
    }));
  return { claims, dropped: proposed.length - traced.length };
}

/**
 * Text reduced to letters and digits for matching quotes: Arabic and Persian
 * letter variants unified, zero-width characters and punctuation removed.
 */
function comparable(text: string): string {
  return toWesternDigits(text.normalize("NFC"))
    .replace(/[\u200b-\u200f\u0640\ufeff]/g, "") // zero-width marks, tatweel
    .replace(/ي/g, "ی")
    .replace(/ى/g, "ی")
    .replace(/ك/g, "ک")
    .replace(/[\u064b-\u065f\u0670]/g, "") // Arabic diacritics
    .replace(/[\u0591-\u05c7]/g, "") // Hebrew vowel points
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

/** Links in the account text, as leads for the researcher to open. */
export function linksIn(text: string): string[] {
  const found = text.match(/https?:\/\/[^\s<>"'«»()[\]]+/g) ?? [];
  const cleaned = found.map((u) => u.replace(/[.,;:!?؟،]+$/, ""));
  return [...new Set(cleaned)].slice(0, MAX_LINKS);
}

/** One entry per page; pages the research quoted come first. */
export function mergeSources(sources: FoundSource[]): FoundSource[] {
  const merged = new Map<string, FoundSource>();
  for (const s of sources) {
    const key = normalizeUrl(s.url);
    const prev = merged.get(key);
    if (!prev) {
      merged.set(key, { ...s, url: key, quotes: [...new Set(s.quotes)] });
    } else {
      prev.title ??= s.title;
      prev.publishedAt ??= s.publishedAt;
      prev.quotes = [...new Set([...prev.quotes, ...s.quotes])];
    }
  }
  const all = [...merged.values()];
  return [...all.filter((s) => s.quotes.length > 0), ...all.filter((s) => s.quotes.length === 0)];
}
