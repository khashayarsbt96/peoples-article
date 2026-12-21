import { afterEach, describe, expect, it, vi } from "vitest";
import { writerStatus } from "@/lib/factcheck/writerStatus";
import type { AccountStory } from "@/lib/db";
import type { CheckState, FactCheckReport, StoryStatus, SubmissionKind } from "@/lib/factcheck/types";

describe("what writers see", () => {
  it("shows only a plain status, never the verdicts or scores", () => {
    const seen = (checkStatus: CheckState | null, story: AccountStory | null = null, submissionKind: SubmissionKind = "first_hand") =>
      writerStatus({ checkStatus, submissionKind, story });
    const story = (status: AccountStory["status"], live = false): AccountStory => ({ id: "s", status, live });
    expect(seen(null)).toBe("received");
    expect(seen("pending")).toBe("received");
    expect(seen("failed")).toBe("received");
    expect(seen("not_configured")).toBe("received");
    expect(seen("done")).toBe("comparing");
    expect(seen("done", null, "hearsay")).toBe("background");
    expect(seen("done", story("gathering"))).toBe("comparing");
    // Passed the rules, but not public until its article is out.
    expect(seen("done", story("verified"))).toBe("comparing");
    expect(seen("done", story("verified", true))).toBe("published");
    expect(seen("done", story("held_for_review"))).toBe("held");
    expect(seen("done", story("not_published"))).toBe("not_published");
  });
});

describe("who is an editor", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.resetModules();
  });

  async function load(env: Record<string, string>) {
    for (const [k, v] of Object.entries(env)) vi.stubEnv(k, v);
    vi.resetModules();
    return (await import("@/lib/editors")).isEditor;
  }

  it("is only the ids listed in EDITOR_IDS", async () => {
    const isEditor = await load({ EDITOR_IDS: " 0F8FAD5B-D9CB-469F-A165-70867728950E , other-id", DEMO_MODE: "" });
    expect(isEditor("0f8fad5b-d9cb-469f-a165-70867728950e")).toBe(true);
    expect(isEditor("other-id")).toBe(true);
    expect(isEditor("someone-else")).toBe(false);
    expect(isEditor(null)).toBe(false);
  });

  it("is nobody when EDITOR_IDS is not set", async () => {
    const isEditor = await load({ EDITOR_IDS: "", DEMO_MODE: "" });
    expect(isEditor("0f8fad5b-d9cb-469f-a165-70867728950e")).toBe(false);
  });

  it("is everyone signed in on the demo link, which holds made-up data only", async () => {
    const isEditor = await load({ EDITOR_IDS: "", DEMO_MODE: "true" });
    expect(isEditor("anyone")).toBe(true);
    expect(isEditor(null)).toBe(false);
  });
});

function report(status: StoryStatus): FactCheckReport {
  return {
    version: 1,
    checkedAt: "2026-12-19T20:00:00Z",
    provider: "pretend",
    language: "fa",
    eventSummary: "x",
    submissionKind: "news_report",
    citedOutlets: [],
    citedUrls: [],
    safety: { deaths_or_injuries: false, names_private_individual: false },
    event: { type: "other", place: null, country: "IR", date: null },
    claims: [],
    droppedClaims: 0,
    sources: [],
    verdicts: [],
    outside: { result: "confirmed", coreOrigins: ["AFP"], needsCorrection: [] },
    provisionalStatus: { status, effectiveWitnesses: 0, reasons: [] },
    searches: 1,
  };
}

describe("account lists (in-memory store)", () => {
  it("lists a writer's own accounts newest first, with editors seeing everything", async () => {
    vi.resetModules();
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const { getStore } = await import("@/lib/db");
    const store = getStore();
    const base = {
      uiLocale: "fa" as const,
      country: "IR" as const,
      approxPlace: null,
      eventDate: null,
      rawText: "raw",
      approvedTitle: null,
      polishedByAi: false,
    };
    const first = await store.saveAccount({ ...base, contributorId: "me", approvedText: "a".repeat(300) });
    await new Promise((r) => setTimeout(r, 5));
    const second = await store.saveAccount({ ...base, contributorId: "me", approvedText: "short", approvedTitle: "Title" });
    const theirs = await store.saveAccount({ ...base, contributorId: "them", approvedText: "theirs" });
    await store.saveCheck(second, { status: "done", attempts: 1, provider: "pretend", report: report("held_for_review") });

    const mine = await store.listMyAccounts("me", 10);
    expect(mine.map((a) => a.id)).toEqual([second, first]);
    expect(mine[0]).toMatchObject({ title: "Title", preview: "short", checkStatus: "done", submissionKind: "news_report", story: null });
    expect(mine[1].preview.length).toBeLessThan(150);
    expect(mine[1]).toMatchObject({ title: null, checkStatus: null, story: null });

    const all = await store.listForEditor(10);
    expect(all.map((a) => a.id)).toContain(theirs);
    expect(all.find((a) => a.id === second)).toMatchObject({ submissionKind: "news_report", checkStatus: "done" });

    const one = await store.getForEditor(second);
    expect(one?.contributorId).toBe("me");
    expect(one?.check?.report?.outside?.coreOrigins).toEqual(["AFP"]);
    expect(await store.getForEditor("not-there")).toBeNull();
  });
});
