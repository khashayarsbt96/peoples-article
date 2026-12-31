import { describe, expect, it } from "vitest";
import { applyMatch, candidates, toPlace } from "@/lib/stories/match";
import { canPublish, checkDue, decide } from "@/lib/stories/decide";
import { articleFacts, datesFor } from "@/lib/stories/prompts";
import { evaluateStory, sharedClaims, trustOf } from "@/lib/stories/score";
import type { AccountToPlace, Evaluation, Stances, StoryCheck, StoryClaim, StoryMember, StoryRecord } from "@/lib/stories/types";
import type { FactCheckReport, VerdictResult } from "@/lib/factcheck/types";

const claims: StoryClaim[] = [
  { id: "C1", role: "core", text: "Bus drivers stopped work in Haifa.", versions: [] },
  { id: "C2", role: "core", text: "The central station was closed.", versions: [] },
  { id: "C3", role: "detail", text: "About 200 drivers were there.", versions: [] },
];

const HOUR = 60 * 60_000;
const at = (ms: number) => new Date(Date.parse("2026-12-10T08:00:00Z") + ms).toISOString();

/** Person i, who signed up an hour after person i-1 and wrote in their own words. */
function member(i: number, stances: Stances, over: Partial<StoryMember> = {}): StoryMember {
  return {
    accountId: `a${i}`,
    contributorId: `p${i}`,
    contributorSince: at(i * HOUR),
    savedAt: at(i * HOUR + 60_000),
    kind: "first_hand",
    text: Array.from({ length: 20 }, (_, w) => `word${i}x${w}`).join(" "),
    safety: { deaths_or_injuries: false, names_private_individual: false },
    stances,
    ...over,
  };
}
const crowd = (n: number, stances: Stances = { C1: "supports", C2: "supports" }, from = 0) =>
  Array.from({ length: n }, (_, i) => member(from + i, stances));

describe("counting people", () => {
  it("counts people, not posts", () => {
    const twice = [...crowd(2), member(9, { C1: "supports" }, { contributorId: "p0" })];
    expect(evaluateStory(claims, twice).people).toBe(2);
  });

  it("needs 15 new people to equal 3 established witnesses", () => {
    expect(evaluateStory(claims, crowd(15)).effectiveWitnesses).toBe(3);
    expect(trustOf(0)).toBe(0.2);
    expect(trustOf(4)).toBe(1);
    expect(trustOf(50)).toBe(1);
    const trusted = new Map(["p0", "p1", "p2"].map((p) => [p, 1]));
    expect(evaluateStory(claims, crowd(3), trusted).effectiveWitnesses).toBe(3);
  });

  it("counts copied texts as one person, however many people send them", () => {
    const text = "Today at noon the drivers parked their buses across the main road and nobody could enter the central station at all";
    const copied = crowd(10).map((m, i) => ({ ...m, text: `${text} number${i}` }));
    const e = evaluateStory(claims, copied);
    expect(e.people).toBe(1);
    expect(e.copies).toBe(9);
  });

  it("ignores accounts that are not first-hand", () => {
    const heard = crowd(5).map((m) => ({ ...m, kind: "hearsay" as const }));
    expect(evaluateStory(claims, heard).people).toBe(0);
  });

  it("spots a burst of brand-new people", () => {
    const burst = Array.from({ length: 6 }, (_, i) =>
      member(i, { C1: "supports" }, { contributorSince: at(i * 1000), savedAt: at(i * 1000 + 60_000) }),
    );
    expect(evaluateStory(claims, burst).spike).toBe(true);
    // The same burst among many people who came over a day is not one.
    expect(evaluateStory(claims, [...burst, ...crowd(10, { C1: "supports" }, 20)]).spike).toBe(false);
    // Established contributors all writing at once is normal for a big event.
    const known = burst.map((m) => ({ ...m, contributorSince: at(-1000 * HOUR) }));
    expect(evaluateStory(claims, known).spike).toBe(false);
  });
});

