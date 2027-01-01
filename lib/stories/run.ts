import { randomUUID } from "node:crypto";
import type { FactCheckAI, StructuredModel } from "../factcheck/ai";
import { checkClaims } from "../factcheck/pipeline";
import { MAX_POINTS, writeArticle } from "./article";
import { checkDue, decide } from "./decide";
import { wantsFalseReport, writeFalseReport } from "./falseReport";
import { MATCH_RULES, candidates, placeAccount } from "./match";
import { toCheckClaims } from "./prompts";
import { evaluateStory, sharedClaims, trustOf } from "./score";
import { MAX_COMPARE_ATTEMPTS, type StoryPatch, type StoryStore } from "./store";
import { outsideOf, type Article, type Evaluation, type StoryLogEntry, type StoryRecord } from "./types";

/*
 * Moving stories forward. Two jobs, both safe to run at any time and on
 * several servers at once:
 *   - placeWaiting: compare accounts that have been read with open stories.
 *   - advanceStory: score a story, check the news if it is time, and publish.
 */

const LOCK_MS = 5 * 60_000;
const DAY_MS = 24 * 60 * 60_000;

export interface RunOptions {
  /** Do not start another AI step after this moment (ms since 1970). */
  deadline?: number;
  now?: () => Date;
}

/** Compare every waiting account. Returns the stories that gained an account. */
export async function placeWaiting(store: StoryStore, reader: StructuredModel, options: RunOptions = {}): Promise<Set<string>> {
  const deadline = options.deadline ?? Infinity;
  const touched = new Set<string>();
  const failed = new Set<string>();
  const holder = randomUUID();

  // Look again after letting go of the lock: an account that finished being
  // read just before then found the lock taken and left it to this run.
  while (Date.now() < deadline && (await store.nextToPlace(failed))) {
    if (!(await store.lock(holder, LOCK_MS))) break;
    try {
      const started = Date.now();
      for (;;) {
        // Leave a wide margin so the lock never runs out during a step.
        if (Date.now() >= Math.min(deadline, started + LOCK_MS / 2)) break;
        const account = await store.nextToPlace(failed);
        if (!account) break;
        const stories = candidates(account, await store.storiesAround(account.eventDate, MATCH_RULES.windowDays));
        const placed = await placeAccount(account, stories, reader);
        if (!placed.ok) {
          failed.add(account.accountId);
          // A refusal will not change on retry; an error might.
          await store.noteCompareFailure(account.accountId, placed.reason === "refused" ? MAX_COMPARE_ATTEMPTS : account.attempts + 1);
          continue;
        }
        const { claims, stances } = placed.value;
        const storyId =
          placed.value.storyId ??
          (await store.createStory({
            country: account.event.country,
            eventType: account.event.type,
            place: account.event.place,
            eventDate: account.eventDate,
            summary: account.summary,
          }));
        await store.attach(storyId, account.accountId, claims, stances);
        touched.add(storyId);
      }
    } finally {
      await store.unlock(holder);
    }
  }
  return touched;
}

export interface AdvanceOptions extends RunOptions {
  /** Most news checks started in any 24 hours, across all stories. */
  maxChecksPerDay: number;
}

/** A story as it is now, scored from the accounts it has now. */
async function load(id: string, store: StoryStore): Promise<{ story: StoryRecord; evaluation: Evaluation } | null> {
  const story = await store.getStory(id);
  if (!story) return null;
  const members = await store.getMembers(id);
  const verified = await store.verifiedStories([...new Set(members.map((m) => m.contributorId))], id);
  const trust = new Map([...verified].map(([who, count]) => [who, trustOf(count)]));
  return { story, evaluation: evaluateStory(story.claims, members, trust) };
}

/**
 * Score a story and take it as far as it can go now. Without an AI it is only
 * scored. Anything that fails is left for the next account or the scheduled job.
 *
 * The AI steps take minutes, and more people may write or an editor may decide
 * meanwhile. So the story is loaded again after each one, and what gets saved
 * is always worked out from the latest state.
 */
