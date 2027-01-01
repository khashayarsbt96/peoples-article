import { STATUS_RULES, statusFor } from "../factcheck/status";
import type { StatusDecision, VerdictResult } from "../factcheck/types";
import { harmConfirmed } from "../factcheck/verdicts";
import { outsideOf, type Evaluation, type StoryRecord, type StoryState } from "./types";

/*
 * What happens to a story next. The scores and the news check go in, one
 * status comes out (validation design, step 6). The AI never decides this, and
 * since 1 January 2027 no editor does either, by the owner's decision: whatever
 * used to wait for one now stays off the site until the rules are met. The
 * owner can only take a story down.
 */

const DAY_MS = 24 * 60 * 60_000;

export const CHECK_RULES = {
  /** News checks per story in total, so one story can never run up a bill. */
  maxPerStory: 4,
  /**
   * Days to wait before looking again when the news had not confirmed the story
   * yet, after the first, second and third check. Spread out, because stories
   * with deaths and passkey stories can only wait for the news to catch up.
   */
  recheckDays: [1, 3, 7],
  retryFailedMs: 60 * 60_000,
  /** A check still "running" after this long has died with its server. */
  staleMs: 15 * 60_000,
};

/** An article that failed its text check is written again, at most this often and a day apart. */
export const ARTICLE_RULES = { maxTries: 3, retryMs: DAY_MS };

/** Someone says a person was killed or hurt, and the news has not confirmed that. */
function harmUnconfirmed(story: StoryRecord, e: Evaluation): boolean {
  if (!e.harm) return false;
  if (!story.check) return true;
  const shared = new Set(e.tallies.filter((t) => t.shared).map((t) => t.claimId));
  return !harmConfirmed(
    story.claims.filter((c) => shared.has(c.id)),
    story.check,
  );
}

const onlyNeedsNewsOfHarm = (reasons: string[]) => reasons.length === 1 && reasons[0] === "harm_needs_news";

/** What the rules say about a story, given its news result. */
function rules(story: StoryRecord, e: Evaluation, outside: VerdictResult): StatusDecision {
  const decision = statusFor(e.effectiveWitnesses, {
    consistency: e.consistency,
    outside,
    harmUnconfirmed: harmUnconfirmed(story, e),
    spike: e.spike,
    ...(e.withPasskeys && { peopleWithPasskeys: e.people }),
  });
  const passed = decision.status === "verified" || decision.status === "witness_corroborated" || onlyNeedsNewsOfHarm(decision.reasons);
  if (passed && !e.anchored) return { ...decision, status: "gathering", reasons: ["accounts_share_too_little"] };
  return decision;
}

/** Enough people agree for the news check to be worth its cost. */
export function readyForCheck(e: Evaluation): boolean {
  const enough = e.withPasskeys
    ? e.people >= STATUS_RULES.minPeopleWithPasskeys
    : e.effectiveWitnesses >= STATUS_RULES.minWitnessThreshold;
  return enough && e.consistency !== null && e.consistency >= STATUS_RULES.minConsistency && e.anchored && !e.spike;
}

/** Whether to run a news check now. */
export function checkDue(story: StoryRecord, e: Evaluation, now: number): boolean {
  if (story.takenDown || story.checksRun >= CHECK_RULES.maxPerStory || !readyForCheck(e)) return false;
  const since = story.checkStartedAt ? now - Date.parse(story.checkStartedAt) : Infinity;
  switch (story.checkState) {
    case "none":
      return true;
    case "running":
      return since >= CHECK_RULES.staleMs;
    case "failed":
      return since >= CHECK_RULES.retryFailedMs;
    case "done": {
      const settled = outsideOf(story) === "confirmed" && (story.publishedAt !== null || !harmUnconfirmed(story, e));
      const wait = CHECK_RULES.recheckDays[story.checksRun - 1] ?? CHECK_RULES.recheckDays[0];
      return !settled && since >= wait * DAY_MS;
    }
  }
}

export interface Decision {
  status: StoryState;
  /** Why it is not published; for a live story, what changed since it was. */
  reasons: string[];
  /** The story should be public (once its article is written and passes its checks). */
  publish: boolean;
  /** Write the article now. */
  wantsArticle: boolean;
}

function wantsArticle({ article }: StoryRecord, outside: VerdictResult, now: number): boolean {
  if (article === null || article.outside !== outside) return true;
  const { maxTries, retryMs } = ARTICLE_RULES;
  return article.problems.length > 0 && article.tries < maxTries && now - Date.parse(article.writtenAt) >= retryMs;
}

export function decide(story: StoryRecord, e: Evaluation, now: number): Decision {
  const outside = outsideOf(story);
  const offSite = (status: StoryState, reasons: string[]): Decision => ({ status, reasons, publish: false, wantsArticle: false });

  if (story.takenDown) return offSite("not_published", []);

  // Before the news check nothing can be published.
  if (!story.check) {
    if (readyForCheck(e)) return offSite("gathering", [story.checkState === "failed" ? "news_check_failed" : "news_check_waiting"]);
    const decision = rules(story, e, "no_coverage");
    return offSite(decision.status, decision.reasons);
  }

  const decision = rules(story, e, outside);

  // Accounts alone never take a live story down, or a flood of false ones could
  // remove a true story. News outlets that contradict it do.
  if (story.publishedAt && outside !== "contradicted") {
    return {
      status: outside === "confirmed" ? "verified" : "witness_corroborated",
      reasons: decision.status === "held_for_review" ? decision.reasons : [],
      publish: true,
      wantsArticle: wantsArticle(story, outside, now),
    };
  }

  if (decision.status === "verified" || decision.status === "witness_corroborated") {
    return { status: decision.status, reasons: [], publish: true, wantsArticle: wantsArticle(story, outside, now) };
  }
  return offSite(decision.status, decision.reasons);
}
