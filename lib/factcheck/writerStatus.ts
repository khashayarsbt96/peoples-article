import type { AccountStory } from "../db";
import type { CheckState, SubmissionKind } from "./types";

/**
 * What a writer sees about their own account. Deliberately coarse: no claim
 * verdicts, no sources and no scores, so nobody can rewrite a story until it
 * passes, and a witness whose story the media hasn't covered yet isn't shown
 * "no coverage" as if it were a judgement. Only the site's owner sees the full report.
 */
export type WriterStatus = "received" | "background" | "comparing" | "held" | "published" | "not_published";

export function writerStatus(account: {
  checkStatus: CheckState | null;
  submissionKind: SubmissionKind | null;
  story: AccountStory | null;
}): WriterStatus {
  if (account.checkStatus !== "done") return "received";
  // Not first-hand: kept, but it does not count as a witness and joins no story.
  if (account.submissionKind !== "first_hand") return "background";
  if (account.story?.live) return "published";
  if (account.story?.status === "held_for_review") return "held";
  if (account.story?.status === "not_published") return "not_published";
  return "comparing";
}
