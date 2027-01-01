import { z } from "zod";
import type {
  CheckedSource,
  Claim,
  ClaimRole,
  ClaimVerdict,
  EventType,
  EventFingerprint,
  Extraction,
  OutsideCheck,
  StoryStatus,
  SubmissionKind,
  VerdictResult,
} from "../factcheck/types";
import { locales, type Locale } from "../i18n/config";

/*
 * A story is one event described by one or more first-hand accounts. Accounts
 * join a story one at a time; the story keeps one list of claims, and each
 * account records where it stands on them.
 */

// --- What the AI returns when it compares a new account with open stories ---

/**
 * supports: says the same. differs: same point, different number, time or
 * wording (witnesses often do). contradicts: both cannot be true.
 */
export const Stance = z.enum(["supports", "differs", "contradicts"]);
export type Stance = z.infer<typeof Stance>;

export const MatchSchema = z.object({
  story_id: z
    .string()
    .nullable()
    .describe("The id of the story that describes the same event, for example T2. Null if none does, or if you are unsure."),
  links: z
    .array(
      z.object({
        account_claim: z.string().describe("An id from the new account, for example A1."),
        story_claim: z
          .string()
          .nullable()
          .describe("The id of the claim in that story about the same point, for example C3. Null if the story has no claim on this point."),
        stance: Stance.describe("How the account's claim relates to the story's claim. Use supports when story_claim is null."),
      }),
    )
    .describe("One entry per claim of the new account. Empty when story_id is null."),
});
export type Match = z.infer<typeof MatchSchema>;

// --- The story record ---

export interface StoryClaim {
  id: string; // C1, C2, ...
  role: ClaimRole;
  /** The claim as the first account put it, in English. */
  text: string;
  /** How other accounts put the same point, so the article can give a range. */
  versions: string[];
  /** It says that someone was killed or hurt. */
  harm?: boolean;
  /** The text is still a passkey writer's: nobody with a confirmed number has backed it yet. */
  fromPasskey?: boolean;
  /** How passkey writers put it. Kept apart, so it stays out of a story that confirmed writers carry. */
  passkeyVersions?: string[];
}

export type Stances = Record<string, Stance>;

/** One account in a story, with what scoring needs to know about its writer. */
export interface StoryMember {
  accountId: string;
  contributorId: string;
  /** False for passkey writers, who have shown us no phone number. */
  phoneConfirmed: boolean;
  /** When the writer signed up, and when they saved this account (ISO). */
  contributorSince: string;
  savedAt: string;
  kind: SubmissionKind;
  /** The writer's original text. Only used to spot copies; never published. */
  text: string;
  safety: Extraction["safety"];
  stances: Stances;
}

/** Where the story's people stand on one claim. */
export interface ClaimTally {
  claimId: string;
  /** People who support it (including those who differ on a detail). */
  people: number;
  /** People who contradict it. */
  against: number;
  /** Enough people share it to check it and to put it in the article. */
  shared: boolean;
  /** People truly disagree; the article must say so instead of picking a side. */
  disputed: boolean;
}

/**
 * A story is scored on its writers with a confirmed phone number alone, as long
 * as enough of them agree. Otherwise it is scored on everyone, and stricter
 * rules apply (see withPasskeys).
 */
export interface Evaluation {
  /** Different people with a first-hand account who were counted, after merging copied texts. */
  people: number;
  /** Of all the story's people, how many have a confirmed phone number. */
  confirmedPeople: number;
  /** Passkey writers were counted, so the story needs more people and the news. */
  withPasskeys: boolean;
  /** Accounts whose text was copied from another person's account. */
  copies: number;
  /** People weighted by trust (validation design, step 3). */
  effectiveWitnesses: number;
  /** 0 to 1, or null when there is nothing to compare yet. */
  consistency: number | null;
  /** More than half of the people back one and the same main claim. */
  anchored: boolean;
  spike: boolean;
  /** Someone says that a person was killed or hurt. */
  harm: boolean;
  /** An account names a private person, or accuses one. */
  namesPrivatePerson: boolean;
  tallies: ClaimTally[];
}

