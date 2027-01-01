import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { z } from "zod";
import { MemoryStore } from "@/lib/db";
import type { AiResult, EvidenceSearch, FactCheckAI, ResearchRequest, StructuredModel } from "@/lib/factcheck/ai";
import type { Claim, FactCheckReport, Research } from "@/lib/factcheck/types";
import { advanceStory, placeWaiting } from "@/lib/stories/run";
import { canListFalse } from "@/lib/stories/falseReport";
import { publicFalseReport, publicTopics } from "@/lib/stories/public";
import { ArticleSchema, FalseReportSchema, MatchSchema, type StoryRecord } from "@/lib/stories/types";

/*
 * Accounts from many people going all the way to a published story, on the
 * in-memory store with a pretend AI. The event and the people are made up.
 */

const claim = (id: string, text: string, role: Claim["role"]): Claim => ({
  id,
  text,
  quote: text,
  role,
  basis: "witnessed",
  attributedTo: null,
  isStatement: false,
});

function report(over: Partial<FactCheckReport> = {}): FactCheckReport {
  return {
    version: 1,
    checkedAt: "2026-12-10T08:00:00Z",
    provider: "pretend",
    language: "he",
    eventSummary: "Bus drivers stopped work in Haifa.",
    submissionKind: "first_hand",
    citedOutlets: [],
    citedUrls: [],
    safety: { deaths_or_injuries: false, names_private_individual: false },
    event: { type: "strike", place: "Haifa", country: "IL", date: "2026-12-10" },
    claims: [claim("C1", "Bus drivers stopped work in Haifa.", "core"), claim("C2", "About 200 drivers took part.", "detail")],
    droppedClaims: 0,
    sources: [],
    verdicts: [],
    outside: null,
    provisionalStatus: null,
    searches: 0,
    ...over,
  };
}

class PretendAI implements StructuredModel, EvidenceSearch {
  readonly name = "pretend";
  compared = 0;
  written = 0;
  searches: ResearchRequest[] = [];
  /** What the news says. */
  news: "confirmed" | "no_coverage" | "contradicted" = "confirmed";
  failNews = false;
  /** Something that happens while the news check is running. */
  duringNews: (() => Promise<void>) | null = null;
  falseFact = "Reuters reports that the drivers worked as usual.";
  falseWritten = 0;
  namesPrivatePerson = false;
  body = "People there said drivers stopped work. About 200 took part.";

  async generate<S extends z.ZodType>({ schema }: { schema: S }): Promise<AiResult<z.infer<S>>> {
    const answer = () => {
      if ((schema as unknown) === MatchSchema) {
        this.compared += 1;
        return {
          story_id: "T1",
          links: [
            { account_claim: "A1", story_claim: "C1", stance: "supports" },
            { account_claim: "A2", story_claim: "C2", stance: "differs" },
          ],
        };
      }
      if ((schema as unknown) === ArticleSchema) {
        this.written += 1;
        const all = (text: string) => ({ en: text, fa: text, he: text });
        return {
          headline: all("Bus strike in Haifa"),
          summary: all("Drivers stopped work."),
          body: all(this.body),
          reports_deaths_or_injuries: false,
          names_private_individual: false,
        };
      }
      if ((schema as unknown) === FalseReportSchema) {
        this.falseWritten += 1;
        const all = (text: string) => ({ en: text, fa: text, he: text });
        return { claim: all("Bus drivers in Haifa stopped work."), fact: all(this.falseFact), names_private_individual: this.namesPrivatePerson };
      }
      const yes = this.news === "confirmed";
      const no = this.news === "contradicted";
      return {
        sources: yes || no ? [{ id: "S1", origin: "Reuters" }] : [],
        verdicts: ["C1", "C2"].map((claim_id) => ({
          claim_id,
          result: this.news,
          supporting_source_ids: yes ? ["S1"] : [],
          contradicting_source_ids: no ? ["S1"] : [],
          explanation: "",
          correction: no ? "The drivers worked as usual." : null,
        })),
      };
    };
    return { ok: true, value: schema.parse(answer()) as z.infer<S> };
  }

  async research(request: ResearchRequest): Promise<AiResult<Research>> {
    this.searches.push(request);
    await this.duringNews?.();
    if (this.failNews) return { ok: false, reason: "error" };
    const sources =
      this.news !== "no_coverage"
        ? [{ url: "https://www.reuters.com/x", title: "x", publishedAt: null, quotes: ["x"] }]
        : [];
    return { ok: true, value: { notes: "", sources, searches: 2 } };
  }
}