describe("do the accounts agree", () => {
  it("is full agreement when nobody contradicts anybody", () => {
    const e = evaluateStory(claims, [...crowd(3), member(5, { C1: "supports", C3: "differs" })]);
    expect(e.consistency).toBe(1);
    expect(e.anchored).toBe(true);
  });

  it("cannot be measured with one person", () => {
    expect(evaluateStory(claims, crowd(1)).consistency).toBeNull();
  });

  it("drops sharply when people contradict a main claim", () => {
    const split = [...crowd(5, { C1: "supports" }), ...crowd(5, { C1: "contradicts" }, 10)];
    expect(evaluateStory(claims, split).consistency).toBe(0);
    const some = [...crowd(12, { C1: "supports" }), ...crowd(3, { C1: "contradicts" }, 20)];
    const e = evaluateStory(claims, some);
    expect(e.consistency).toBe(0.6);
    expect(e.tallies[0]).toMatchObject({ people: 12, against: 3, shared: true, disputed: true });
  });

  it("is not sunk by one false account that everyone else contradicts", () => {
    const liar = member(50, { C2: "supports" });
    const others = crowd(14, { C1: "supports", C2: "contradicts" });
    const e = evaluateStory(claims, [liar, ...others]);
    expect(e.consistency).toBeGreaterThan(0.9);
    expect(sharedClaims(claims, e, 12).map((c) => c.id)).toEqual(["C1"]); // the false claim is left out
  });

  it("does not count contradictions about details", () => {
    const e = evaluateStory(claims, [...crowd(4), member(8, { C1: "supports", C3: "contradicts" }), member(9, { C1: "supports", C3: "supports" })]);
    expect(e.consistency).toBe(1);
  });

  it("keeps out what only one or a few of many people say", () => {
    const e = evaluateStory(claims, [...crowd(14, { C1: "supports" }), member(20, { C1: "supports", C2: "supports" }), member(21, { C1: "supports", C2: "supports" })]);
    // 2 of 16 is under a fifth.
    expect(sharedClaims(claims, e, 12).map((c) => c.id)).toEqual(["C1"]);
  });
});

function story(over: Partial<StoryRecord> = {}): StoryRecord {
  return {
    id: "s1",
    createdAt: at(0),
    updatedAt: at(0),
    country: "IL",
    eventType: "strike",
    place: "Haifa",
    eventDate: "2026-12-10",
    summary: "Bus drivers stopped work in Haifa.",
    claims,
    status: "gathering",
    reasons: [],
    evaluation: null,
    check: null,
    checkState: "none",
    checksRun: 0,
    checkStartedAt: null,
    article: null,
    editorDecision: null,
    publishedAt: null,
    log: [],
    ...over,
  };
}
const checked = (result: VerdictResult): StoryCheck => ({
  checkedAt: at(0),
  provider: "pretend",
  claims: [],
  sources: [],
  verdicts: [],
  outside: { result, coreOrigins: [], needsCorrection: [] },
  searches: 1,
});
const article = (outside: VerdictResult, problems: string[] = []) => {
  const text = { en: "x", fa: "x", he: "x" };
  return { headline: text, summary: text, body: text, writtenAt: at(0), outside, problems };
};
const agreeing = (n: number, over: Partial<Evaluation> = {}) => ({ ...evaluateStory(claims, crowd(n)), ...over });

