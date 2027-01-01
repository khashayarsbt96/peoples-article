import { describe, expect, it } from "vitest";
import { agencyMentionedIn, canonicalOrigin, checkSources, outletForUrl } from "@/lib/factcheck/origins";
import { allowedDomains } from "@/lib/factcheck/outlets";
import { kindOf, linksIn, traceClaims } from "@/lib/factcheck/pipeline";
import { effectiveWitnesses, statusFor, storyStatus, type StoryAccount } from "@/lib/factcheck/status";
import type { Claim, Judgement } from "@/lib/factcheck/types";
import { decideVerdicts, outsideCheck } from "@/lib/factcheck/verdicts";

const claim = (id: string, over: Partial<Claim> = {}): Claim => ({
  id,
  text: `claim ${id}`,
  quote: "",
  role: "core",
  basis: "witnessed",
  attributedTo: null,
  isStatement: false,
  ...over,
});

const judged = (verdicts: Partial<Judgement["verdicts"][number]>[]): Judgement => ({
  sources: [],
  verdicts: verdicts.map((v, i) => ({
    claim_id: `C${i + 1}`,
    result: "confirmed",
    supporting_source_ids: [],
    contradicting_source_ids: [],
    explanation: "",
    correction: null,
    ...v,
  })),
});

describe("origins", () => {
  it("maps subdomains to their outlet", () => {
    expect(outletForUrl("https://parsi.euronews.com/2026/12/19/x")?.name).toBe("Euronews");
    expect(outletForUrl("https://www.bbc.co.uk/persian/x")?.name).toBe("BBC");
    expect(outletForUrl("https://notbbc.com/x")).toBeNull();
  });

  it("recognises agencies in English, Persian and Hebrew", () => {
    expect(agencyMentionedIn("Ships were hit, AFP found")).toBe("AFP");
    expect(agencyMentionedIn("به گزارش رویترز، دو نفتکش")).toBe("Reuters");
    expect(agencyMentionedIn("לפי רויטרס")).toBe("Reuters");
    expect(agencyMentionedIn("The map shows a gap in coverage")).toBeNull(); // "ap" inside words never counts
    expect(agencyMentionedIn("خلیج فارس")).toBeNull();
  });

  it("canonicalises origin names", () => {
    expect(canonicalOrigin("Agence France-Presse")).toBe("AFP");
    expect(canonicalOrigin("خبرگزاری فرانسه")).toBe("AFP");
    expect(canonicalOrigin("The National")).toBe("The National");
  });

  it("gives an agency's own site its own name as origin", () => {
    const [s] = checkSources([{ url: "https://www.reuters.com/world/x", title: null, publishedAt: null, quotes: [] }]);
    expect(s).toMatchObject({ id: "S1", outlet: "Reuters", tier: "agency", origin: "Reuters" });
  });

  it("allows only listed domains, without duplicates", () => {
    const domains = allowedDomains();
    expect(new Set(domains).size).toBe(domains.length);
    expect(domains).toContain("iranintl.com");
    expect(domains.every((d) => !d.includes("/") && !d.startsWith("www."))).toBe(true);
  });
});

