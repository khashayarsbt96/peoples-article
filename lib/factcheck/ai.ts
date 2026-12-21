import type { z } from "zod";
import type { Claim, Research } from "./types";

/*
 * The two things the fact checker needs from an AI provider. Everything else
 * (prompts, rules, counting, statuses) lives in provider-neutral code.
 *
 * Claude implements both today (lib/factcheck/claude.ts). To move to a
 * self-hosted open model later, implement StructuredModel on top of that model
 * and EvidenceSearch on top of a news search service plus the same model, then
 * return them from getFactCheckAI() in lib/factcheck/provider.ts.
 */

export type AiFailure = "refused" | "error";

export type AiResult<T> = { ok: true; value: T } | { ok: false; reason: AiFailure };

/** Turns instructions plus input into JSON that matches a schema. */
export interface StructuredModel {
  /** For the report, for example "claude:claude-opus-5-5". */
  readonly name: string;
  generate<S extends z.ZodType>(request: {
    schema: S;
    system: string;
    prompt: string;
    /** How hard to think. Providers without such a setting can ignore it. */
    effort: "low" | "medium" | "high";
  }): Promise<AiResult<z.infer<S>>>;
}

export interface ResearchRequest {
  claims: Claim[];
  eventSummary: string;
  language: string;
  /** Rough place and date the writer gave, if any. */
  approxPlace: string | null;
  eventDate: string | null;
  submittedAt: string;
  /** Outlets and links the account itself names: leads to look up, not evidence. */
  citedOutlets: string[];
  citedUrls: string[];
  /** Only these domains may be searched or opened. */
  allowedDomains: string[];
}

/** Searches outside sources for evidence about a list of claims. */
export interface EvidenceSearch {
  readonly name: string;
  research(request: ResearchRequest): Promise<AiResult<Research>>;
}

export interface FactCheckAI {
  /** Reads and compares accounts. Runs for every account, so it should be cheap. */
  reader: StructuredModel;
  /** Gives verdicts and writes the article. Runs once per story. */
  model: StructuredModel;
  search: EvidenceSearch;
}
