import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { z } from "zod";
import type { AiResult, EvidenceSearch, FactCheckAI, ResearchRequest, StructuredModel } from "@/lib/factcheck/ai";
import { checkAccount } from "@/lib/factcheck/pipeline";
import type { Extraction, Judgement, Research } from "@/lib/factcheck/types";

/*
 * The Hormuz story from the first hand-run test (19 December 2026), run
 * through the real pipeline with a pretend AI. The pretend AI stands in for
 * any provider: it implements the same two interfaces Claude does.
 */

const text = readFileSync(new URL("../fixtures/hormuz-fa.txt", import.meta.url), "utf8");

const extraction: Extraction = {
  language: "fa",
  event_summary: "An AFP investigation published on 19 December 2026 found that ships in the Strait of Hormuz were hit by drones and missiles, not mines.",
  event: { type: "attack", place: "Strait of Hormuz", country: "IR", date: "2026-12-19" },
  claims: [
    {
      text: "AFP published an investigation finding that commercial ships in Hormuz were hit by drone and missile attacks, not mines as Iran claims.",
      quote: "شواهد موجود نشان می‌دهد شناورهای تجاری در این آبراه هدف حملات پهپادی و موشکی قرار گرفته‌اند",
      role: "core",
      basis: "reported",
      attributed_to: "AFP",
      is_statement: false,
      reports_harm: false,
    },
    {
      text: "AFP reviewed reports of about 200 attacks on ships and none mentions a mine strike.",
      quote: "حدود ۲۰۰ حمله به شناورها",
      role: "detail",
      basis: "reported",
      attributed_to: "AFP",
      is_statement: false,
      reports_harm: false,
    },
    {
      text: "On Saturday 28 Azar the IRGC again claimed that four ships hit mines on an 'unauthorized' route.",
      // Written with Arabic ye and kaf, as models sometimes do; still traced.
      quote: "سپاه پاسداران شنبه ۲۸ آذر نیز بار ديگر مدعي شد چهار كشتي",
      role: "detail",
      basis: "reported",
      attributed_to: "AFP",
      is_statement: true,
      reports_harm: false,
    },
    {
      // Not in the text: must be dropped before anything is searched.
      text: "Twelve sailors were killed.",
      quote: "دوازده ملوان کشته شدند",
      role: "core",
      basis: "reported",
      attributed_to: null,
      is_statement: false,
      reports_harm: false,
    },
  ],
  safety: { deaths_or_injuries: false, names_private_individual: false },
};

const AFP_QUOTE_GULF = "none mentions a vessel striking a mine, AFP found";
const research: Research = {
  notes:
    "C1: AFP's analysis is carried by Gulf News, The New Arab and Euronews Persian, all the same AFP text. C2: only AFP has the figure of about 200 attacks. C3: on Saturday the IRGC said two tankers hit mines; the four-tanker claim was on Thursday (Euronews).",
  searches: 7,
  sources: [
    { url: "https://gulfnews.com/world/mena/irans-claims-of-naval-mines-in-hormuz-lack-evidence-1.500789519", title: "Iran's claims of naval mines in Hormuz lack evidence", publishedAt: "2026-12-19", quotes: [AFP_QUOTE_GULF] },
    { url: "https://www.newarab.com/news/ships-hormuz-hit-strikes-not-mines-sources-afp-analysis?utm_source=x", title: "Ships in Hormuz hit by strikes, not mines: AFP analysis", publishedAt: "2026-12-19", quotes: ["Ships are hit by drones and sometimes anti-ship missiles"] },
    { url: "https://parsi.euronews.com/2026/12/19/afp-analysis-iran-hormuz-ship-attacks-drones-missiles-not-naval-mines", title: "نتایج بررسی ۲۰۰ حمله", publishedAt: "2026-12-19", quotes: ["به گزارش خبرگزاری فرانسه"] },
    // The same page again (tracking parameter): merged, not counted twice.
    { url: "https://newarab.com/news/ships-hormuz-hit-strikes-not-mines-sources-afp-analysis", title: null, publishedAt: null, quotes: ["Two oil tankers hit mines on Saturday, the IRGC said"] },
    { url: "https://www.euronews.com/2026/12/18/at-least-six-tankers-hit-near-hormuz-as-irgc-announces-new-phase-of-control", title: "At least six tankers hit near Hormuz", publishedAt: "2026-12-18", quotes: ["the IRGC said four tankers had struck mines on Thursday evening"] },
    // Not an approved outlet: listed for editors, never counted.
    { url: "https://www.freemalaysiatoday.com/category/world/2026/12/19/ships-in-hormuz-hit-by-strikes-not-mines", title: "Ships in Hormuz hit by strikes, not mines", publishedAt: "2026-12-19", quotes: ["(AFP)"] },
  ],
};