describe("claim verdicts", () => {
  const sources = checkSources([
    { url: "https://www.thenationalnews.com/a", title: null, publishedAt: null, quotes: [] }, // S1 regional
    { url: "https://www.timesofisrael.com/b", title: null, publishedAt: null, quotes: [] }, // S2 regional
    { url: "https://www.tasnimnews.com/c", title: null, publishedAt: null, quotes: [] }, // S3 state
    { url: "https://example.org/d", title: null, publishedAt: null, quotes: [] }, // S4 unlisted
  ]);

  it("does not confirm without an approved source", () => {
    const [v] = decideVerdicts([claim("C1")], sources, judged([{ supporting_source_ids: ["S4", "S9"] }]));
    expect(v.result).toBe("no_coverage");
    expect(v.adjustedBecause).toMatch(/not enough/);
    expect(v.supportingSourceIds).toEqual(["S4"]);
  });

  it("lets state media confirm what officials said, not that an event happened", () => {
    const event = decideVerdicts([claim("C1")], sources, judged([{ supporting_source_ids: ["S3"] }]));
    expect(event[0].result).toBe("no_coverage");
    const statement = decideVerdicts([claim("C1", { isStatement: true })], sources, judged([{ supporting_source_ids: ["S3"] }]));
    expect(statement[0].result).toBe("confirmed");
  });

  it("does not let state media contradict an event", () => {
    const [v] = decideVerdicts([claim("C1")], sources, judged([{ result: "contradicted", contradicting_source_ids: ["S3"] }]));
    expect(v.result).toBe("no_coverage");
  });

  it("turns disagreement between credible sources into partial, whichever way the AI leaned", () => {
    for (const result of ["confirmed", "contradicted"] as const) {
      const [v] = decideVerdicts(
        [claim("C1")],
        sources,
        judged([{ result, supporting_source_ids: ["S1"], contradicting_source_ids: ["S2"] }]),
      );
      expect(v.result).toBe("partial");
      expect(v.adjustedBecause).toBe("credible sources disagree");
    }
  });

  it("keeps a contradiction that no credible source disputes", () => {
    const [v] = decideVerdicts([claim("C1")], sources, judged([{ result: "contradicted", contradicting_source_ids: ["S2"] }]));
    expect(v.result).toBe("contradicted");
  });

  it("gives no coverage when the AI returns no verdict", () => {
    const [v] = decideVerdicts([claim("C1")], sources, { sources: [], verdicts: [] });
    expect(v.result).toBe("no_coverage");
  });
});

describe("outside check for the whole account", () => {
  const verdict = (id: string, result: "confirmed" | "partial" | "no_coverage" | "contradicted") => ({
    claimId: id,
    result,
    proposed: result,
    adjustedBecause: null,
    supportingSourceIds: [],
    contradictingSourceIds: [],
    supportingOrigins: result === "confirmed" ? ["AFP"] : [],
    contradictingOrigins: [],
    explanation: "",
    correction: null,
  });

  it("is contradicted when a core claim is", () => {
    const claims = [claim("C1"), claim("C2")];
    expect(outsideCheck(claims, [verdict("C1", "confirmed"), verdict("C2", "contradicted")]).result).toBe("contradicted");
  });

  it("stays confirmed when only a detail is off, and lists it for correction", () => {
    const claims = [claim("C1"), claim("C2", { role: "detail" })];
    const out = outsideCheck(claims, [verdict("C1", "confirmed"), verdict("C2", "contradicted")]);
    expect(out).toEqual({ result: "confirmed", coreOrigins: ["AFP"], needsCorrection: ["C2"] });
  });

  it("is partial with some support and no coverage with none", () => {
    const claims = [claim("C1"), claim("C2")];
    expect(outsideCheck(claims, [verdict("C1", "confirmed"), verdict("C2", "no_coverage")]).result).toBe("partial");
    expect(outsideCheck(claims, [verdict("C1", "no_coverage"), verdict("C2", "no_coverage")]).result).toBe("no_coverage");
  });
});