let memory: MemoryStore;
let pretend: PretendAI;
let ai: FactCheckAI;
let count = 0;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-10T08:00:00Z") });
  vi.spyOn(console, "error").mockImplementation(() => {});
  memory = new MemoryStore();
  pretend = new PretendAI();
  ai = { reader: pretend, model: pretend, search: pretend };
  count = 0;
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

/** A new person signs up and saves an account in their own words, 20 minutes after the last one. */
async function write(over: Partial<FactCheckReport> = {}): Promise<string> {
  vi.setSystemTime(Date.now() + 20 * 60_000);
  const n = ++count;
  const contributorId = await memory.upsertContributor(`phone-${n}`);
  const id = await memory.saveAccount({
    contributorId,
    uiLocale: "he",
    country: "IL",
    approxPlace: null,
    eventDate: "2026-12-10",
    rawText: Array.from({ length: 15 }, (_, w) => `person${n}word${w}`).join(" "),
    approvedTitle: null,
    approvedText: "x",
    polishedByAi: false,
  });
  await memory.saveCheck(id, { status: "done", attempts: 1, provider: "pretend", report: report(over) });
  return id;
}

async function move(maxChecksPerDay = 10) {
  for (const id of await placeWaiting(memory.stories, ai.reader)) {
    await advanceStory(id, memory.stories, ai, { maxChecksPerDay });
  }
}
async function people(n: number, over: Partial<FactCheckReport> = {}) {
  for (let i = 0; i < n; i++) {
    await write(over);
    await move();
  }
}
const onlyStory = async () => {
  const all = await memory.stories.listForEditor(10);
  expect(all).toHaveLength(1);
  return all[0];
};

