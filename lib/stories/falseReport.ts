import type { AiResult, FactCheckAI } from "../factcheck/ai";
import { independentOrigins } from "../factcheck/origins";
import type { Claim } from "../factcheck/types";
import { countsFor } from "../factcheck/verdicts";
import { FALSE_REPORT_SYSTEM, articlePrompt, falseReportFacts, type TextFaults } from "./prompts";
import { findFaults } from "./textCheck";
import { FalseReportSchema, outsideOf, type FalseReport, type StoryCheck, type StoryRecord } from "./types";

/*
 * The Fake news page. A claim goes there by itself when several independent
 * news outlets contradict it, and the text about it passes the same checks as
 * an article. "No coverage" never counts as false, because much of what people
 * live through is never reported. A newer news check always drops the old text,
 * so an entry goes away when the outlets correct themselves.
 */

/** Independent news outlets that must contradict a claim. Copies of one agency report count once. */
export const MIN_OUTLETS_AGAINST = 3;

/**
 * The main claims that enough news outlets contradict. Details that are off
 * don't make a story false. Rights groups and monitors are not news outlets,
 * and state media never count (countsFor).
 */
export function falseClaims(check: StoryCheck): Claim[] {
  const verdicts = new Map(check.verdicts.map((v) => [v.claimId, v]));
  const sources = new Map(check.sources.map((s) => [s.id, s]));
  return check.claims.filter((claim) => {
    const verdict = verdicts.get(claim.id);
    if (claim.role !== "core" || verdict?.result !== "contradicted") return false;
    const against = verdict.contradictingSourceIds.flatMap((id) => sources.get(id) ?? []);
    const outlets = against.filter((s) => countsFor(claim, s) && s.tier !== "monitor");
    return independentOrigins(outlets).length >= MIN_OUTLETS_AGAINST;
  });
}

const isFalse = (story: StoryRecord) =>
  story.check !== null && outsideOf(story) === "contradicted" && falseClaims(story.check).length > 0;

/** Whether to write the text now: enough outlets contradict the story and there is no text yet. */
export function wantsFalseReport(story: StoryRecord): boolean {
  return !story.takenDown && isFalse(story) && !story.check?.falseReport;
}

/** Whether readers may see it. */
export function canListFalse(story: StoryRecord): boolean {
  const report = story.check?.falseReport;
  return !story.takenDown && isFalse(story) && report !== undefined && report.problems.length === 0;
}

export async function writeFalseReport(
  story: StoryRecord,
  check: StoryCheck,
  ai: Pick<FactCheckAI, "model" | "reader">,
  now: Date,
): Promise<AiResult<FalseReport>> {
  const facts = falseReportFacts(story, check, falseClaims(check));
  let faults: TextFaults | null = null;
  for (let attempt = 0; ; attempt++) {
    const written = await ai.model.generate({
      schema: FalseReportSchema,
      system: FALSE_REPORT_SYSTEM,
      prompt: articlePrompt(facts, faults),
      effort: "medium",
    });
    if (!written.ok) return written;
    const { claim, fact, names_private_individual } = written.value;
    const checked = await findFaults([claim, fact], facts, ai.reader, {
      namesPrivatePerson: names_private_individual,
      unsupportedHarm: false,
    });
    if (!checked.ok) return checked;
    faults = checked.value;
    if (faults && attempt === 0) continue;

    const problems: FalseReport["problems"] = [];
    if (faults?.numbers.length) problems.push("numbers_unsupported");
    if (faults?.people.length) problems.push("names_private_person");
    const at = now.toISOString();
    return { ok: true, value: { claim, fact, writtenAt: at, problems, listedAt: problems.length === 0 ? at : null } };
  }
}
