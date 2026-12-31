import { STATUS_RULES, statusFor } from "../factcheck/status";
import type { StatusDecision, VerdictResult } from "../factcheck/types";
import { outsideOf, type Evaluation, type StoryRecord, type StoryState } from "./types";

/*
 * What happens to a story next. The scores and the news check go in, one
 * status comes out (validation design, step 6). The AI never decides this.
 */

export const CHECK_RULES = {
  /** News checks per story in total, so one story can never run up a bill. */
  maxPerStory: 4,
  /** Look again after this long when the news had not confirmed the story yet. */
  recheckMs: 24 * 60 * 60_000,
  retryFailedMs: 60 * 60_000,
  /** A check still "running" after this long has died with its server. */
  staleMs: 15 * 60_000,
};

/**
 * Whether an editor may publish a story by hand: at least 3 people (the design
 * never goes below that) who share at least one main claim.
 */
export function canPublish(story: StoryRecord): boolean {
  const e = story.evaluation;
  if (!e || e.people < STATUS_RULES.minWitnessThreshold) return false;
  const core = new Set(story.claims.filter((c) => c.role === "core").map((c) => c.id));
  return e.tallies.some((t) => t.shared && core.has(t.claimId));
}

/** What the rules say about a story, given its news result. */
function rules(e: Evaluation, outside: VerdictResult): StatusDecision {
  const decision = statusFor(e.effectiveWitnesses, {
    consistency: e.consistency,
    outside,
    needsEditor: e.needsEditor,
    spike: e.spike,
  });
  const passed = decision.status === "verified" || decision.status === "witness_corroborated" || onlyNeedsEditor(decision.reasons);
  if (passed && !e.anchored) return { ...decision, status: "gathering", reasons: ["accounts_share_too_little"] };
  return decision;
}

const onlyNeedsEditor = (reasons: string[]) => reasons.length === 1 && reasons[0] === "needs_editor_before_publishing";

/** Enough people agree for the news check to be worth its cost. */
export function readyForCheck(e: Evaluation): boolean {
  return (
    e.effectiveWitnesses >= STATUS_RULES.minWitnessThreshold &&
    e.consistency !== null &&
    e.consistency >= STATUS_RULES.minConsistency &&
    e.anchored &&
    !e.spike
  );
}

/** Whether to run a news check now. */
export function checkDue(story: StoryRecord, e: Evaluation, now: number): boolean {
  if (story.editorDecision === "reject" || story.checksRun >= CHECK_RULES.maxPerStory) return false;
  if (!readyForCheck(e) && story.editorDecision !== "publish") return false;
  const since = story.checkStartedAt ? now - Date.parse(story.checkStartedAt) : Infinity;
  switch (story.checkState) {
    case "none":
      return true;
    case "running":
      return since >= CHECK_RULES.staleMs;
    case "failed":
      return since >= CHECK_RULES.retryFailedMs;
    case "done":
      return outsideOf(story) !== "confirmed" && since >= CHECK_RULES.recheckMs;
  }
}

export interface Decision {
  status: StoryState;
  reasons: string[];
  /** The story should be public (once its article is written and passes its checks). */
  publish: boolean;
  /** Write the article now: to publish it, or for the editor to read before deciding. */
  wantsArticle: boolean;
}

const labelFor = (outside: VerdictResult): StoryState => (outside === "confirmed" ? "verified" : "witness_corroborated");

export function decide(story: StoryRecord, e: Evaluation): Decision {
  const outside = outsideOf(story);
  const articleOutdated = story.article === null || story.article.outside !== outside;

  if (story.editorDecision === "reject") {
    return { status: "not_published", reasons: [], publish: false, wantsArticle: false };
  }

  // Before the news check nothing can be published, whoever asks for it.
  if (!story.check) {
    const decision = rules(e, "no_coverage");
    if (readyForCheck(e) || story.editorDecision === "publish") {
      const reason = story.checkState === "failed" ? "news_check_failed" : "news_check_waiting";
      return { status: "gathering", reasons: [reason], publish: false, wantsArticle: false };
    }
    return { status: decision.status, reasons: decision.reasons, publish: false, wantsArticle: false };
  }

  const decision = rules(e, outside);

  // A live story stays live: a flood of accounts must not be able to take a
  // true story down. Trouble is flagged for an editor, who can.
  if (story.publishedAt || story.editorDecision === "publish") {
    const trouble = decision.status === "held_for_review" && !onlyNeedsEditor(decision.reasons) ? [...decision.reasons] : [];
    if (story.editorDecision !== "publish") trouble.push(...(story.article?.problems ?? []));
    return { status: labelFor(outside), reasons: trouble, publish: true, wantsArticle: articleOutdated };
  }

  if (decision.status === "verified" || decision.status === "witness_corroborated") {
    return { status: decision.status, reasons: [], publish: true, wantsArticle: articleOutdated };
  }
  return {
    status: decision.status,
    reasons: decision.reasons,
    publish: false,
    wantsArticle: articleOutdated && onlyNeedsEditor(decision.reasons),
  };
}