describe("from accounts to a published story", () => {
  it("publishes by itself once enough people agree and the news confirms it", async () => {
    await people(14);
    expect(await onlyStory()).toMatchObject({ status: "gathering", publishedAt: null });
    expect(pretend.searches).toHaveLength(0); // nothing spent on the news yet
    expect(pretend.compared).toBe(13); // the first account had nothing to compare with

    await people(1);
    const story = await onlyStory();
    expect(story).toMatchObject({ status: "verified", reasons: [] });
    expect(story.evaluation).toMatchObject({ people: 15, consistency: 1 });
    expect(story.publishedAt).not.toBeNull();
    expect(story.log.map((l) => l.kind)).toEqual(["published"]);
    expect(await memory.stories.listPublished(5)).toHaveLength(1);

    // More people update the count, without another check or another article.
    await people(3);
    expect((await onlyStory()).evaluation?.people).toBe(18);
    expect(pretend.searches).toHaveLength(1);
    expect(pretend.written).toBe(1);
  });

  it("sends the news check only the shared claims, never who wrote them", async () => {
    await people(15);
    const [request] = pretend.searches;
    expect(request.claims.map((c) => c.text)).toEqual(["Bus drivers stopped work in Haifa.", "About 200 drivers took part."]);
    expect(JSON.stringify(request)).not.toContain("person1word");
  });

  it("without news coverage, waits for 30 people and labels it, then upgrades it", async () => {
    pretend.news = "no_coverage";
    await people(29);
    expect(await onlyStory()).toMatchObject({ status: "gathering", publishedAt: null });
    await people(1);
    expect(await onlyStory()).toMatchObject({ status: "witness_corroborated" });
    expect((await onlyStory()).publishedAt).not.toBeNull();

    // A day later the news has it.
    pretend.news = "confirmed";
    vi.setSystemTime(Date.now() + 25 * 60 * 60_000);
    await advanceStory((await onlyStory()).id, memory.stories, ai, { maxChecksPerDay: 10 });
    const story = await onlyStory();
    expect(story.status).toBe("verified");
    expect(story.log.map((l) => l.kind)).toEqual(["published", "confirmed"]);
    expect(pretend.written).toBe(2);
  });

  it("holds a story with deaths or injuries until an editor says yes", async () => {
    await people(14);
    await people(1, { safety: { deaths_or_injuries: true, names_private_individual: false } });
    const held = await onlyStory();
    expect(held).toMatchObject({ status: "held_for_review", reasons: ["needs_editor_before_publishing"], publishedAt: null });
    expect(held.article?.headline.en).toBe("Bus strike in Haifa"); // ready for the editor to read

    await memory.stories.updateStory(held.id, { editorDecision: "publish" });
    await advanceStory(held.id, memory.stories, ai, { maxChecksPerDay: 10 });
    expect((await onlyStory()).publishedAt).not.toBeNull();
    expect(pretend.written).toBe(1); // the text the editor read is the text that is published
  });

  it("never publishes an article with a number nobody gave", async () => {
    pretend.body = "At least 47 drivers took part.";
    await people(15);
    expect(pretend.written).toBe(2); // one more try
    expect(await onlyStory()).toMatchObject({
      status: "held_for_review",
      reasons: ["article_numbers_unsupported"],
      publishedAt: null,
    });
  });

  it("stays rejected when more accounts arrive", async () => {
    await people(15);
    const { id } = await onlyStory();
    await memory.stories.updateStory(id, { editorDecision: "reject", status: "not_published", publishedAt: null });
    await people(3);
    expect(await onlyStory()).toMatchObject({ status: "not_published", publishedAt: null });
  });

  it("counts people who write while the news check is running", async () => {
    pretend.duringNews = async () => {
      pretend.duringNews = null;
      const started = Date.now();
      await write();
      await write();
      vi.setSystemTime(started + 60_000); // a minute into the check
      await move();
      expect(await onlyStory()).toMatchObject({ reasons: ["news_check_waiting"], evaluation: { people: 17 } });
    };
    await people(15);
    expect(await onlyStory()).toMatchObject({ status: "verified", evaluation: { people: 17 } });
    expect(pretend.searches).toHaveLength(1);
  });

  it("does not publish a story an editor rejected while the news check was running", async () => {
    pretend.duringNews = async () => {
      await memory.stories.updateStory((await onlyStory()).id, { editorDecision: "reject", status: "not_published" });
    };
    await people(15);
    expect(await onlyStory()).toMatchObject({ status: "not_published", publishedAt: null });
    expect(pretend.written).toBe(0);
  });

  it("keeps to the daily limit on news checks", async () => {
    for (let i = 0; i < 15; i++) await write();
    await move(0);
    expect(pretend.searches).toHaveLength(0);
    expect(await onlyStory()).toMatchObject({ status: "gathering", reasons: ["news_check_waiting"] });
  });

  it("counts every try towards the daily limit, not every story", async () => {
    pretend.failNews = true;
    await people(15);
    for (let i = 0; i < 3; i++) {
      vi.setSystemTime(Date.now() + 2 * 60 * 60_000);
      await advanceStory((await onlyStory()).id, memory.stories, ai, { maxChecksPerDay: 2 });
    }
    expect(pretend.searches).toHaveLength(2);
  });

  it("does not publish when the news check fails, and tries again later", async () => {
    pretend.failNews = true;
    await people(15);
    expect(await onlyStory()).toMatchObject({ checkState: "failed", reasons: ["news_check_failed"], publishedAt: null });
    await people(1); // 20 minutes later: too soon
    expect(pretend.searches).toHaveLength(1);
    pretend.failNews = false;
    vi.setSystemTime(Date.now() + 60 * 60_000);
    await people(1);
    expect((await onlyStory()).status).toBe("verified");
  });

  it("starts one story when two servers compare at the same moment", async () => {
    await write();
    await write();
    await Promise.all([placeWaiting(memory.stories, ai.reader), placeWaiting(memory.stories, ai.reader)]);
    await onlyStory();
    expect(memory.stories.placed.size).toBe(2);
  });

  it("gives witnesses of confirmed stories more weight next time", async () => {
    await people(15);
    const [first] = memory.accounts.values();
    const counts = await memory.stories.verifiedStories([first.contributorId], "another-story");
    expect(counts.get(first.contributorId)).toBe(1);
    // The story does not vouch for its own witnesses.
    expect((await memory.stories.verifiedStories([first.contributorId], (await onlyStory()).id)).size).toBe(0);
  });
});

/** What the editor's "Put it on the Fake news page" button saves. */
const confirmFalse = (s: StoryRecord) =>
  memory.stories.updateStory(s.id, {
    editorDecision: "reject",
    status: "not_published",
    publishedAt: null,
    check: { ...s.check!, falseReport: { ...s.check!.falseReport!, listedAt: new Date().toISOString() } },
  });
const falsePage = async () => (await memory.stories.listFalse(10)).flatMap((s) => publicFalseReport(s, "en") ?? []);

