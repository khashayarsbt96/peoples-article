import type { CheckState, StoryStatus } from "./types";

/**
 * What a writer sees about their own account. Deliberately coarse: no claim
 * verdicts and no sources, so nobody can rewrite a story until it passes, and
 * a witness whose story the media hasn't covered yet isn't shown "no coverage"
 * as if it were a judgement. Editors see the full report.
 *
 * "published" joins this list once stories are grouped and published.
 */
export type WriterStatus = "received" | "comparing" | "held";

export function writerStatus(checkStatus: CheckState | null, storyStatus: StoryStatus | null): WriterStatus {
  if (checkStatus !== "done") return "received";
  if (storyStatus === "held_for_review") return "held";
  return "comparing";
}
