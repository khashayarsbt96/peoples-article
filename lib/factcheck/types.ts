import { z } from "zod";
import type { OutletTier } from "./outlets";

/*
 * Shared shapes for the fact-check pipeline. The zod schemas describe what the
 * AI must return; they are provider-neutral, so any model that can return JSON
 * matching them can replace Claude.
 */

// --- Step 1: claims pulled out of one account ---

export const ClaimBasis = z.enum(["witnessed", "reported", "heard"]);
export type ClaimBasis = z.infer<typeof ClaimBasis>;

export const ClaimRole = z.enum(["core", "detail"]);
export type ClaimRole = z.infer<typeof ClaimRole>;

/** Kinds of event, used to compare accounts. "other" is always allowed. */
export const EVENT_TYPES = [
  "protest",
  "strike",
  "attack",
  "clash",
  "arrest",
  "outage",
  "economy",
  "politics",
  "accident",
  "disaster",
  "other",
] as const;
export type EventType = (typeof EVENT_TYPES)[number];

/** What, where and when: enough to find other accounts of the same event. */
export interface EventFingerprint {
  type: EventType;
  /** Town or city (and district), in English. Never an address. */
  place: string | null;
  /** "other" is anywhere outside the pilot countries. */
  country: "IL" | "IR" | "other";
  /** YYYY-MM-DD, or null if the account does not say. */
  date: string | null;
}

export const ExtractionSchema = z.object({
  language: z.string().describe("ISO 639-1 code of the account's main language, for example fa, he or en."),
  event_summary: z
    .string()
    .describe("One neutral English sentence saying what event the account is about, where and when, without personal details."),
  event: z
    .object({
      type: z.enum(EVENT_TYPES).describe("The kind of event the account is mainly about."),
      place: z
        .string()
        .nullable()
        .describe("Town or city, with the district if given, by its usual English name, for example 'Haifa, Hadar'. Never a street or address. Null if not stated."),
      country: z.enum(["IL", "IR", "other"]).describe("Where the event happened."),
      date: z
        .string()
        .nullable()
        .describe("The day the event happened as YYYY-MM-DD (Gregorian), worked out from words such as 'yesterday' and the submission date. Null if the account does not say."),
    })
    .describe("What kind of event it was, where and when, used to find other accounts of the same event."),
  claims: z.array(
    z.object({
      text: z
        .string()
        .describe("One checkable statement in English, self-contained (who, what, where, when), keeping the account's own hedges."),
      quote: z
        .string()
        .describe("The shortest passage of the account that states this claim, copied character for character in the account's language."),
      role: ClaimRole.describe("core: what happened, where, on which day. detail: numbers, exact times, names of speakers, quotes, background."),
      basis: ClaimBasis.describe(
        "witnessed: the writer says they saw or lived it. reported: the writer relays a news outlet, agency, organisation or official, or the text reads like a news article. heard: rumour or what other people told the writer.",
      ),
      attributed_to: z
        .string()
        .nullable()
        .describe("For reported claims, the outlet, agency, organisation or official the account attributes it to (for example 'AFP' or 'IRGC'). Otherwise null."),
      is_statement: z
        .boolean()
        .describe("True when the claim is that someone said, announced or claimed something, rather than that the event itself happened."),
      reports_harm: z.boolean().describe("True when this claim says that someone was killed or hurt."),
    }),
  ),
  safety: z.object({
    deaths_or_injuries: z.boolean().describe("The account reports people killed or injured."),
    names_private_individual: z
      .boolean()
      .describe("The account names a private person (not a public official or organisation) or accuses one of wrongdoing."),
  }),
});
export type Extraction = z.infer<typeof ExtractionSchema>;

export interface Claim {
  id: string; // C1, C2, ...
  text: string;
  quote: string;
  role: ClaimRole;
  basis: ClaimBasis;
  attributedTo: string | null;
  isStatement: boolean;
  /** It says that someone was killed or hurt. Missing means no. */
  harm?: boolean;
}

/**
 * What kind of submission this is. Only first-hand accounts count towards the
 * witness score. A pasted news report is routed to the outside check instead:
 * the outlets it names are looked up, but the pasted text is never evidence.
 */
export type SubmissionKind = "first_hand" | "news_report" | "hearsay";

// --- Step 2: outside research ---