// Source ids follow mergeSources order (quoted pages first), so S1 to S5 are
// Gulf News, The New Arab, Euronews Persian, Euronews, Free Malaysia Today.
const judgement: Judgement = {
  sources: [
    { id: "S1", origin: "Gulf News" }, // wrong on purpose: its quote says AFP, so it is still an AFP copy
    { id: "S2", origin: "AFP" },
    { id: "S3", origin: "Agence France-Presse" },
    { id: "S4", origin: "Euronews" },
    { id: "S5", origin: "AFP" },
  ],
  verdicts: [
    { claim_id: "C1", result: "confirmed", supporting_source_ids: ["S1", "S2", "S3", "S5", "S99"], contradicting_source_ids: [], explanation: "Carried by three outlets, all AFP's report.", correction: null },
    { claim_id: "C2", result: "confirmed", supporting_source_ids: ["S1"], contradicting_source_ids: [], explanation: "AFP's own figure.", correction: null },
    { claim_id: "C3", result: "partial", supporting_source_ids: ["S2", "S4"], contradicting_source_ids: [], explanation: "Saturday's claim was two tankers; four was Thursday.", correction: "On Saturday the IRGC said two tankers hit mines." },
  ],
};

class PretendModel implements StructuredModel {
  readonly name = "pretend:model";
  prompts: string[] = [];
  async generate<S extends z.ZodType>(request: { schema: S; system: string; prompt: string }): Promise<AiResult<z.infer<S>>> {
    this.prompts.push(request.prompt);
    const answer = this.prompts.length === 1 ? extraction : judgement;
    return { ok: true, value: request.schema.parse(answer) };
  }
}

class PretendSearch implements EvidenceSearch {
  readonly name = "pretend:search";
  requests: ResearchRequest[] = [];
  async research(request: ResearchRequest): Promise<AiResult<Research>> {
    this.requests.push(request);
    return { ok: true, value: research };
  }
}

async function run() {
  const model = new PretendModel();
  const search = new PretendSearch();
  const ai: FactCheckAI = { reader: model, model, search };
  const outcome = await checkAccount(
    { contributorId: "c1", text, approxPlace: null, eventDate: null, submittedAt: "2026-12-19" },
    ai,
    { now: new Date("2026-12-19T20:00:00Z") },
  );
  if (!outcome.ok) throw new Error(`check failed at ${outcome.stage}`);
  return { report: outcome.report, model, search };
}

describe("Hormuz story (hand-run test case)", () => {
  it("treats a pasted news report as outside evidence, not as a witness", async () => {
    const { report, search } = await run();
    expect(report.submissionKind).toBe("news_report");
    expect(report.citedOutlets).toEqual(["AFP"]);
    expect(report.citedUrls).toEqual(["https://www.iranintl.com/202612170748"]);
    // The researcher is told to find AFP's own report and to open the link.
    expect(search.requests[0].citedOutlets).toEqual(["AFP"]);
    expect(search.requests[0].citedUrls).toEqual(["https://www.iranintl.com/202612170748"]);
    // No first-hand witnesses, so the story keeps gathering.
    expect(report.provisionalStatus).toEqual({
      status: "gathering",
      effectiveWitnesses: 0,
      reasons: ["no_first_hand_witnesses", "consistency_not_measured"],
    });
  });

  it("counts reprints of one AFP story as one origin", async () => {
    const { report } = await run();
    const c1 = report.verdicts.find((v) => v.claimId === "C1")!;
    expect(c1.result).toBe("confirmed");
    expect(c1.supportingSourceIds).toEqual(["S1", "S2", "S3", "S5"]); // the invented S99 is dropped
    expect(c1.supportingOrigins).toEqual(["AFP"]);
    expect(report.outside?.coreOrigins).toEqual(["AFP"]);
    expect(report.sources.find((s) => s.id === "S1")!.origin).toBe("AFP");
    expect(report.sources.find((s) => s.id === "S5")!.tier).toBe("unlisted");
  });

  it("marks the four-ships detail as partial but confirms the story", async () => {
    const { report } = await run();
    const c3 = report.verdicts.find((v) => v.claimId === "C3")!;
    expect(c3.result).toBe("partial");
    expect(c3.supportingOrigins).toEqual(["AFP", "Euronews"]);
    expect(c3.correction).toBe("On Saturday the IRGC said two tankers hit mines.");
    expect(report.outside).toMatchObject({ result: "confirmed", needsCorrection: ["C3"] });
  });

  it("drops claims that cannot be traced to the text and merges duplicate pages", async () => {
    const { report, model } = await run();
    expect(report.claims.map((c) => c.id)).toEqual(["C1", "C2", "C3"]);
    expect(report.droppedClaims).toBe(1);
    expect(report.sources).toHaveLength(5);
    expect(model.prompts[1]).not.toContain("Twelve sailors");
    expect(report.provider).toBe("pretend:model + pretend:search");
    expect(report.searches).toBe(7);
  });
});

describe("failures", () => {
  it("reports the step that failed", async () => {
    const model = new PretendModel();
    const failing: EvidenceSearch = { name: "x", research: async () => ({ ok: false, reason: "refused" }) };
    const outcome = await checkAccount(
      { contributorId: "c1", text, approxPlace: null, eventDate: null, submittedAt: "2026-12-19" },
      { reader: model, model, search: failing },
    );
    expect(outcome).toEqual({ ok: false, stage: "research", reason: "refused" });
  });
});
