import { toWesternDigits } from "../digits";
import { STATUS_RULES, effectiveWitnesses } from "../factcheck/status";
import type { ClaimTally, Evaluation, Stance, StoryClaim, StoryMember } from "./types";

/*
 * Scoring a story from its accounts (validation design, steps 3 and 4). No AI
 * here: the AI only says which claims match, and this code counts.
 */

export const STORY_RULES = {
  /** Texts this alike (share of three-word runs) were copied from each other. */
  copySimilarity: 0.5,
  /** Very short texts share common phrases by chance, so they need a closer match. */
  shortTextRuns: 12,
  shortCopySimilarity: 0.8,
  /** A claim is shared when at least this many people, and this share of them, back it. */
  sharedMinPeople: 2,
  sharedMinShare: 0.2,
  /** A claim is disputed when the smaller side is at least this share. */
  disputedShare: 0.2,
  /** Trust gained for each earlier account in a story the news confirmed. */
  trustPerVerifiedStory: 0.2,
  /** Spike: this many people, and over half of them, signed up and wrote within minutes. */
  spikeMinPeople: 5,
  spikeWindowMs: 15 * 60_000,
};

/** 0.2 for a new contributor, up to 1.0 after four stories the news confirmed. */
export function trustOf(verifiedStories: number): number {
  const trust = STATUS_RULES.newContributorTrust + verifiedStories * STORY_RULES.trustPerVerifiedStory;
  return Math.min(STATUS_RULES.maxTrust, Math.round(trust * 100) / 100);
}

function shingles(text: string): Set<string> {
  const words = toWesternDigits(text.normalize("NFC"))
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim()
    .split(" ");
  const runs = new Set<string>();
  for (let i = 0; i + 3 <= words.length; i++) runs.add(words.slice(i, i + 3).join(" "));
  return runs;
}

/** Whether most of the shorter text's three-word runs also appear in the other. */
function copied(a: Set<string>, b: Set<string>): boolean {
  const [small, large] = a.size <= b.size ? [a, b] : [b, a];
  if (small.size === 0) return false;
  let same = 0;
  for (const s of small) if (large.has(s)) same += 1;
  const needed = small.size < STORY_RULES.shortTextRuns ? STORY_RULES.shortCopySimilarity : STORY_RULES.copySimilarity;
  return same / small.size >= needed;
}

interface Person {
  members: StoryMember[];
  trust: number;
}

/** One entry per person. Accounts copied from each other count as one person. */
function peopleIn(members: StoryMember[], trustByContributor: Map<string, number>): { people: Person[]; copies: number } {
  const parent = members.map((_, i) => i);
  const root = (i: number): number => (parent[i] === i ? i : (parent[i] = root(parent[i])));
  const texts = members.map((m) => shingles(m.text));
  let copies = 0;

  for (let i = 0; i < members.length; i++) {
    let isCopy = false;
    for (let j = 0; j < i; j++) {
      const samePerson = members[i].contributorId === members[j].contributorId;
      if (!samePerson && !copied(texts[i], texts[j])) continue;
      if (!samePerson) isCopy = true;
      parent[root(i)] = root(j);
    }
    if (isCopy) copies += 1;
  }

  const groups = new Map<number, Person>();
  members.forEach((m, i) => {
    const person = groups.get(root(i)) ?? { members: [], trust: 0 };
    person.members.push(m);
    person.trust = Math.max(person.trust, trustByContributor.get(m.contributorId) ?? STATUS_RULES.newContributorTrust);
    groups.set(root(i), person);
  });
  return { people: [...groups.values()], copies };
}

/** What a person says about a claim: their most recent account that mentions it. */
function stanceOf(person: Person, claimId: string): Stance | undefined {
  return [...person.members]
    .sort((a, b) => b.savedAt.localeCompare(a.savedAt))
    .find((m) => m.stances[claimId])?.stances[claimId];
}

/** Over half of the people signed up and wrote within the same few minutes. */
function isSpike(people: Person[]): boolean {
  const { spikeMinPeople, spikeWindowMs } = STORY_RULES;
  const arrivals = people
    .map(({ members }) => {
      const saved = Math.min(...members.map((m) => Date.parse(m.savedAt)));
      const joined = Math.min(...members.map((m) => Date.parse(m.contributorSince)));
      return { saved, isNew: saved - joined <= spikeWindowMs };
    })
    .filter((a) => a.isNew)
    .map((a) => a.saved)
    .sort((a, b) => a - b);
  let most = 0;
  for (let start = 0, end = 0; end < arrivals.length; end++) {
    while (arrivals[end] - arrivals[start] > spikeWindowMs) start += 1;
    most = Math.max(most, end - start + 1);
  }
  return most >= spikeMinPeople && most > people.length / 2;
}