export async function advanceStory(id: string, store: StoryStore, ai: FactCheckAI | null, options: AdvanceOptions): Promise<void> {
  const now = options.now ?? (() => new Date());
  const inTime = () => Date.now() < (options.deadline ?? Infinity);
  let current = await load(id, store);
  if (!current) return;

  if (ai && inTime() && checkDue(current.story, current.evaluation, now().getTime())) {
    await checkNews(current.story, current.evaluation, store, ai, now(), options.maxChecksPerDay);
    current = await load(id, store);
    if (!current) return;
  }

  // Written for the editor to read. It stays off the site until they confirm it.
  if (ai && inTime() && wantsFalseReport(current.story)) {
    const basis = current.story.check!;
    const result = await writeFalseReport(current.story, basis, ai.model, now());
    const latest = await store.getStory(id);
    // A newer check may say something else, so the text only goes with its own.
    if (result.ok && latest && wantsFalseReport(latest) && latest.check!.checkedAt === basis.checkedAt) {
      await store.updateStory(id, { check: { ...latest.check!, falseReport: result.value } });
    }
    current = await load(id, store);
    if (!current) return;
  }

  let written: Article | null = null;
  if (ai && inTime() && current.story.check && decide(current.story, current.evaluation).wantsArticle) {
    const result = await writeArticle(current.story, current.evaluation, current.story.check, ai.model, now());
    if (result.ok) written = result.value;
    current = await load(id, store);
    if (!current) return;
  }

  const { story, evaluation } = current;
  const decision = decide(story, evaluation);
  // Another run may have written the article in the meantime: keep that one.
  const article = written && decision.wantsArticle ? written : story.article;

  const patch: StoryPatch = { evaluation, article, status: decision.status, reasons: decision.reasons };
  if (decision.publish) {
    const approved = story.editorDecision === "publish";
    if (!article) {
      patch.status = "gathering";
      patch.reasons = ["article_waiting"];
    } else if (article.problems.length > 0 && !approved && !story.publishedAt) {
      patch.status = "held_for_review";
      patch.reasons = article.problems;
    } else if (article.problems.length > 0 && !approved && article !== story.article) {
      // Already live: readers keep the version they have, and an editor is told
      // why the new one was not used. Marked as current so it isn't rewritten
      // for every new account.
      patch.article = { ...story.article!, outside: article.outside, problems: article.problems };
      patch.reasons = [...decision.reasons, ...article.problems];
    } else {
      Object.assign(patch, publishing(story, article !== story.article, now().toISOString()));
    }
  }
  await store.updateStory(id, patch, { unlessRejected: true });
}

/** What changes for readers, with an entry in the story's public log. */
function publishing(story: StoryRecord, newArticle: boolean, at: string): StoryPatch {
  const add = (kind: StoryLogEntry["kind"]): StoryPatch => ({ log: [...story.log, { at, kind }] });
  if (!story.publishedAt) return { publishedAt: at, ...add("published") };
  if (!newArticle) return {};
  return add(outsideOf(story) === "confirmed" ? "confirmed" : "updated");
}

/** Run one news check for the whole story, on the claims its people share. */
async function checkNews(
  story: StoryRecord,
  evaluation: Evaluation,
  store: StoryStore,
  ai: FactCheckAI,
  now: Date,
  maxPerDay: number,
): Promise<void> {
  const dayAgo = new Date(now.getTime() - DAY_MS).toISOString();
  if ((await store.countChecksSince(dayAgo)) >= maxPerDay) return;
  if (!(await store.startCheck(story, now.toISOString()))) return;

  const claims = toCheckClaims(sharedClaims(story.claims, evaluation, MAX_POINTS));
  const outcome = await checkClaims(
    {
      claims,
      eventSummary: story.summary,
      // The claims are in English; the search also covers the country's own language.
      language: story.country === "IL" ? "he" : story.country === "IR" ? "fa" : "en",
      approxPlace: story.place,
      eventDate: story.eventDate,
      submittedAt: now.toISOString().slice(0, 10),
      citedOutlets: [],
      citedUrls: [],
    },
    ai,
  );
  if (!outcome.ok) {
    console.error("stories: news check failed", outcome.stage, outcome.reason);
    await store.updateStory(story.id, { checkState: "failed" });
    return;
  }
  const check = {
    ...outcome.value,
    claims,
    checkedAt: now.toISOString(),
    provider: ai.model.name === ai.search.name ? ai.model.name : `${ai.model.name} + ${ai.search.name}`,
  };
  await store.updateStory(story.id, { checkState: "done", check });
}