export interface FoundSource {
  url: string;
  title: string | null;
  /** Publication or last-update date as reported by the search, if any. */
  publishedAt: string | null;
  /** Short passages from the page that the research cited. */
  quotes: string[];
}

export interface Research {
  /** The researcher's per-claim findings, in plain text, with source URLs. */
  notes: string;
  sources: FoundSource[];
  /** Number of web searches made (each one is billed). */
  searches: number;
}

// --- Step 3: verdicts ---

export const VerdictResult = z.enum(["confirmed", "partial", "no_coverage", "contradicted"]);
export type VerdictResult = z.infer<typeof VerdictResult>;

export const JudgementSchema = z.object({
  sources: z.array(
    z.object({
      id: z.string().describe("A source id from the list, for example S3."),
      origin: z
        .string()
        .describe(
          "Who first reported what this source says: the news agency if the article is a copy or rewrite of an agency story (for example AFP, Reuters, AP, Anadolu), otherwise the outlet's own name.",
        ),
    }),
  ),
  verdicts: z.array(
    z.object({
      claim_id: z.string(),
      result: VerdictResult,
      supporting_source_ids: z.array(z.string()),
      contradicting_source_ids: z.array(z.string()),
      explanation: z.string().describe("One or two plain English sentences on what the sources say."),
      correction: z
        .string()
        .nullable()
        .describe("For partial or contradicted claims: what the sources say instead, in one sentence. Otherwise null."),
    }),
  ),
});
export type Judgement = z.infer<typeof JudgementSchema>;

export interface CheckedSource extends FoundSource {
  id: string; // S1, S2, ...
  /** Approved outlet name, or the bare host name if the outlet is not on the list. */
  outlet: string;
  tier: OutletTier | "unlisted";
  /** Who originally reported it. Copies of one agency story share one origin. */
  origin: string;
}

export interface ClaimVerdict {
  claimId: string;
  result: VerdictResult;
  /** What the AI proposed before the code's rules were applied. */
  proposed: VerdictResult;
  /** Why the code changed the proposed result, if it did. */
  adjustedBecause: string | null;
  supportingSourceIds: string[];
  contradictingSourceIds: string[];
  /** Independent origins behind the counted supporting sources. */
  supportingOrigins: string[];
  contradictingOrigins: string[];
  explanation: string;
  correction: string | null;
}

/** The story-level result of the outside check (validation design, step 5). */
export interface OutsideCheck {
  result: VerdictResult;
  /** Independent origins that back the core claims, after merging copies. */
  coreOrigins: string[];
  /** Claims where the sources say something else (partial or contradicted). */
  needsCorrection: string[];
}

// --- Story status (validation design, step 6) ---

export type StoryStatus = "gathering" | "verified" | "witness_corroborated" | "held_for_review";

export interface StatusDecision {
  status: StoryStatus;
  effectiveWitnesses: number;
  /** Short machine-readable reasons, for the owner's pages and for tuning. */
  reasons: string[];
}

/** Where the automatic check of one saved account stands. */
export type CheckState = "pending" | "done" | "failed" | "not_configured";

/** What an outside check of a list of claims produced. */
export interface OutsideResult {
  sources: CheckedSource[];
  verdicts: ClaimVerdict[];
  outside: OutsideCheck;
  searches: number;
}

// --- The full report saved for one account ---

export interface FactCheckReport {
  version: 1;
  checkedAt: string;
  /** Which AI did the work, for example "claude:claude-opus-5-5". */
  provider: string;
  language: string;
  eventSummary: string;
  submissionKind: SubmissionKind;
  /** Outlets the account itself names as its source (leads, not evidence). */
  citedOutlets: string[];
  /** Links found in the account text (leads, not evidence). */
  citedUrls: string[];
  safety: Extraction["safety"];
  event: EventFingerprint;
  claims: Claim[];
  /** Claims the AI proposed but that could not be traced to the account text. */
  droppedClaims: number;
  sources: CheckedSource[];
  verdicts: ClaimVerdict[];
  /**
   * Null when the account was only read, not checked against the news. That is
   * the normal case: the news check runs once per story (lib/stories), not
   * once per account. Only the demo link checks a single account.
   */
  outside: OutsideCheck | null;
  /** Status if this account were its own story. Null when it was only read. */
  provisionalStatus: StatusDecision | null;
  searches: number;
}