/**
 * Score a story on the writers that count. Passkeys are free to make, so one
 * person can have many: they never add to, or hold back, a story that enough
 * people with a confirmed phone number carry by themselves. Only when there
 * are too few of those is everyone counted, under stricter rules (status.ts).
 *
 * `trust` maps contributor ids to 0.2–1.0; anyone missing counts as new.
 */
export function evaluateStory(
  claims: StoryClaim[],
  allMembers: StoryMember[],
  trust: Map<string, number> = new Map(),
): Evaluation {
  const members = allMembers.filter((m) => m.kind === "first_hand");
  const confirmed = members.filter((m) => m.phoneConfirmed);
  const alone = score(claims, confirmed, trust);
  const withPasskeys =
    confirmed.length < members.length && alone.effectiveWitnesses < STATUS_RULES.minWitnessThreshold;
  return { ...(withPasskeys ? score(claims, members, trust) : alone), withPasskeys, confirmedPeople: alone.people };
}

/**
 * Consistency looks at the main claims that at least two people speak to:
 * 1.0 when nobody contradicts anybody, 0 when they split down the middle.
 * It compares the larger side with the smaller one, so a single false account
 * that everyone else contradicts cannot sink a true story.
 */
function score(
  claims: StoryClaim[],
  members: StoryMember[],
  trust: Map<string, number>,
): Omit<Evaluation, "withPasskeys" | "confirmedPeople"> {
  const { people, copies } = peopleIn(members, trust);
  const totalWeight = people.reduce((sum, p) => sum + p.trust, 0);

  let agreement = 0;
  let spoken = 0;
  let anchored = false;
  const tallies = claims.map((claim): ClaimTally => {
    let forPeople = 0;
    let against = 0;
    let forWeight = 0;
    let againstWeight = 0;
    for (const person of people) {
      const stance = stanceOf(person, claim.id);
      if (!stance) continue;
      if (stance === "contradicts") {
        against += 1;
        againstWeight += person.trust;
      } else {
        forPeople += 1;
        forWeight += person.trust;
      }
    }
    const weight = forWeight + againstWeight;
    if (claim.role === "core" && forPeople + against >= 2) {
      agreement += Math.abs(forWeight - againstWeight);
      spoken += weight;
      if (forWeight > againstWeight && forWeight > totalWeight / 2) anchored = true;
    }
    const disputed =
      forPeople > 0 && against > 0 && Math.min(forWeight, againstWeight) / weight >= STORY_RULES.disputedShare;
    const enough = Math.max(STORY_RULES.sharedMinPeople, Math.ceil(people.length * STORY_RULES.sharedMinShare));
    return {
      claimId: claim.id,
      people: forPeople,
      against,
      shared: forPeople >= enough && (disputed || forWeight > againstWeight),
      disputed,
    };
  });

  return {
    people: people.length,
    copies,
    effectiveWitnesses: effectiveWitnesses(
      people.map((p, i) => ({ contributorId: String(i), kind: "first_hand", trust: p.trust })),
    ),
    consistency: spoken > 0 ? Math.round((agreement / spoken) * 100) / 100 : null,
    anchored,
    spike: isSpike(people),
    harm: members.some((m) => m.safety.deaths_or_injuries) || claims.some((c, i) => c.harm && tallies[i].shared),
    namesPrivatePerson: members.some((m) => m.safety.names_private_individual),
    tallies,
  };
}

/** The claims to check and to write about: shared ones, main claims first, then deaths and injuries, best supported first. */
export function sharedClaims(claims: StoryClaim[], evaluation: Evaluation, limit: number): StoryClaim[] {
  const tally = new Map(evaluation.tallies.map((t) => [t.claimId, t]));
  return claims
    .filter((c) => tally.get(c.id)?.shared)
    .sort(
      (a, b) =>
        Number(b.role === "core") - Number(a.role === "core") ||
        Number(b.harm ?? false) - Number(a.harm ?? false) ||
        tally.get(b.id)!.people - tally.get(a.id)!.people,
    )
    .slice(0, limit);
}
