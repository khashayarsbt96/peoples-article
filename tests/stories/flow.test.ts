import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { z } from "zod";
import { MemoryStore } from "@/lib/db";
import type { AiResult, EvidenceSearch, FactCheckAI, ResearchRequest, StructuredModel } from "@/lib/factcheck/ai";
import type { Claim, FactCheckReport, Research } from "@/lib/factcheck/types";
import { writeArticle } from "@/lib/stories/article";
import { advanceStory, placeWaiting } from "@/lib/stories/run";
import { publicFalseReport, publicTopics } from "@/lib/stories/public";
import { ArticleSchema, FalseReportSchema, MatchSchema, PrivatePeopleSchema, type StoryRecord } from "@/lib/stories/types";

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
  /** Independent outlets that report the news above. */
  outlets = 3;
  /** Private people a text still names, as the second AI sees it. */
  privatePeople = (text: string): string[] => (text.includes("Dana Levi") ? ["Dana Levi"] : []);
  reportsHarm = false;
  prompts: string[] = [];
  body = "People there said drivers stopped work. About 200 took part.";

  async generate<S extends z.ZodType>({ schema, prompt }: { schema: S; prompt: string }): Promise<AiResult<z.infer<S>>> {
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
        this.prompts.push(prompt);
        const all = (text: string) => ({ en: text, fa: text, he: text });
        return {
          headline: all("Bus strike in Haifa"),
          summary: all("Drivers stopped work."),
          body: all(this.body),
          reports_deaths_or_injuries: this.reportsHarm,
          names_private_individual: false,
        };
      }
      if ((schema as unknown) === FalseReportSchema) {
        this.falseWritten += 1;
        const all = (text: string) => ({ en: text, fa: text, he: text });
        return { claim: all("Bus drivers in Haifa stopped work."), fact: all(this.falseFact), names_private_individual: false };
      }
      if ((schema as unknown) === PrivatePeopleSchema) return { private_people: this.privatePeople(prompt) };
      const yes = this.news === "confirmed";
      const no = this.news === "contradicted";
      return {
        sources: [],
        verdicts: ["C1", "C2", "C3"].map((claim_id) => ({
          claim_id,
          result: this.news,
          supporting_source_ids: yes ? ["S1"] : [],
          contradicting_source_ids: no ? ["S1", "S2", "S3"] : [],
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
    const urls = ["https://www.reuters.com/x", "https://www.bbc.com/x", "https://www.haaretz.com/x"].slice(0, this.outlets);
    const sources = this.news === "no_coverage" ? [] : urls.map((url) => ({ url, title: "x", publishedAt: null, quotes: ["x"] }));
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
async function write(over: Partial<FactCheckReport> = {}, passkey = false): Promise<string> {
  vi.setSystemTime(Date.now() + 20 * 60_000);
  const n = ++count;
  const contributorId = passkey
    ? await memory.createPasskeyContributor({ id: `key-${n}`, publicKey: "x", counter: 0 })
    : await memory.upsertContributor(`phone-${n}`);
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
async function people(n: number, over: Partial<FactCheckReport> = {}, passkey = false) {
  for (let i = 0; i < n; i++) {
    await write(over, passkey);
    await move();
  }
}
async function daysLater(days: number) {
  vi.setSystemTime(Date.now() + days * 24 * 60 * 60_000 + 60 * 60_000);
  await advanceStory((await onlyStory()).id, memory.stories, ai, { maxChecksPerDay: 10 });
}
const HURT = { safety: { deaths_or_injuries: true, names_private_individual: false } };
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

  it("keeps a story with deaths or injuries off the site until the news confirms it, however many people agree", async () => {
    pretend.news = "no_coverage";
    await people(1, HURT);
    await people(34);
    expect(await onlyStory()).toMatchObject({ status: "held_for_review", reasons: ["harm_needs_news"], publishedAt: null });
    expect(pretend.written).toBe(0);

    pretend.news = "confirmed";
    await daysLater(3);
    expect(await onlyStory()).toMatchObject({ status: "verified", publishedAt: expect.any(String) });
  });

  it("leaves new, unconfirmed injuries out of a story that is already live", async () => {
    pretend.news = "no_coverage";
    await people(30);
    const before = await onlyStory();
    expect(before.publishedAt).not.toBeNull();
    const hurt = { ...claim("C2", "A driver was hurt.", "detail"), harm: true };
    // The pretend AI links a second claim to C2, so give this one no link: it becomes a claim of its own.
    await people(12, { ...HURT, claims: [report().claims[0], claim("C2", "About 200 drivers took part.", "detail"), hurt] });
    const after = await onlyStory();
    expect(after).toMatchObject({ publishedAt: before.publishedAt, article: before.article, reasons: ["harm_needs_news"] });
  });

  it("gives the writing AI a death or injury only when the news confirms it", async () => {
    pretend.news = "no_coverage";
    await people(30);
    const live = await onlyStory();
    const claims = [...live.claims, { id: "C3", role: "detail" as const, text: "A driver was hurt.", versions: [], harm: true }];
    const tallies = [...live.evaluation!.tallies, { claimId: "C3", people: 20, against: 0, shared: true, disputed: false }];
    const write = async (result: "confirmed" | "no_coverage") => {
      const verdicts = [...live.check!.verdicts, { ...live.check!.verdicts[0], claimId: "C3", result }];
      await writeArticle({ ...live, claims }, { ...live.evaluation!, harm: true, tallies }, { ...live.check!, verdicts }, ai, new Date());
      return pretend.prompts.at(-1);
    };
    expect(await write("no_coverage")).not.toContain("A driver was hurt.");
    expect(await write("confirmed")).toContain("A driver was hurt.");
  });

  it("does not publish an article that says someone was hurt when the facts don't", async () => {
    pretend.reportsHarm = true;
    await people(15);
    expect(pretend.written).toBe(2);
    expect(await onlyStory()).toMatchObject({ reasons: ["article_harm_unconfirmed"], publishedAt: null });
  });

  it("has a private person's name taken out, and publishes", async () => {
    pretend.body = "Dana Levi stopped work with the others.";
    const clean = pretend.generate.bind(pretend);
    vi.spyOn(pretend, "generate").mockImplementation(async (request) => {
      if (request.prompt.includes("An earlier version")) pretend.body = "A driver stopped work with the others.";
      return clean(request);
    });
    await people(15, { safety: { deaths_or_injuries: false, names_private_individual: true } });
    const story = await onlyStory();
    expect(story).toMatchObject({ status: "verified", publishedAt: expect.any(String) });
    expect(JSON.stringify(story.article)).not.toContain("Dana Levi");
    expect(pretend.prompts[1]).toContain("Dana Levi"); // told what to leave out
  });

  it("does not publish when the name can't be taken out, and tries three times, a day apart", async () => {
    pretend.body = "Dana Levi stopped work with the others.";
    await people(15);
    expect(await onlyStory()).toMatchObject({ status: "held_for_review", reasons: ["article_names_private_person"], publishedAt: null });
    expect(pretend.written).toBe(2);
    await people(2); // more accounts don't cost more tries
    expect(pretend.written).toBe(2);
    await daysLater(1);
    await daysLater(1);
    await daysLater(1);
    expect(pretend.written).toBe(6);
    expect((await onlyStory()).publishedAt).toBeNull();
  });

  it("does not publish when the check for names gives no answer", async () => {
    const answer = pretend.generate.bind(pretend);
    vi.spyOn(pretend, "generate").mockImplementation(async (request) =>
      (request.schema as unknown) === PrivatePeopleSchema ? { ok: false, reason: "error" } : answer(request),
    );
    await people(15);
    expect(await onlyStory()).toMatchObject({ status: "gathering", reasons: ["article_waiting"], publishedAt: null, article: null });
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

  it("stays down when more accounts arrive after the owner took it down", async () => {
    await people(15);
    const { id } = await onlyStory();
    await memory.stories.updateStory(id, { takenDown: true, status: "not_published", publishedAt: null });
    await people(3);
    expect(await onlyStory()).toMatchObject({ status: "not_published", publishedAt: null });
  });

  it("comes off the site when the news contradicts it, and back when the news corrects itself", async () => {
    pretend.news = "no_coverage";
    await people(30);
    expect((await onlyStory()).publishedAt).not.toBeNull();
    pretend.news = "contradicted";
    await daysLater(1);
    expect(await onlyStory()).toMatchObject({ status: "held_for_review", reasons: ["outside_contradicted"], publishedAt: null });
    pretend.news = "confirmed";
    await daysLater(3);
    const story = await onlyStory();
    expect(story).toMatchObject({ status: "verified", publishedAt: expect.any(String) });
    expect(story.log.map((l) => l.kind)).toEqual(["published", "taken_down", "published"]);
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

  it("does not publish a story the owner took down while the news check was running", async () => {
    pretend.duringNews = async () => {
      await memory.stories.updateStory((await onlyStory()).id, { takenDown: true, status: "not_published" });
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

describe("stories that lean on passkey writers", () => {
  it("are published at 30 people with the news, counting confirmed people too", async () => {
    await people(10);
    await people(19, {}, true);
    expect(pretend.searches).toHaveLength(0);
    expect(await onlyStory()).toMatchObject({ status: "gathering", evaluation: { people: 29, confirmedPeople: 10, withPasskeys: true } });
    await people(1, {}, true);
    expect(await onlyStory()).toMatchObject({ status: "verified", publishedAt: expect.any(String), evaluation: { people: 30 } });
  });

  it("are never published without the news", async () => {
    pretend.news = "no_coverage";
    await people(40, {}, true);
    expect(await onlyStory()).toMatchObject({ status: "gathering", reasons: ["passkeys_need_news"], publishedAt: null });
  });

  it("can use only half of the day's news checks", async () => {
    for (let i = 0; i < 30; i++) await write({}, true);
    await move(1);
    expect(pretend.searches).toHaveLength(0);
    await advanceStory((await onlyStory()).id, memory.stories, ai, { maxChecksPerDay: 2 });
    expect(pretend.searches).toHaveLength(1);
  });

  it("never gain weight, even after the news confirms one", async () => {
    await people(30, {}, true);
    const verified = vi.spyOn(memory.stories, "verifiedStories");
    await advanceStory((await onlyStory()).id, memory.stories, ai, { maxChecksPerDay: 10 });
    expect(verified).toHaveBeenCalledWith([], expect.anything());
  });

  it("take the place and summary of the first confirmed writer who joins", async () => {
    const elsewhere = { type: "strike", place: "Haifa, 12 Port Street", country: "IL", date: "2026-12-10" } as const;
    await people(2, { event: elsewhere, eventSummary: "Riot in Haifa." }, true);
    expect(await onlyStory()).toMatchObject({ place: "Haifa, 12 Port Street", summary: "Riot in Haifa." });
    await people(1);
    expect(await onlyStory()).toMatchObject({ place: "Haifa", summary: "Bus drivers stopped work in Haifa." });
  });
});

const falsePage = async () => (await memory.stories.listFalse(10)).flatMap((s) => publicFalseReport(s, "en") ?? []);

describe("the Fake news page", () => {
  it("lists a claim by itself when three outlets contradict it", async () => {
    pretend.news = "contradicted";
    await people(14);
    expect(await falsePage()).toEqual([]);
    await people(1);
    expect(await onlyStory()).toMatchObject({ status: "held_for_review", reasons: ["outside_contradicted"], article: null });
    expect(await falsePage()).toMatchObject([
      {
        claim: "Bus drivers in Haifa stopped work.",
        fact: pretend.falseFact,
        sources: [{ outlet: "Reuters" }, { outlet: "BBC" }, { outlet: "Haaretz" }],
      },
    ]);
    // More people saying the same neither removes it nor costs anything.
    await people(2);
    expect(await falsePage()).toHaveLength(1);
    expect(pretend.falseWritten).toBe(1);
  });

  it("never treats missing news coverage as false", async () => {
    pretend.news = "no_coverage";
    await people(16);
    expect(pretend.falseWritten).toBe(0);
    expect(await falsePage()).toEqual([]);
  });

  it("only keeps the story off the site when two outlets contradict it", async () => {
    pretend.news = "contradicted";
    pretend.outlets = 2;
    await people(30);
    expect(await onlyStory()).toMatchObject({ status: "held_for_review", reasons: ["outside_contradicted"], publishedAt: null });
    expect(pretend.falseWritten).toBe(0);
    expect(await falsePage()).toEqual([]);
  });

  it("loses an entry that the owner takes down, for good", async () => {
    pretend.news = "contradicted";
    await people(15);
    await memory.stories.updateStory((await onlyStory()).id, { takenDown: true, status: "not_published" });
    expect(await falsePage()).toEqual([]);
    await daysLater(3);
    expect(await falsePage()).toEqual([]);
    expect(publicFalseReport(await onlyStory(), "en")).toBeNull();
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

  it("never lets an old news check overwrite a newer one", async () => {
    pretend.news = "contradicted";
    await people(15);
    const old = await onlyStory();
    pretend.news = "confirmed";
    await daysLater(1);
    expect(await memory.stories.updateStory(old.id, { check: old.check }, { ifCheckedAt: old.check!.checkedAt })).toBe(false);
    expect(await onlyStory()).toMatchObject({ status: "verified", check: { outside: { result: "confirmed" } } });
    expect(await falsePage()).toEqual([]);
  });

  it("refuses a text that names a private person or has numbers nobody gave", async () => {
    pretend.news = "contradicted";
    pretend.falseFact = "Reuters reports that Dana Levi and 47 drivers worked as usual.";
    await people(15);
    const story = await onlyStory();
    expect(pretend.falseWritten).toBe(2); // one more try
    expect(story.check?.falseReport).toMatchObject({ problems: ["numbers_unsupported", "names_private_person"], listedAt: null });
    expect(await falsePage()).toEqual([]);
    // Not even if it were saved as listed.
    const listed = { ...story.check!, falseReport: { ...story.check!.falseReport!, listedAt: new Date().toISOString() } };
    await memory.stories.updateStory(story.id, { check: listed });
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
    await people(1, HURT);
    expect(await onlyStory()).toMatchObject({ status: "gathering" });
    expect(await topics()).toEqual([]);
  });

  it("counts only people with a confirmed number", async () => {
    await people(20, {}, true);
    await people(4);
    expect(await topics()).toEqual([]);
    await people(1);
    expect(await topics()).toHaveLength(1);
  });

  it("gives two stories alike in kind, country and week one line", async () => {
    await people(5);
    const story = await onlyStory();
    expect(publicTopics([story, { ...story, id: "another", place: "Eilat", eventDate: "2026-12-12" }])).toHaveLength(1);
    expect(publicTopics([{ ...story, takenDown: true }])).toEqual([]);
  });
});
