import { toWesternDigits } from "../digits";
import type { AiFailure, AiResult, FactCheckAI, ResearchRequest, StructuredModel } from "./ai";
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
  type OutsideResult,
  type SubmissionKind,
} from "./types";
import { DEFAULT_RULES, decideVerdicts, harmConfirmed, outsideCheck, type VerdictRules } from "./verdicts";

/*
 * The automatic fact check, in two parts:
 *   - readAccount: pull out one account's claims, how the writer knows each
 *     one, and what event it is about. Runs for every account.
 *   - checkClaims: search approved outlets for outside evidence and give each
 *     claim a verdict. Runs once per story, on the claims its accounts share.
 * checkAccount does both for a single account (the demo link).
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

/** Read one account: claims, kind, event and safety flags. No outside check. */
export async function readAccount(
  account: AccountToCheck,
  reader: StructuredModel,
  options: { now?: Date } = {},
): Promise<AiResult<FactCheckReport>> {
  const extracted = await reader.generate({
    schema: ExtractionSchema,
    system: EXTRACT_SYSTEM,
    prompt: extractPrompt(account),
    effort: "medium",
  });
  if (!extracted.ok) return extracted;
  const extraction = extracted.value;
  const { claims, dropped } = traceClaims(extraction.claims, account.text);

  return {
    ok: true,
    value: {
      version: 1,
      checkedAt: (options.now ?? new Date()).toISOString(),
      provider: reader.name,
      language: extraction.language,
      eventSummary: extraction.event_summary,
      submissionKind: kindOf(claims),
      citedOutlets: [...new Set(claims.flatMap((c) => (c.basis === "reported" && c.attributedTo ? [c.attributedTo] : [])))],
      citedUrls: linksIn(account.text),
      safety: extraction.safety,
      event: extraction.event,
      claims,
      droppedClaims: dropped,
      sources: [],
      verdicts: [],
      outside: null,
      provisionalStatus: null,
      searches: 0,
    },
  };
}

/** Check a list of claims against approved outlets. */
export async function checkClaims(
  request: Omit<ResearchRequest, "allowedDomains">,
  ai: Pick<FactCheckAI, "model" | "search">,
  rules: VerdictRules = DEFAULT_RULES,
): Promise<{ ok: true; value: OutsideResult } | { ok: false; stage: "research" | "judge"; reason: AiFailure }> {
  const { claims } = request;
  if (claims.length === 0) {
    // Nothing checkable (for example only opinions): no search, no cost.
    const outside = { result: "no_coverage" as const, coreOrigins: [], needsCorrection: [] };
    return { ok: true, value: { sources: [], verdicts: [], outside, searches: 0 } };
  }

  // Outside research, limited to approved outlets.
  const research = await ai.search.research({ ...request, allowedDomains: allowedDomains() });
  if (!research.ok) return { ok: false, stage: "research", reason: research.reason };
  const found = mergeSources(research.value.sources).slice(0, MAX_SOURCES);

  // Verdicts. Sources are numbered first so the judge can cite them by id;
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
  const verdicts = decideVerdicts(claims, sources, judged.value, rules);
  return { ok: true, value: { sources, verdicts, outside: outsideCheck(claims, verdicts), searches: research.value.searches } };
}

/** Read one account and check it on its own, as if it were a whole story. */
export async function checkAccount(
  account: AccountToCheck,
  ai: FactCheckAI,
  options: { rules?: VerdictRules; now?: Date } = {},
): Promise<CheckOutcome> {
  const read = await readAccount(account, ai.reader, options);
  if (!read.ok) return { ok: false, stage: "extract", reason: read.reason };
  const report = read.value;

  const checked = await checkClaims(
    {
      claims: report.claims,
      eventSummary: report.eventSummary,
      language: report.language,
      approxPlace: account.approxPlace,
      eventDate: account.eventDate,
      submittedAt: account.submittedAt,
      citedOutlets: report.citedOutlets,
      citedUrls: report.citedUrls,
    },
    ai,
    options.rules,
  );
  if (!checked.ok) return checked;

  return {
    ok: true,
    report: {
      ...report,
      ...checked.value,
      provider: [...new Set([ai.reader.name, ai.model.name, ai.search.name])].join(" + "),
      provisionalStatus: storyStatus({
        accounts: [
          { contributorId: account.contributorId, kind: report.submissionKind, trust: account.trust ?? STATUS_RULES.newContributorTrust },
        ],
        consistency: null,
        outside: checked.value.outside.result,
        harmUnconfirmed: report.safety.deaths_or_injuries && !harmConfirmed(report.claims, checked.value),
      }),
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
      ...(c.reports_harm && { harm: true }),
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
