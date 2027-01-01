import { newNumbers } from "../factGuard";
import type { AiResult, StructuredModel } from "../factcheck/ai";
import { locales } from "../i18n/config";
import { FALSE_REPORT_SYSTEM, articlePrompt, contradictedClaims, falseReportFacts } from "./prompts";
import { FalseReportSchema, outsideOf, type FalseReport, type StoryCheck, type StoryRecord } from "./types";

/*
 * The Fake news page. A claim gets there in two steps: credible outlets
 * contradict a main claim (the rules in factcheck/verdicts.ts), and an editor
 * confirms it. The AI only prepares the text. "No coverage" never counts as
 * false, because much of what people live through is never reported.
 */

/** Whether to prepare a text: the news contradicts a main claim and there is no text yet. */
export function wantsFalseReport(story: StoryRecord): boolean {
  if (!story.check || outsideOf(story) !== "contradicted" || story.check.falseReport) return false;
  return contradictedClaims(story.check).length > 0;
}

/** Whether an editor may put it on the page. */
export function canListFalse(story: StoryRecord): boolean {
  const report = story.check?.falseReport;
  return report !== undefined && outsideOf(story) === "contradicted" && !report.problems.includes("names_private_person");
}

export async function writeFalseReport(
  story: StoryRecord,
  check: StoryCheck,
  model: StructuredModel,
  now: Date,
): Promise<AiResult<FalseReport>> {
  const facts = falseReportFacts(story, check);
  let unsupported: string[] = [];
  for (let attempt = 0; ; attempt++) {
    const written = await model.generate({
      schema: FalseReportSchema,
      system: FALSE_REPORT_SYSTEM,
      prompt: articlePrompt(facts, unsupported),
      effort: "medium",
    });
    if (!written.ok) return written;
    const { claim, fact, names_private_individual } = written.value;
    unsupported = [...new Set(locales.flatMap((l) => newNumbers(facts, `${claim[l]}\n${fact[l]}`)))];
    if (unsupported.length > 0 && attempt === 0) continue;

    const problems: FalseReport["problems"] = [];
    if (unsupported.length > 0) problems.push("numbers_unsupported");
    if (names_private_individual) problems.push("names_private_person");
    return { ok: true, value: { claim, fact, writtenAt: now.toISOString(), problems, listedAt: null } };
  }
}
