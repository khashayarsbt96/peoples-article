import type { Locale } from "../i18n/config";
import type { VerdictResult } from "../factcheck/types";
import { isExample } from "./example";
import { outsideOf, type StoryLogEntry, type StoryRecord } from "./types";

/**
 * The only parts of a story readers get. Built field by field, so nothing
 * about the writers or their accounts can slip onto a public page.
 */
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
  sources: { outlet: string; url: string; title: string | null }[];
  log: StoryLogEntry[];
  example: boolean;
}

export function publicStory(story: StoryRecord, lang: Locale): PublicStory | null {
  if (!story.publishedAt || !story.article) return null;
  const used = new Set(story.check?.verdicts.flatMap((v) => [...v.supportingSourceIds, ...v.contradictingSourceIds]));
  const sources = new Map<string, PublicStory["sources"][number]>();
  for (const s of story.check?.sources ?? []) {
    if (!used.has(s.id) || s.tier === "unlisted" || !/^https?:\/\//.test(s.url) || sources.has(s.outlet)) continue;
    sources.set(s.outlet, { outlet: s.outlet, url: s.url, title: s.title });
  }
  return {
    id: story.id,
    headline: story.article.headline[lang],
    summary: story.article.summary[lang],
    body: story.article.body[lang],
    people: story.evaluation?.people ?? 0,
    outside: outsideOf(story),
    eventDate: story.eventDate,
    publishedAt: story.publishedAt,
    sources: [...sources.values()],
    log: story.log,
    example: isExample(story.id),
  };
}