describe("what happens to a story", () => {
  it("does not spend a news check before enough people agree", () => {
    expect(checkDue(story(), agreeing(14), 0)).toBe(false);
    expect(checkDue(story(), agreeing(15), 0)).toBe(true);
    expect(checkDue(story(), agreeing(15, { consistency: 0.6 }), 0)).toBe(false);
    expect(checkDue(story(), agreeing(15, { anchored: false }), 0)).toBe(false);
    expect(checkDue(story(), agreeing(15, { spike: true }), 0)).toBe(false);
  });

  it("never publishes before the news check, even with many people", () => {
    expect(decide(story(), agreeing(40))).toMatchObject({ status: "gathering", reasons: ["news_check_waiting"], publish: false });
  });

  it("publishes 15 new people with the news confirming", () => {
    const s = story({ check: checked("confirmed"), checkState: "done" });
    expect(decide(s, agreeing(15))).toMatchObject({ status: "verified", publish: true, wantsArticle: true });
  });

  it("needs 30 when the news has nothing, and says so in the status", () => {
    const s = story({ check: checked("no_coverage"), checkState: "done" });
    expect(decide(s, agreeing(29))).toMatchObject({ status: "gathering", publish: false });
    expect(decide(s, agreeing(30))).toMatchObject({ status: "witness_corroborated", publish: true });
  });

  it("holds deaths, injuries and named people for an editor, with the article ready", () => {
    const s = story({ check: checked("confirmed"), checkState: "done" });
    expect(decide(s, agreeing(15, { needsEditor: true }))).toEqual({
      status: "held_for_review",
      reasons: ["needs_editor_before_publishing"],
      publish: false,
      wantsArticle: true,
    });
  });

  it("holds a story the news contradicts", () => {
    const s = story({ check: checked("contradicted"), checkState: "done" });
    expect(decide(s, agreeing(40))).toMatchObject({ status: "held_for_review", reasons: ["outside_contradicted"], publish: false, wantsArticle: false });
  });

  it("does not publish people who agree on nothing in common", () => {
    const s = story({ check: checked("confirmed"), checkState: "done" });
    expect(decide(s, agreeing(15, { anchored: false }))).toMatchObject({ status: "gathering", reasons: ["accounts_share_too_little"] });
  });

  it("keeps a live story up when new accounts contradict it, and tells the editor", () => {
    const live = story({ check: checked("confirmed"), checkState: "done", publishedAt: at(0), article: article("confirmed"), status: "verified" });
    expect(decide(live, agreeing(40, { consistency: 0.1 }))).toEqual({
      status: "verified",
      reasons: ["low_consistency"],
      publish: true,
      wantsArticle: false,
    });
  });

  it("rewrites a live story when the news confirms it", () => {
    const live = story({ check: checked("confirmed"), checkState: "done", publishedAt: at(0), article: article("no_coverage"), status: "witness_corroborated" });
    expect(decide(live, agreeing(30))).toMatchObject({ status: "verified", publish: true, wantsArticle: true });
  });

  it("follows the editor", () => {
    const held = story({ check: checked("contradicted"), checkState: "done", editorDecision: "publish" });
    expect(decide(held, agreeing(5))).toMatchObject({ status: "witness_corroborated", publish: true, wantsArticle: true });
    expect(decide({ ...held, editorDecision: "reject" }, agreeing(40))).toMatchObject({ status: "not_published", publish: false });
    // Even an editor's story is checked against the news first.
    expect(decide(story({ editorDecision: "publish" }), agreeing(5))).toMatchObject({ publish: false, reasons: ["news_check_waiting"] });
    expect(checkDue(story({ editorDecision: "publish" }), agreeing(5), 0)).toBe(true);
    expect(canPublish(story({ evaluation: agreeing(2) }))).toBe(false);
    expect(canPublish(story({ evaluation: agreeing(3) }))).toBe(true);
  });

  it("looks again a day later, but only a few times", () => {
    const start = Date.parse(at(0));
    const s = story({ check: checked("no_coverage"), checkState: "done", checksRun: 1, checkStartedAt: at(0) });
    expect(checkDue(s, agreeing(15), start + 23 * HOUR)).toBe(false);
    expect(checkDue(s, agreeing(15), start + 25 * HOUR)).toBe(true);
    expect(checkDue({ ...s, checksRun: 4 }, agreeing(15), start + 25 * HOUR)).toBe(false);
    expect(checkDue({ ...s, check: checked("confirmed") }, agreeing(15), start + 25 * HOUR)).toBe(false);
    // A server that died during a check does not block the story for good.
    const running = { ...s, checkState: "running" as const };
    expect(checkDue(running, agreeing(15), start + HOUR / 10)).toBe(false);
    expect(checkDue(running, agreeing(15), start + HOUR)).toBe(true);
  });
});

