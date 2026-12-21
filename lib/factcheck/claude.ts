import "server-only";
import Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import type { z } from "zod";
import type { AiResult, EvidenceSearch, ResearchRequest, StructuredModel } from "./ai";
import { RESEARCH_SYSTEM, researchPrompt } from "./prompts";
import type { FoundSource, Research } from "./types";

/*
 * Claude as the fact checker's AI: structured answers for claims and verdicts,
 * and Claude's web search (limited to approved outlets) for the research.
 */

// If a safety classifier declines (accounts of violence can trigger this), the
// API retries on a fallback model inside the same call.
const REFUSAL_FALLBACK = { betas: ["server-side-fallback-2026-07-01"], fallbacks: "default" as const };

/** Haiku models have no server-side fallback and reject the parameter. */
const fallbackFor = (model: string) => (model.startsWith("claude-haiku") ? {} : REFUSAL_FALLBACK);

export const RESEARCH_LIMITS = {
  /** Web searches per check. Each costs $0.01 on top of tokens. */
  searches: 15,
  /** Pages opened in full per check (articles found, links in the account). */
  fetches: 6,
  /** How many times a long search turn may be resumed. */
  continuations: 4,
};

function logFailure(step: string, error: unknown) {
  // Log only the error class and status, never the account text or claims.
  const status = error instanceof Anthropic.APIError ? error.status : undefined;
  console.error(`factcheck: ${step} failed`, error instanceof Error ? error.name : "unknown", status);
}

export class ClaudeModel implements StructuredModel {
  readonly name: string;

  constructor(
    private readonly client: Anthropic,
    private readonly model: string,
  ) {
    this.name = `claude:${model}`;
  }

  async generate<S extends z.ZodType>(request: {
    schema: S;
    system: string;
    prompt: string;
    effort: "low" | "medium" | "high";
  }): Promise<AiResult<z.infer<S>>> {
    // The schema is sent as-is and the answer parsed here, after the stop
    // reason is known, so a refusal or a fallback hand-over is never mistaken
    // for a broken answer.
    const { parse, ...format } = betaZodOutputFormat(request.schema);
    let message: Anthropic.Beta.BetaMessage;
    try {
      // Streaming avoids HTTP timeouts on long answers; finalMessage() collects it.
      message = await this.client.beta.messages
        .stream({
          model: this.model,
          max_tokens: 64000,
          output_config: { effort: request.effort, format },
          ...fallbackFor(this.model),
          system: request.system,
          messages: [{ role: "user", content: request.prompt }],
        })
        .finalMessage();
    } catch (error) {
      logFailure("generate", error);
      return { ok: false, reason: "error" };
    }
    if (message.stop_reason === "refusal") return { ok: false, reason: "refused" };
    if (message.stop_reason !== "end_turn") {
      // Cut off, or the model could not match the schema: never use part of an answer.
      console.error("factcheck: answer incomplete", message.stop_reason);
      return { ok: false, reason: "error" };
    }
    try {
      return { ok: true, value: parse(finalText(message.content)) as z.infer<S> };
    } catch {
      console.error("factcheck: answer did not match the schema", message.stop_reason);
      return { ok: false, reason: "error" };
    }
  }
}

/**
 * The answer text. If a fallback model took over part-way, only the text after
 * the last hand-over belongs to the answer.
 */
function finalText(content: Anthropic.Beta.BetaContentBlock[]): string {
  const lastHandOver = content.findLastIndex((b) => b.type === "fallback");
  return content
    .slice(lastHandOver + 1)
    .flatMap((b) => (b.type === "text" ? [b.text] : []))
    .join("");
}

export class ClaudeWebSearch implements EvidenceSearch {
  readonly name: string;

  constructor(
    private readonly client: Anthropic,
    private readonly model: string,
    private readonly limits = RESEARCH_LIMITS,
  ) {
    this.name = `claude:${model}`;
  }