describe("submission kind and tracing", () => {
  it("counts an account as first-hand only if the writer witnessed something", () => {
    expect(kindOf([claim("C1", { basis: "reported" }), claim("C2")])).toBe("first_hand");
    expect(kindOf([claim("C1", { basis: "reported" }), claim("C2", { basis: "heard" })])).toBe("news_report");
    expect(kindOf([claim("C1", { basis: "heard" })])).toBe("hearsay");
  });

  it("finds links without trailing punctuation", () => {
    expect(linksIn("See (https://example.com/a), and https://example.com/b.")).toEqual([
      "https://example.com/a",
      "https://example.com/b",
    ]);
  });

  it("keeps core claims first when there are too many", () => {
    const proposed = Array.from({ length: 30 }, (_, i) => ({
      text: `t${i}`,
      quote: "word",
      role: i < 28 ? ("detail" as const) : ("core" as const),
      basis: "witnessed" as const,
      attributed_to: "ignored",
      is_statement: false,
      reports_harm: false,
    }));
    const { claims } = traceClaims(proposed, "a word here");
    expect(claims).toHaveLength(25);
    expect(claims.filter((c) => c.role === "core")).toHaveLength(2);
    expect(claims[0].attributedTo).toBeNull(); // only reported claims keep an attribution
  });
});

describe("story status", () => {
  const witness = (id: string, trust = 1): StoryAccount => ({ contributorId: id, kind: "first_hand", trust });

  it("counts people, not posts, and ignores news reports", () => {
    expect(
      effectiveWitnesses([witness("a", 0.2), witness("a", 1), witness("b", 0.2), { contributorId: "c", kind: "news_report", trust: 1 }]),
    ).toBe(1.2);
  });

  it("verifies with 3 witnesses, 70% consistency and outside confirmation", () => {
    const accounts = [witness("a"), witness("b"), witness("c")];
    expect(storyStatus({ accounts, consistency: 0.8, outside: "confirmed", harmUnconfirmed: false }).status).toBe("verified");
    expect(storyStatus({ accounts, consistency: 0.8, outside: "no_coverage", harmUnconfirmed: false }).status).toBe("gathering");
  });

  it("publishes as witness-corroborated with twice the witnesses and no outside confirmation", () => {
    const accounts = ["a", "b", "c", "d", "e", "f"].map((id) => witness(id));
    expect(storyStatus({ accounts, consistency: 0.75, outside: "no_coverage", harmUnconfirmed: false }).status).toBe("witness_corroborated");
  });

  it("holds for review on contradiction, low consistency, spikes, or sensitive content", () => {
    const accounts = [witness("a"), witness("b"), witness("c")];
    expect(storyStatus({ accounts, consistency: 0.9, outside: "contradicted", harmUnconfirmed: false }).reasons).toEqual(["outside_contradicted"]);
    expect(storyStatus({ accounts, consistency: 0.4, outside: "confirmed", harmUnconfirmed: false }).reasons).toEqual(["low_consistency"]);
    expect(storyStatus({ accounts, consistency: 0.9, outside: "confirmed", harmUnconfirmed: false, spike: true }).status).toBe("held_for_review");
    expect(storyStatus({ accounts, consistency: 0.9, outside: "confirmed", harmUnconfirmed: true })).toMatchObject({
      status: "held_for_review",
      reasons: ["harm_needs_news"],
    });
  });

  it("needs 30 people and the news when it leans on passkey writers", () => {
    const withPasskeys = (peopleWithPasskeys: number, outside: "confirmed" | "no_coverage") =>
      statusFor(6, { consistency: 1, outside, harmUnconfirmed: false, peopleWithPasskeys });
    expect(withPasskeys(30, "confirmed").status).toBe("verified");
    expect(withPasskeys(29, "confirmed")).toMatchObject({ status: "gathering", reasons: ["not_enough_witnesses"] });
    expect(withPasskeys(500, "no_coverage")).toMatchObject({ status: "gathering", reasons: ["passkeys_need_news"] });
  });

  it("raises the witness threshold for large events but never lowers it below 3", () => {
    const accounts = [witness("a"), witness("b"), witness("c")];
    expect(storyStatus({ accounts, consistency: 0.9, outside: "confirmed", harmUnconfirmed: false, witnessThreshold: 10 }).status).toBe("gathering");
    expect(storyStatus({ accounts: accounts.slice(0, 2), consistency: 0.9, outside: "confirmed", harmUnconfirmed: false, witnessThreshold: 1 }).status).toBe("gathering");
  });
});
