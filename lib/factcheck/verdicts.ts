import { independentOrigins } from "./origins";
import type { CheckedSource, Claim, ClaimVerdict, Judgement, OutsideCheck, VerdictResult } from "./types";

/*
 * Deterministic rules on top of the AI's proposed verdicts. The AI reads the
 * sources; this code makes sure a verdict only stands on sources that really
 * exist, are on the approved list, and are counted by origin, not by copy.
 */

export interface VerdictRules {
  /** Independent origins needed to confirm a claim. The design says one credible source. */
  minOriginsToConfirm: number;
  /** Independent origins needed to call a claim contradicted. */
  minOriginsToContradict: number;
}

export const DEFAULT_RULES: VerdictRules = { minOriginsToConfirm: 1, minOriginsToContradict: 1 };

/**
 * Whether a source may count as evidence for a claim. Unlisted outlets never
 * count. State media and government bodies count only for statement claims
 * (what an official said), never for whether an event they are party to
 * happened.
 */
export function countsFor(claim: Claim, source: CheckedSource): boolean {
  if (source.tier === "unlisted") return false;
  if (source.tier === "state") return claim.isStatement;
  return true;
}

export function decideVerdicts(
  claims: Claim[],
  sources: CheckedSource[],
  judgement: Judgement,
  rules: VerdictRules = DEFAULT_RULES,
): ClaimVerdict[] {
  const byId = new Map(sources.map((s) => [s.id, s]));
  const proposals = new Map(judgement.verdicts.map((v) => [v.claim_id, v]));

  return claims.map((claim) => {
    const proposal = proposals.get(claim.id);
    if (!proposal) {
      return {
        claimId: claim.id,
        result: "no_coverage",
        proposed: "no_coverage",
        adjustedBecause: "no verdict returned for this claim",
        supportingSourceIds: [],
        contradictingSourceIds: [],
        supportingOrigins: [],
        contradictingOrigins: [],
        explanation: "",
        correction: null,
      };
    }

    // Keep only ids that exist; an invented id is dropped, never trusted.
    const pick = (ids: string[]) =>
      [...new Set(ids)].map((id) => byId.get(id)).filter((s): s is CheckedSource => s !== undefined);
    const supporting = pick(proposal.supporting_source_ids);
    const contradicting = pick(proposal.contradicting_source_ids);

    const supportingOrigins = independentOrigins(supporting.filter((s) => countsFor(claim, s)));
    const contradictingOrigins = independentOrigins(contradicting.filter((s) => countsFor(claim, s)));

    const { result, reason } = applyRules(proposal.result, supportingOrigins.length, contradictingOrigins.length, rules);

    return {
      claimId: claim.id,
      result,
      proposed: proposal.result,
      adjustedBecause: reason,
      supportingSourceIds: supporting.map((s) => s.id),
      contradictingSourceIds: contradicting.map((s) => s.id),
      supportingOrigins,
      contradictingOrigins,
      explanation: proposal.explanation,
      correction: result === "partial" || result === "contradicted" ? proposal.correction : null,
    };
  });
}

/**
 * Whether the news backs what people say about someone being killed or hurt:
 * all main claims are confirmed, and so is every claim about the harm itself.
 * News that confirms a protest does not confirm that someone died there.
 */
export function harmConfirmed(claims: Pick<Claim, "id" | "harm">[], check: { outside: OutsideCheck; verdicts: ClaimVerdict[] }): boolean {
  if (check.outside.result !== "confirmed") return false;
  const results = new Map(check.verdicts.map((v) => [v.claimId, v.result]));
  return claims.every((c) => !c.harm || results.get(c.id) === "confirmed");
}

function applyRules(
  proposed: VerdictResult,
  supportCount: number,
  contraCount: number,
  rules: VerdictRules,
): { result: VerdictResult; reason: string | null } {
  switch (proposed) {
    case "confirmed":
      if (supportCount < rules.minOriginsToConfirm) {
        return { result: "no_coverage", reason: "not enough approved, independent sources to confirm" };
      }
      if (contraCount > 0) return { result: "partial", reason: "credible sources disagree" };
      return { result: "confirmed", reason: null };
    case "contradicted":
      if (contraCount >= rules.minOriginsToContradict) {
        // Same rule as for a confirmed proposal: credible sources on both sides make it disputed.
        if (supportCount > 0) return { result: "partial", reason: "credible sources disagree" };
        return { result: "contradicted", reason: null };
      }
      if (supportCount > 0) return { result: "partial", reason: "no approved source contradicts it" };
      return { result: "no_coverage", reason: "no approved source contradicts it" };
    case "partial":
      if (supportCount + contraCount > 0) return { result: "partial", reason: null };
      return { result: "no_coverage", reason: "no approved source cited" };
    case "no_coverage":
      return { result: "no_coverage", reason: null };
  }
}

/**
 * One result for the whole account (design step 5). A contradicted core claim
 * makes it Contradicted; all core claims confirmed makes it Confirmed, even if
 * a detail is off (the detail is then listed for correction); any support
 * makes it Partial; otherwise No coverage.
 */
export function outsideCheck(claims: Claim[], verdicts: ClaimVerdict[]): OutsideCheck {
  const byClaim = new Map(verdicts.map((v) => [v.claimId, v]));
  const core = claims.filter((c) => c.role === "core").map((c) => byClaim.get(c.id)!);
  const all = claims.map((c) => byClaim.get(c.id)!);

  const needsCorrection = all.filter((v) => v.result === "partial" || v.result === "contradicted").map((v) => v.claimId);
  const coreOrigins = [...new Set(core.flatMap((v) => v.supportingOrigins))];

  let result: VerdictResult;
  if (core.some((v) => v.result === "contradicted")) result = "contradicted";
  else if (core.length > 0 && core.every((v) => v.result === "confirmed")) result = "confirmed";
  else if (all.some((v) => v.result === "confirmed" || v.result === "partial")) result = "partial";
  else result = "no_coverage";

  return { result, coreOrigins, needsCorrection };
}
