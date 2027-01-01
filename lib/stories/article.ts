import type { AiResult, FactCheckAI } from "../factcheck/ai";
import { ARTICLE_SYSTEM, articleFacts, articlePrompt, type TextFaults } from "./prompts";
import { sharedClaims } from "./score";
import { findFaults } from "./textCheck";
import { ArticleSchema, type Article, type ArticleProblem, type Evaluation, type StoryCheck, type StoryRecord } from "./types";

/** Points an article covers. Also the number of claims in a news check. */
export const MAX_POINTS = 12;

/**
 * Write the article from the shared points only. Nobody reads it before it is
 * published, so its text is checked here. A number or a death that is not in
 * the facts, or a private person's name, gets one rewrite. If the fault is
 * still there, the article is kept off the site (see `problems`).
 */
export async function writeArticle(
  story: StoryRecord,
  evaluation: Evaluation,
  check: StoryCheck,
  ai: Pick<FactCheckAI, "model" | "reader">,
  now: Date,
): Promise<AiResult<Article>> {
  const tally = new Map(evaluation.tallies.map((t) => [t.claimId, t]));
  const confirmed = new Set(check.verdicts.filter((v) => v.result === "confirmed").map((v) => v.claimId));
  const points = sharedClaims(story.claims, evaluation, MAX_POINTS)
    // A story with unconfirmed deaths or injuries is not published at all. This
    // is for one that was already live when people began to report them.
    .filter((claim) => !claim.harm || confirmed.has(claim.id))
    .map((claim) => ({
      claim: evaluation.withPasskeys ? { ...claim, versions: [...claim.versions, ...(claim.passkeyVersions ?? [])] } : claim,
      ...tally.get(claim.id)!,
    }));
  const harmInFacts = points.some((p) => p.claim.harm);
  const facts = articleFacts({ story, people: evaluation.people, points, check });
  const again = story.article?.outside === check.outside.result && story.article.problems.length > 0;

  let faults: TextFaults | null = null;
  for (let attempt = 0; ; attempt++) {
    const written = await ai.model.generate({
      schema: ArticleSchema,
      system: ARTICLE_SYSTEM,
      prompt: articlePrompt(facts, faults),
      effort: "medium",
    });
    if (!written.ok) return written;
    const { headline, summary, body, reports_deaths_or_injuries, names_private_individual } = written.value;
    const checked = await findFaults([headline, summary, body], facts, ai.reader, {
      namesPrivatePerson: names_private_individual,
      unsupportedHarm: reports_deaths_or_injuries && !harmInFacts,
    });
    if (!checked.ok) return checked;
    faults = checked.value;
    if (faults && attempt === 0) continue;

    const problems: ArticleProblem[] = [];
    if (faults?.numbers.length) problems.push("article_numbers_unsupported");
    if (faults?.people.length) problems.push("article_names_private_person");
    if (faults?.harm) problems.push("article_harm_unconfirmed");
    return {
      ok: true,
      value: {
        headline,
        summary,
        body,
        writtenAt: now.toISOString(),
        outside: check.outside.result,
        problems,
        tries: again ? story.article!.tries + 1 : 1,
      },
    };
  }
}