describe("the Fake news page", () => {
  it("lists a claim only after the news contradicts it and an editor confirms it", async () => {
    pretend.news = "contradicted";
    await people(15);
    const held = await onlyStory();
    expect(held).toMatchObject({ status: "held_for_review", reasons: ["outside_contradicted"], article: null });
    expect(held.check?.falseReport).toMatchObject({ listedAt: null, problems: [] }); // ready for the editor to read
    expect(await falsePage()).toEqual([]);

    await confirmFalse(held);
    expect(await falsePage()).toMatchObject([
      { claim: "Bus drivers in Haifa stopped work.", fact: pretend.falseFact, sources: [{ outlet: "Reuters" }] },
    ]);
    // More people saying the same neither removes it nor costs anything.
    await people(2);
    expect(await falsePage()).toHaveLength(1);
    expect(pretend.falseWritten).toBe(1);
  });

  it("never treats missing news coverage as false", async () => {
    pretend.news = "no_coverage";
    await people(16);
    const story = await onlyStory();
    expect(pretend.falseWritten).toBe(0);
    expect(canListFalse(story)).toBe(false);
  });

  it("drops the text when a newer news check no longer contradicts the story", async () => {
    pretend.news = "contradicted";
    await people(15);
    pretend.news = "confirmed";
    vi.setSystemTime(Date.now() + 25 * 60 * 60_000);
    await advanceStory((await onlyStory()).id, memory.stories, ai, { maxChecksPerDay: 10 });
    const story = await onlyStory();
    expect(story.status).toBe("verified");
    expect(story.check?.falseReport).toBeUndefined();
  });

  it("never lets an old news check overwrite a newer one when a claim is listed", async () => {
    pretend.news = "contradicted";
    await people(15);
    const seen = await onlyStory(); // what the editor's page loaded
    pretend.news = "confirmed";
    vi.setSystemTime(Date.now() + 25 * 60 * 60_000);
    await advanceStory(seen.id, memory.stories, ai, { maxChecksPerDay: 10 });

    const listed = { ...seen.check!, falseReport: { ...seen.check!.falseReport!, listedAt: new Date().toISOString() } };
    const patch = { editorDecision: "reject", publishedAt: null, check: listed } as const;
    expect(await memory.stories.updateStory(seen.id, patch, { ifCheckedAt: seen.check!.checkedAt })).toBe(false);
    expect(await onlyStory()).toMatchObject({ status: "verified", editorDecision: null, check: { outside: { result: "confirmed" } } });
    expect(await falsePage()).toEqual([]);
  });

  it("refuses a text that names a private person, and flags numbers nobody gave", async () => {
    pretend.news = "contradicted";
    pretend.namesPrivatePerson = true;
    pretend.falseFact = "Reuters reports that 47 drivers worked as usual.";
    await people(15);
    const story = await onlyStory();
    expect(pretend.falseWritten).toBe(2); // one more try
    expect(story.check?.falseReport?.problems).toEqual(["numbers_unsupported", "names_private_person"]);
    expect(canListFalse(story)).toBe(false);
    await confirmFalse(story); // even if it were saved as listed
    expect(await falsePage()).toEqual([]);
  });
});

describe("the On review page", () => {
  const topics = async () => publicTopics(await memory.stories.listGathering(5, 100));

  it("lists a topic from the fifth person on, without town, day, number or text, until it is published", async () => {
    await people(4);
    expect(await topics()).toEqual([]);
    await people(1);
    // The whole public record: nothing else about the story may be added here by accident.
    const line = { eventType: "strike", country: "IL", weekStart: "2026-12-07", weekEnd: "2026-12-13", example: false };
    expect(await topics()).toEqual([line]);
    await people(9);
    expect(await topics()).toEqual([line]);
    await people(1);
    expect((await onlyStory()).status).toBe("verified");
    expect(await topics()).toEqual([]);
  });

  it("never lists a topic where someone was hurt or a private person is named, even while gathering", async () => {
    await people(5);
    await people(1, { safety: { deaths_or_injuries: true, names_private_individual: false } });
    expect(await onlyStory()).toMatchObject({ status: "gathering" });
    expect(await topics()).toEqual([]);
  });

  it("gives two stories alike in kind, country and week one line", async () => {
    await people(5);
    const story = await onlyStory();
    expect(publicTopics([story, { ...story, id: "another", place: "Eilat", eventDate: "2026-12-12" }])).toHaveLength(1);
    expect(publicTopics([{ ...story, editorDecision: "publish" }])).toEqual([]);
  });
});
