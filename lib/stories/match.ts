import type { AiResult, StructuredModel } from "../factcheck/ai";
import type { FactCheckReport } from "../factcheck/types";
import { COMPARE_SYSTEM, comparePrompt } from "./prompts";
import { MatchSchema, type AccountToPlace, type Match, type Stances, type StoryClaim, type StoryRecord } from "./types";

/*
 * Finding the story an account belongs to (validation design, step 2). Code
 * narrows the stories down by day and country, so the AI compares an account
 * with a handful of stories, and with none (at no cost) when it is the first.
 */

export const MATCH_RULES = {
  /** Two accounts of one event are at most this many days apart. */
  windowDays: 2,
  /** Stories the AI compares one account with. */
  maxCandidates: 12,
  maxStoryClaims: 60,
  /** Passkey writers can fill only this much of a story's claim list, so they can't crowd others out. */
  maxClaimsFromPasskeys: 30,
  maxVersions: 12,
};

const DAY = 24 * 60 * 60_000;
const daysApart = (a: string, b: string) => Math.abs(Date.parse(a) - Date.parse(b)) / DAY;

/** A real calendar day, no later than the day after the account was saved. */
function plausibleDay(day: string | null, savedOn: string): string | null {
  if (!day || !/^\d{4}-\d{2}-\d{2}$/.test(day) || Number.isNaN(Date.parse(day))) return null;
  return Date.parse(day) - Date.parse(savedOn) <= DAY ? day : null;
}

/** What a saved, read account brings to the comparison. Null if it has nothing first-hand to compare. */
export function toPlace(input: {
  accountId: string;
  phoneConfirmed: boolean;
  report: FactCheckReport;
  writerDate: string | null;
  savedOn: string;
  attempts: number;
}): AccountToPlace | null {
  const { report, savedOn } = input;
  const claims = report.claims.filter((c) => c.basis === "witnessed");
  if (claims.length === 0) return null;
  return {
    accountId: input.accountId,
    phoneConfirmed: input.phoneConfirmed,
    event: report.event,
    eventDate: plausibleDay(input.writerDate, savedOn) ?? plausibleDay(report.event.date, savedOn) ?? savedOn,
    summary: report.eventSummary,
    claims,
    attempts: input.attempts,
  };
}

/** The stories worth comparing an account with, most likely first. */
export function candidates(account: AccountToPlace, stories: StoryRecord[]): StoryRecord[] {
  const country = account.event.country;
  const samePlace = (s: StoryRecord) =>
    s.place !== null && account.event.place !== null && townOf(s.place) === townOf(account.event.place);
  const rank = (s: StoryRecord) => Number(samePlace(s)) * 4 + Number(s.eventType === account.event.type) * 2 + Number(s.country === country);
  return stories
    .filter((s) => daysApart(s.eventDate, account.eventDate) <= MATCH_RULES.windowDays)
    // "other" is how an unclear country is read, so it never rules a story out.
    .filter((s) => s.country === country || s.country === "other" || country === "other")
    .sort((a, b) => rank(b) - rank(a) || (b.evaluation?.people ?? 0) - (a.evaluation?.people ?? 0))
    .slice(0, MATCH_RULES.maxCandidates);
}

const townOf = (place: string) => place.split(",")[0].trim().toLowerCase();

export interface Placement {
  /** The story it joins, or null to start a new one. */
  storyId: string | null;
  claims: StoryClaim[];
  stances: Stances;
  /** Only passkey writers described the story until now, so it takes this account's place, day and summary. */
  takesOver: boolean;
}

/** Compare an account with the candidate stories and work out where it goes. */
export async function placeAccount(
  account: AccountToPlace,
  stories: StoryRecord[],
  reader: StructuredModel,
): Promise<AiResult<Placement>> {
  if (stories.length === 0) return { ok: true, value: applyMatch(account, null, []) };
  const compared = await reader.generate({
    schema: MatchSchema,
    system: COMPARE_SYSTEM,
    prompt: comparePrompt(account, stories),
    effort: "medium",
  });
  if (!compared.ok) return compared;
  // An invented story id is treated as no match.
  const story = stories.find((_, i) => compared.value.story_id === `T${i + 1}`) ?? null;
  return { ok: true, value: applyMatch(account, story, compared.value.links) };
}

const RANK = { differs: 0, supports: 1, contradicts: 2 } as const;

/**
 * Turn the AI's links into the story's new claim list and the account's
 * stances. Links to claims that do not exist are treated as new claims.
 *
 * The article uses the wording kept here. So a claim that a passkey writer
 * worded first takes the words of the first writer with a confirmed number who
 * backs it, and passkey writers' versions are kept apart.
 */
export function applyMatch(account: AccountToPlace, story: StoryRecord | null, links: Match["links"]): Placement {
  const claims = (story?.claims ?? []).map((c) => ({
    ...c,
    versions: [...c.versions],
    ...(c.passkeyVersions && { passkeyVersions: [...c.passkeyVersions] }),
  }));
  const maxClaims = account.phoneConfirmed ? MATCH_RULES.maxStoryClaims : MATCH_RULES.maxClaimsFromPasskeys;
  const stances: Stances = {};
  let lastId = Math.max(0, ...claims.map((c) => Number(c.id.slice(1))));

  account.claims.forEach((claim, i) => {
    const link = links.find((l) => l.account_claim === `A${i + 1}`);
    const target = link ? claims.find((c) => c.id === link.story_claim) : undefined;
    if (link && target) {
      // Two of the account's claims on one point: the stronger statement stands.
      const before = stances[target.id];
      if (!before || RANK[link.stance] > RANK[before]) stances[target.id] = link.stance;
      // Wording that adds a death or injury to a claim without one stays out:
      // the news check of this claim would not cover it.
      if (claim.harm && !target.harm) return;
      if (account.phoneConfirmed && target.fromPasskey && link.stance !== "contradicts") {
        target.passkeyVersions = [target.text, ...(target.passkeyVersions ?? [])].slice(0, MATCH_RULES.maxVersions);
        target.text = claim.text;
        target.role = claim.role;
        delete target.fromPasskey;
        if (!claim.harm) delete target.harm;
        return;
      }
      const versions = account.phoneConfirmed ? target.versions : (target.passkeyVersions ??= []);
      const known = target.text === claim.text || versions.includes(claim.text);
      if (link.stance !== "supports" && !known && versions.length < MATCH_RULES.maxVersions) versions.push(claim.text);
      return;
    }
    if (claims.length >= maxClaims) return;
    lastId += 1;
    claims.push({
      id: `C${lastId}`,
      role: claim.role,
      text: claim.text,
      versions: [],
      ...(claim.harm && { harm: true }),
      ...(!account.phoneConfirmed && { fromPasskey: true }),
    });
    stances[`C${lastId}`] = "supports";
  });

  const takesOver = account.phoneConfirmed && story !== null && story.claims.every((c) => c.fromPasskey);
  return { storyId: story?.id ?? null, claims, stances, takesOver };
}