const account = (over: Partial<AccountToPlace> = {}): AccountToPlace => ({
  accountId: "new",
  event: { type: "strike", place: "Haifa, Hadar", country: "IL", date: "2026-12-10" },
  eventDate: "2026-12-10",
  summary: "Bus strike in Haifa.",
  claims: [
    { id: "C1", text: "Drivers in Haifa went on strike.", quote: "", role: "core", basis: "witnessed", attributedTo: null, isStatement: false },
    { id: "C2", text: "About 500 drivers were there.", quote: "", role: "detail", basis: "witnessed", attributedTo: null, isStatement: false },
  ],
  attempts: 0,
  ...over,
});

describe("finding the story", () => {
  it("only compares with stories from about the same day and country", () => {
    const list = [
      story({ id: "week-ago", eventDate: "2026-12-03" }),
      story({ id: "iran", country: "IR" }),
      story({ id: "other-town", place: "Eilat" }),
      story({ id: "same-town" }),
      story({ id: "unclear", country: "other", place: null, eventDate: "2026-12-12" }),
    ];
    expect(candidates(account(), list).map((s) => s.id)).toEqual(["same-town", "other-town", "unclear"]);
  });

  it("links claims, adds new ones, and keeps differing versions", () => {
    const placed = applyMatch(account(), story(), [
      { account_claim: "A1", story_claim: "C1", stance: "supports" },
      { account_claim: "A2", story_claim: "C3", stance: "differs" },
    ]);
    expect(placed.storyId).toBe("s1");
    expect(placed.stances).toEqual({ C1: "supports", C3: "differs" });
    expect(placed.claims.find((c) => c.id === "C3")?.versions).toEqual(["About 500 drivers were there."]);
    expect(claims[2].versions).toEqual([]); // the original is untouched
  });

  it("treats an invented claim id as a new claim", () => {
    const placed = applyMatch(account(), story(), [{ account_claim: "A1", story_claim: "C99", stance: "contradicts" }]);
    expect(placed.stances).toEqual({ C4: "supports", C5: "supports" });
  });

  it("uses only what the writer saw, and a believable day", () => {
    const report = {
      claims: [
        { ...account().claims[0] },
        { ...account().claims[1], id: "C2", basis: "heard" },
      ],
      event: { type: "strike", place: "Haifa", country: "IL", date: "2031-01-01" },
      eventSummary: "x",
    } as unknown as FactCheckReport;
    const input = { accountId: "a", report, writerDate: null, savedOn: "2026-12-11", attempts: 0 };
    expect(toPlace(input)).toMatchObject({ eventDate: "2026-12-11", claims: [{ id: "C1" }] });
    expect(toPlace({ ...input, writerDate: "2026-12-09" })?.eventDate).toBe("2026-12-09");
  });
});

describe("what the article may use", () => {
  it("gives each language its own date, and lists disagreement and corrections", () => {
    expect(datesFor("2026-12-21")).toEqual({
      en: "21 December 2026",
      fa: "۳۰ آذر ۱۴۰۵ (۲۱ دسامبر ۲۰۲۶)",
      he: "21 בדצמבר 2026",
    });
    const facts = articleFacts({
      story: story(),
      people: 16,
      points: [{ claim: { ...claims[2], versions: ["About 500 drivers were there."] }, people: 9, against: 3, disputed: true }],
      check: checked("no_coverage"),
    });
    expect(facts).toContain("People who reported it first-hand: 16");
    expect(facts).toContain("disputed: 3 people say otherwise");
    expect(facts).toContain("Others put it as: About 500 drivers were there.");
    expect(facts).toContain("No outside source has reported it yet.");
  });
});
