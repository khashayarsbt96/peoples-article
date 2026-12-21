import { newNumbers } from "../factGuard";
import type { AiResult, StructuredModel } from "../factcheck/ai";
import { locales } from "../i18n/config";
import { ARTICLE_SYSTEM, articleFacts, articlePrompt } from "./prompts";
import { sharedClaims } from "./score";
import { ArticleSchema, type Article, type Evaluation, type StoryCheck, type StoryRecord } from "./types";

/** Points an article covers. Also the number of claims in a news check. */
export const MAX_POINTS = 12;

/**
 * Write the article from the shared points only. Nobody reads it before it is
 * published, so its text is checked here: a number that is not in the facts
 * gets one rewrite, and if it is still there an editor must read the article.
 */
export async function writeArticle(
  story: StoryRecord,
  evaluation: Evaluation,
  check: StoryCheck,
  model: StructuredModel,
  now: Date,
): Promise<AiResult<Article>> {
  const tally = new Map(evaluation.tallies.map((t) => [t.claimId, t]));
  const points = sharedClaims(story.claims, evaluation, MAX_POINTS).map((claim) => ({ claim, ...tally.get(claim.id)! }));
  const facts = articleFacts({ story, people: evaluation.people, points, check });

  let unsupported: string[] = [];
  for (let attempt = 0; ; attempt++) {
    const written = await model.generate({
      schema: ArticleSchema,
      system: ARTICLE_SYSTEM,
      prompt: articlePrompt(facts, unsupported),
      effort: "medium",
    });
    if (!written.ok) return written;
    const { headline, summary, body, reports_deaths_or_injuries, names_private_individual } = written.value;
    unsupported = [...new Set(locales.flatMap((l) => newNumbers(facts, `${headline[l]}\n${summary[l]}\n${body[l]}`)))];
    if (unsupported.length > 0 && attempt === 0) continue;

    const problems: string[] = [];
    if (unsupported.length > 0) problems.push("article_numbers_unsupported");
    if (reports_deaths_or_injuries || names_private_individual) problems.push("needs_editor_before_publishing");
    return {
      ok: true,
      value: { headline, summary, body, writtenAt: now.toISOString(), outside: check.outside.result, problems },
    };
  }
}
