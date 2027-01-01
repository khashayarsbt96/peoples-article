import { describe, expect, it } from "vitest";
import { MemoryStore } from "@/lib/db";
import { locales } from "@/lib/i18n/config";
import { newNumbers } from "@/lib/factGuard";
import { addExamples, isExample } from "@/lib/stories/example";
import { articleFacts, falseReportFacts } from "@/lib/stories/prompts";
import { falseClaims } from "@/lib/stories/falseReport";
import { publicFalseReport, publicStory, publicTopics } from "@/lib/stories/public";
import { advanceStory, takingDown } from "@/lib/stories/run";

const seeded = async () => {
  const memory = new MemoryStore();
  addExamples(memory);
  const stories = await memory.stories.listForEditor(10);
  const byType = (type: string) => stories.find((s) => s.eventType === type)!;
  return { memory, strike: byType("strike"), fire: byType("accident"), outage: byType("outage"), library: byType("other") };
};

describe("example stories on the demo link", () => {
  it("shows one story in each stage, scored by the real rules", async () => {
    const { memory, strike, fire, outage } = await seeded();
    expect(strike).toMatchObject({ status: "verified", reasons: [], evaluation: { people: 16, copies: 0, consistency: 1 } });
    expect(strike.publishedAt).not.toBeNull();
    expect(strike.evaluation!.tallies.find((t) => t.claimId === "C6")).toMatchObject({ shared: true, disputed: true });
    expect(strike.evaluation!.tallies.find((t) => t.claimId === "C7")).toMatchObject({ shared: false });

    // Someone was hurt, and the made-up news confirms it.
    expect(fire).toMatchObject({ status: "verified", reasons: [], evaluation: { harm: true } });
    expect(fire.publishedAt).not.toBeNull();
    expect(outage).toMatchObject({ status: "gathering", publishedAt: null, evaluation: { people: 3, copies: 1 } });
    expect((await memory.stories.listPublished(10)).map((s) => s.id)).toEqual([fire.id, strike.id]);

    // The normal job agrees with what was seeded.
    for (const story of [strike, fire, outage]) {
      await advanceStory(story.id, memory.stories, null, { maxChecksPerDay: 10 });
      expect(await memory.stories.getStory(story.id)).toMatchObject({ status: story.status, publishedAt: story.publishedAt });
    }
  });

  it("lets a demo visitor take a story down and hand it back to the rules, without an AI", async () => {
    const { memory, fire } = await seeded();
    const settle = () => advanceStory(fire.id, memory.stories, null, { maxChecksPerDay: 0 });
    await memory.stories.updateStory(fire.id, { ...takingDown(fire, "2026-12-17T08:00:00Z"), takenDown: true, status: "not_published" });
    await settle();
    expect(publicStory((await memory.stories.getStory(fire.id))!, "en")).toBeNull();
    await memory.stories.updateStory(fire.id, { takenDown: false, status: "gathering" });
    await settle();
    const back = (await memory.stories.getStory(fire.id))!;
    expect(back.status).toBe("verified");
    expect(publicStory(back, "en")?.log.map((l) => l.kind)).toEqual(["published", "taken_down", "published"]);
  });

  it("holds the hand-written articles to the same number check as the AI's", async () => {
    const { strike, fire } = await seeded();
    for (const story of [strike, fire]) {
      const tally = new Map(story.evaluation!.tallies.map((t) => [t.claimId, t]));
      const points = story.claims.filter((c) => tally.get(c.id)!.shared).map((claim) => ({ claim, ...tally.get(claim.id)! }));
      const facts = articleFacts({ story, people: story.evaluation!.people, points, check: story.check! });
      for (const l of locales) expect(newNumbers(facts, `${story.article!.headline[l]} ${story.article!.body[l]}`)).toEqual([]);
    }
  });
});

describe("On review and Fake news on the demo link", () => {
  it("lists two topics, and leaves out the ones with few people or someone hurt", async () => {
    const { memory } = await seeded();
    const topics = publicTopics(await memory.stories.listGathering(5, 100));
    expect(topics.map((t) => t.eventType)).toEqual(["protest", "economy"]);
    expect(topics.every((t) => t.example)).toBe(true);
  });

  it("lists the false claim in every language, with only numbers from the claim and the news", async () => {
    const { memory, library } = await seeded();
    expect(library).toMatchObject({ status: "held_for_review", publishedAt: null, check: { outside: { result: "contradicted" } } });
    expect((await memory.stories.listFalse(10)).map((s) => s.id)).toEqual([library.id]);
    for (const l of locales) {
      const shown = publicFalseReport(library, l)!;
      expect(shown).toMatchObject({ example: true, sources: [{ outlet: "Example News" }, { outlet: "Example Times" }, { outlet: "Example Radio" }] });
      expect(newNumbers(falseReportFacts(library, library.check!, falseClaims(library.check!)), `${shown.claim} ${shown.fact}`)).toEqual([]);
    }
  });
});

describe("what readers get", () => {
  it("carries the article and sources, and nothing about the writers", async () => {
    const { memory, strike, outage } = await seeded();
    const shown = publicStory(strike, "en")!;
    expect(isExample(strike.id) && shown.example).toBe(true);
    expect(shown).toMatchObject({ people: 16, outside: "confirmed", sources: [{ outlet: "Example News" }] });
    const text = JSON.stringify(shown);
    for (const m of await memory.stories.getMembers(strike.id)) {
      expect(text).not.toContain(m.contributorId);
      expect(text).not.toContain(m.accountId);
      expect(text).not.toContain(m.text);
    }
    // Not published: nothing to show, not even that it exists.
    expect(publicStory(outage, "en")).toBeNull();
  });
});