export interface StoryCheck {
  checkedAt: string;
  provider: string;
  /** The shared claims that were checked. Their ids are the story's claim ids. */
  claims: Claim[];
  sources: CheckedSource[];
  verdicts: ClaimVerdict[];
  outside: OutsideCheck;
  searches: number;
  /**
   * Only when the news contradicts a main claim: what the Fake news page would
   * say. Kept inside the check it rests on, so a newer check always drops it.
   */
  falseReport?: FalseReport;
}

const inEveryLanguage = (what: string) =>
  z.object(Object.fromEntries(locales.map((l) => [l, z.string()])) as Record<Locale, z.ZodString>).describe(what);

export const ArticleSchema = z.object({
  headline: inEveryLanguage("A short, neutral headline in English, Persian and Hebrew."),
  summary: inEveryLanguage("One or two sentences that sum up the story, in each language."),
  body: inEveryLanguage("The article in each language: two to five short paragraphs of plain text, separated by blank lines."),
  reports_deaths_or_injuries: z.boolean().describe("The article says that people were killed or hurt."),
  names_private_individual: z.boolean().describe("The article names, or makes it possible to recognise, a private person."),
});

export const FalseReportSchema = z.object({
  claim: inEveryLanguage("The claim that turned out to be false, in one neutral sentence, in English, Persian and Hebrew."),
  fact: inEveryLanguage("What the news outlets report instead, in one or two sentences naming the outlets, in each language."),
  names_private_individual: z.boolean().describe("The text names, or makes it possible to recognise, a private person."),
});

/** A claim the news contradicts, written up for the Fake news page. */
export interface FalseReport {
  claim: Record<Locale, string>;
  fact: Record<Locale, string>;
  writtenAt: string;
  /** Why it can't be listed, found by checks on the text. */
  problems: ("numbers_unsupported" | "names_private_person")[];
  /** When it went on the page. Null if a check on the text failed: readers never see those. */
  listedAt: string | null;
}

/** Anyone but a public figure, whom a published text must not name. */
export const PrivatePeopleSchema = z.object({
  private_people: z
    .array(z.string())
    .describe("Each private person the text names or makes recognisable, as the text puts it. Empty if there are none."),
});

export type ArticleProblem = "article_numbers_unsupported" | "article_names_private_person" | "article_harm_unconfirmed";

export interface Article {
  headline: Record<Locale, string>;
  summary: Record<Locale, string>;
  body: Record<Locale, string>;
  /** When it was written, or last tried again. */
  writtenAt: string;
  /** The outside result it was written for. A new result means a new article. */
  outside: VerdictResult;
  /** Why it can't be published, found by checks on the text. Tried again a few times. */
  problems: ArticleProblem[];
  /** How often it was written for this outside result. */
  tries: number;
}

export type StoryState = StoryStatus | "not_published";
export type CheckProgress = "none" | "running" | "done" | "failed";

export interface StoryLogEntry {
  at: string;
  kind: "published" | "confirmed" | "updated" | "taken_down";
}

export interface StoryRecord {
  id: string;
  createdAt: string;
  updatedAt: string;
  country: EventFingerprint["country"];
  eventType: EventType;
  place: string | null;
  eventDate: string; // YYYY-MM-DD
  summary: string;
  claims: StoryClaim[];
  status: StoryState;
  /** Why it has this status; for a live story, what changed since it was published. */
  reasons: string[];
  evaluation: Evaluation | null;
  check: StoryCheck | null;
  checkState: CheckProgress;
  checksRun: number;
  checkStartedAt: string | null;
  article: Article | null;
  /** The owner took it down. It stays off the site, whatever the rules say, until they put it back. */
  takenDown: boolean;
  /** Set while the story is public. */
  publishedAt: string | null;
  log: StoryLogEntry[];
}

/** The fields a new story starts with; the rest have defaults. */
export type NewStory = Pick<StoryRecord, "country" | "eventType" | "place" | "eventDate" | "summary">;

/** An account that has been read and is waiting to join a story. */
export interface AccountToPlace {
  accountId: string;
  /** False for passkey writers. */
  phoneConfirmed: boolean;
  event: EventFingerprint;
  /** The day to match on: the writer's own date, else the AI's, else the day it was saved. */
  eventDate: string;
  summary: string;
  /** First-hand claims only. */
  claims: Claim[];
  attempts: number;
}

/** The outside result a reader sees. */
export const outsideOf = (story: Pick<StoryRecord, "check">): VerdictResult => story.check?.outside.result ?? "no_coverage";