  async research(request: ResearchRequest): Promise<AiResult<Research>> {
    const tools: Anthropic.Beta.BetaToolUnion[] = [
      {
        type: "web_search_20260318",
        name: "web_search",
        allowed_domains: request.allowedDomains,
        max_uses: this.limits.searches,
      },
      {
        type: "web_fetch_20260318",
        name: "web_fetch",
        allowed_domains: request.allowedDomains,
        max_uses: this.limits.fetches,
        max_content_tokens: 20000,
      },
    ];
    const messages: Anthropic.Beta.BetaMessageParam[] = [{ role: "user", content: researchPrompt(request) }];
    const blocks: Anthropic.Beta.BetaContentBlock[] = [];
    let searches = 0;

    try {
      for (let turn = 0; turn <= this.limits.continuations; turn++) {
        const message = await this.client.beta.messages
          .stream({
            model: this.model,
            max_tokens: 64000,
            output_config: { effort: "high" },
            ...fallbackFor(this.model),
            system: RESEARCH_SYSTEM,
            tools,
            messages,
          })
          .finalMessage();
        blocks.push(...message.content);
        searches += message.usage.server_tool_use?.web_search_requests ?? 0;
        if (message.stop_reason === "refusal") return { ok: false, reason: "refused" };
        // A long search turn can pause; send it back unchanged and the server resumes.
        if (message.stop_reason !== "pause_turn") break;
        messages.push({ role: "assistant", content: message.content });
      }
    } catch (error) {
      logFailure("research", error);
      return { ok: false, reason: "error" };
    }

    // When searches failed (rate limit, outage), "nothing found" would be a
    // false No coverage that is never retried. Report an error instead, so the
    // scheduled job runs the check again later.
    const { failed, succeeded } = searchOutcomes(blocks);
    const research = collectResearch(blocks, searches);
    if (failed > 0 && (research.sources.length === 0 || failed >= succeeded)) {
      console.error("factcheck: research searches failed", failed, "of", failed + succeeded);
      return { ok: false, reason: "error" };
    }
    return { ok: true, value: research };
  }
}

/**
 * Searches that returned results (possibly none) versus searches that failed.
 * Hitting the search limit is not a failure: it only means enough searching.
 */
export function searchOutcomes(blocks: Anthropic.Beta.BetaContentBlock[]): { failed: number; succeeded: number } {
  let failed = 0;
  let succeeded = 0;
  for (const block of blocks) {
    if (block.type !== "web_search_tool_result") continue;
    if (Array.isArray(block.content)) succeeded += 1;
    else if (block.content.error_code !== "max_uses_exceeded") failed += 1;
  }
  return { failed, succeeded };
}

/**
 * Turn the response into notes plus a source list. Quotes come from the
 * citations the API attaches to the text, so they are the pages' own words.
 */
export function collectResearch(blocks: Anthropic.Beta.BetaContentBlock[], searches: number): Research {
  const sources: FoundSource[] = [];
  const notes: string[] = [];

  for (const block of blocks) {
    if (block.type === "web_search_tool_result") {
      // On an error the content is a single error object, not a list.
      if (Array.isArray(block.content)) {
        for (const r of block.content) sources.push({ url: r.url, title: r.title, publishedAt: r.page_age, quotes: [] });
      }
    } else if (block.type === "web_fetch_tool_result") {
      if (block.content.type === "web_fetch_result") {
        sources.push({ url: block.content.url, title: block.content.content.title, publishedAt: null, quotes: [] });
      }
    } else if (block.type === "text") {
      const cites = (block.citations ?? []).filter(
        (c): c is Anthropic.Beta.BetaCitationsWebSearchResultLocation => c.type === "web_search_result_location",
      );
      for (const c of cites) sources.push({ url: c.url, title: c.title, publishedAt: null, quotes: [c.cited_text] });
      const urls = [...new Set(cites.map((c) => c.url))];
      notes.push(urls.length ? `${block.text} [${urls.join(", ")}]` : block.text);
    }
  }

  return { notes: notes.join("").trim(), sources, searches };
}
