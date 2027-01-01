import { countsFor } from "../factcheck/verdicts";
import type { Locale } from "../i18n/config";
import type { EventType, VerdictResult } from "../factcheck/types";
import { isExample } from "./example";
import { canListFalse, falseClaims } from "./falseReport";
import { outsideOf, type StoryCheck, type StoryLogEntry, type StoryRecord } from "./types";

/*
 * Everything readers get. Each shape is built field by field, so nothing about
 * the writers or their accounts can slip onto a public page.
 */

export interface PublicSource {
  outlet: string;
  url: string;
  title: string | null;
}

/** The given sources that readers may see, one per outlet. */
function publicSources(check: StoryCheck | null, ids: Set<string>): PublicSource[] {
  const sources = new Map<string, PublicSource>();
  for (const s of check?.sources ?? []) {
    if (!ids.has(s.id) || s.tier === "unlisted" || !/^https?:\/\//.test(s.url) || sources.has(s.outlet)) continue;
    sources.set(s.outlet, { outlet: s.outlet, url: s.url, title: s.title });
  }
  return [...sources.values()];
}

// --- Published stories ---

export interface PublicStory {
  id: string;
  headline: string;
  summary: string;
  body: string;
  people: number;
  outside: VerdictResult;
  eventDate: string;
  publishedAt: string;
  /** One per outlet that backs or contradicts a main point. */
  sources: PublicSource[];
  log: StoryLogEntry[];
  example: boolean;
}

export function publicStory(story: StoryRecord, lang: Locale): PublicStory | null {
  // The news contradicting it takes a story down. This hides it at once, in the
  // minutes before the job that does so gets there.
  if (!story.publishedAt || !story.article || outsideOf(story) === "contradicted") return null;
  const used = new Set(story.check?.verdicts.flatMap((v) => [...v.supportingSourceIds, ...v.contradictingSourceIds]));
  return {
    id: story.id,
    headline: story.article.headline[lang],
    summary: story.article.summary[lang],
    body: story.article.body[lang],
    people: story.evaluation?.people ?? 0,
    outside: outsideOf(story),
    eventDate: story.eventDate,
    publishedAt: story.publishedAt,
    sources: publicSources(story.check, used),
    log: story.log,
    example: isExample(story.id),
  };
}

// --- On review: topics that are not published ---

/**
 * A topic needs this many people before it is listed. With fewer, the page
 * itself could tell someone that one of a handful of witnesses has written.
 */
export const TOPIC_MIN_PEOPLE = 5;

/**
 * One line on the On review page. Deliberately vague, because these people
 * took a risk and nothing has been published yet: no town, no exact day, no
 * number of people and no text. The text would also be unchecked words from
 * one account, and the number would help someone fake the missing ones.
 * Stories alike in all of this share one line, so no line stands for one story.
 */
export interface PublicTopic {
  eventType: EventType;
  country: StoryRecord["country"];
  /** Monday and Sunday of the week it happened in, YYYY-MM-DD. */
  weekStart: string;
  weekEnd: string;
  example: boolean;
}

const DAY_MS = 24 * 60 * 60_000;
const isoDay = (ms: number) => new Date(ms).toISOString().slice(0, 10);

function weekOf(day: string): Pick<PublicTopic, "weekStart" | "weekEnd"> {
  const ms = Date.parse(day);
  const monday = ms - ((new Date(ms).getUTCDay() + 6) % 7) * DAY_MS;
  return { weekStart: isoDay(monday), weekEnd: isoDay(monday + 6 * DAY_MS) };
}

/**
 * The topics to list, newest week first. Stories that were held back are left
 * out, and so is any story where someone was hurt or a private person is named,
 * even while it is still gathering accounts. Only people with a confirmed phone
 * number count here, so nobody can fill the page with made-up topics.
 */
export function publicTopics(stories: StoryRecord[]): PublicTopic[] {
  const topics = new Map<string, PublicTopic>();
  for (const s of stories) {
    const e = s.evaluation;
    if (s.status !== "gathering" || s.publishedAt || s.takenDown) continue;
    if (!e || e.confirmedPeople < TOPIC_MIN_PEOPLE || e.harm || e.namesPrivatePerson) continue;
    const topic: PublicTopic = { eventType: s.eventType, country: s.country, ...weekOf(s.eventDate), example: isExample(s.id) };
    topics.set(Object.values(topic).join("|"), topic);
  }
  // Never ordered by size or latest activity, which would give those away.
  return [...topics.values()].sort(
    (a, b) => b.weekStart.localeCompare(a.weekStart) || a.country.localeCompare(b.country) || a.eventType.localeCompare(b.eventType),
  );
}

// --- Fake news: claims that several news outlets contradict ---

export interface PublicFalseReport {
  id: string;
  claim: string;
  fact: string;
  checkedAt: string;
  /** The outlets that say otherwise. */
  sources: PublicSource[];
  example: boolean;
}

export function publicFalseReport(story: StoryRecord, lang: Locale): PublicFalseReport | null {
  const { check } = story;
  const report = check?.falseReport;
  if (!check || !report?.listedAt || story.publishedAt || !canListFalse(story)) return null;
  const claims = new Map(falseClaims(check).map((c) => [c.id, c]));
  const byId = new Map(check.sources.map((s) => [s.id, s]));
  const against = check.verdicts.flatMap((v) => {
    const claim = claims.get(v.claimId);
    return claim ? v.contradictingSourceIds.filter((id) => byId.has(id) && countsFor(claim, byId.get(id)!)) : [];
  });
  return {
    id: story.id,
    claim: report.claim[lang],
    fact: report.fact[lang],
    checkedAt: check.checkedAt,
    sources: publicSources(check, new Set(against)),
    example: isExample(story.id),
  };
}
