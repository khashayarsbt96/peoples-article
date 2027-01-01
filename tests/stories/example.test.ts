import { describe, expect, it } from "vitest";
import { MemoryStore } from "@/lib/db";
import { locales } from "@/lib/i18n/config";
import { newNumbers } from "@/lib/factGuard";
import { addExamples, isExample } from "@/lib/stories/example";
import { articleFacts, falseReportFacts } from "@/lib/stories/prompts";
import { publicFalseReport, publicStory, publicTopics } from "@/lib/stories/public";
import { advanceStory } from "@/lib/stories/run";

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

    expect(fire).toMatchObject({ status: "held_for_review", reasons: ["needs_editor_before_publishing"], publishedAt: null });
    expect(outage).toMatchObject({ status: "gathering", publishedAt: null, evaluation: { people: 3, copies: 1 } });
    expect((await memory.stories.listPublished(10)).map((s) => s.id)).toEqual([strike.id]);

    // The normal job agrees with what was seeded.
    for (const story of [strike, fire, outage]) {
      await advanceStory(story.id, memory.stories, null, { maxChecksPerDay: 10 });
      expect(await memory.stories.getStory(story.id)).toMatchObject({ status: story.status, publishedAt: story.publishedAt });
    }
  });

  it("lets a demo visitor publish the held story, without an AI", async () => {
    const { memory, fire } = await seeded();
    await memory.stories.updateStory(fire.id, { editorDecision: "publish" });
    await advanceStory(fire.id, memory.stories, null, { maxChecksPerDay: 10 });
    expect(await memory.stories.getStory(fire.id)).toMatchObject({ status: "verified", publishedAt: expect.any(String) });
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
    expect(library).toMatchObject({ status: "not_published", publishedAt: null, check: { outside: { result: "contradicted" } } });
    expect((await memory.stories.listFalse(10)).map((s) => s.id)).toEqual([library.id]);
    for (const l of locales) {
      const shown = publicFalseReport(library, l)!;
      expect(shown).toMatchObject({ example: true, sources: [{ outlet: "Example News" }] });
      expect(newNumbers(falseReportFacts(library, library.check!), `${shown.claim} ${shown.fact}`)).toEqual([]);
    }
  });
});

describe("what readers get", () => {
  it("carries the article and sources, and nothing about the writers", async () => {
    const { memory, strike, fire } = await seeded();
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
    expect(publicStory(fire, "en")).toBeNull();
  });
});
