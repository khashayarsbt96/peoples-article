import "server-only";
import Anthropic from "@anthropic-ai/sdk";
import { env } from "../env";
import type { FactCheckAI } from "./ai";
import { ClaudeModel, ClaudeWebSearch } from "./claude";

let client: Anthropic | null = null;

/**
 * The AI the fact checker uses, or null if none is set up yet. This is the one
 * place to change when swapping Claude for another provider (for example a
 * self-hosted open model): add a case that returns its StructuredModel and
 * EvidenceSearch, and set FACTCHECK_PROVIDER.
 */
export function getFactCheckAI(): FactCheckAI | null {
  switch (env.factCheckProvider) {
    case "claude": {
      if (!env.anthropicApiKey) return null;
      client ??= new Anthropic({ apiKey: env.anthropicApiKey });
      return {
        reader: new ClaudeModel(client, env.readModel),
        model: new ClaudeModel(client, env.checkModel),
        search: new ClaudeWebSearch(client, env.checkModel),
      };
    }
    default:
      console.error("factcheck: unknown FACTCHECK_PROVIDER");
      return null;
  }
}
