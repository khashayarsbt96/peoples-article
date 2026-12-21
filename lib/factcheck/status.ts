import type { StatusDecision, SubmissionKind, VerdictResult } from "./types";

/*
 * Story status, following the validation design (step 6). The numbers are the
 * design's starting points, to tune once real submissions arrive.
 */

export const STATUS_RULES = {
  /** Effective witnesses needed for Verified; never below 3, scaled up per event. */
  minWitnessThreshold: 3,
  /** Witness-corroborated needs this many times the threshold. */
  corroboratedMultiplier: 2,
  minConsistency: 0.7,
  holdBelowConsistency: 0.5,
  /** Trust of a brand-new contributor, and of an established one. */
  newContributorTrust: 0.2,
  maxTrust: 1,
};

export interface StoryAccount {
  contributorId: string;
  kind: SubmissionKind;
  /** 0.2 for a new contributor up to 1.0 for an established one, after any discount for linked accounts. */
  trust: number;
}

export interface StoryInput {
  accounts: StoryAccount[];
  /** Share of core claims that most witnesses support, 0 to 1. Null until at least two first-hand accounts are compared. */
  consistency: number | null;
  outside: VerdictResult;
  /** Deaths or injuries, a named private person, or anything that could reveal a contributor. */
  needsEditor: boolean;
  /** A sudden spike of new accounts. */
  spike?: boolean;
  /** How many witnesses this kind of event should draw; raised for large events. */
  witnessThreshold?: number;
}

/**
 * The effective witness count: first-hand accounts only, one per person (the
 * highest trust among their accounts), weighted by trust. A pasted news report
 * adds nothing here; it feeds the outside check instead.
 */
export function effectiveWitnesses(accounts: StoryAccount[]): number {
  const perPerson = new Map<string, number>();
  for (const a of accounts) {
    if (a.kind !== "first_hand") continue;
    const trust = Math.min(STATUS_RULES.maxTrust, Math.max(0, a.trust));
    perPerson.set(a.contributorId, Math.max(perPerson.get(a.contributorId) ?? 0, trust));
  }
  const total = [...perPerson.values()].reduce((sum, t) => sum + t, 0);
  return Math.round(total * 100) / 100;
}

export function storyStatus(input: StoryInput): StatusDecision {
  return statusFor(effectiveWitnesses(input.accounts), input);
}

/** The same rules for a story whose witnesses are already counted. */
export function statusFor(witnesses: number, input: Omit<StoryInput, "accounts">): StatusDecision {
  const threshold = Math.max(STATUS_RULES.minWitnessThreshold, input.witnessThreshold ?? 0);
  const consistent = input.consistency !== null && input.consistency >= STATUS_RULES.minConsistency;
  const decide = (status: StatusDecision["status"], reasons: string[]): StatusDecision => ({
    status,
    effectiveWitnesses: witnesses,
    reasons,
  });

  // Held for review: anything that needs a human before it can go further.
  const holds: string[] = [];
  if (input.outside === "contradicted") holds.push("outside_contradicted");
  if (input.consistency !== null && input.consistency < STATUS_RULES.holdBelowConsistency) holds.push("low_consistency");
  if (input.spike) holds.push("spike_of_new_accounts");
  if (holds.length) return decide("held_for_review", holds);

  const verified = witnesses >= threshold && consistent && input.outside === "confirmed";
  const corroborated =
    witnesses >= threshold * STATUS_RULES.corroboratedMultiplier &&
    consistent &&
    (input.outside === "partial" || input.outside === "no_coverage");

  if (verified || corroborated) {
    // Some stories always need an editor before going public, whatever the scores.
    if (input.needsEditor) return decide("held_for_review", ["needs_editor_before_publishing"]);
    return decide(verified ? "verified" : "witness_corroborated", []);
  }

  const reasons: string[] = [];
  if (witnesses === 0) reasons.push("no_first_hand_witnesses");
  else if (witnesses < threshold) reasons.push("not_enough_witnesses");
  if (input.consistency === null) reasons.push("consistency_not_measured");
  else if (!consistent) reasons.push("low_consistency");
  if (input.outside !== "confirmed" && witnesses >= threshold) reasons.push("needs_outside_confirmation_or_more_witnesses");
  return decide("gathering", reasons);
}
