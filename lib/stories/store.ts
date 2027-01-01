import { randomUUID } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { FactCheckReport } from "../factcheck/types";
import { toPlace } from "./match";
import type { AccountToPlace, NewStory, Stances, StoryClaim, StoryMember, StoryRecord } from "./types";

/** An account whose comparison failed this often is left out. */
export const MAX_COMPARE_ATTEMPTS = 3;

export type StoryPatch = Partial<
  Pick<
    StoryRecord,
    | "status"
    | "reasons"
    | "evaluation"
    | "check"
    | "checkState"
    | "checksRun"
    | "article"
    | "takenDown"
    | "publishedAt"
    | "log"
  >
>;

export interface UpdateConditions {
  /** Do nothing if the owner took the story down meanwhile. */
  unlessTakenDown?: boolean;
  /** Do nothing if a newer news check replaced the one from this time, so old results never overwrite new ones. */
  ifCheckedAt?: string;
}

export interface StoryStore {
  // --- Comparing accounts ---
  /** Take the comparing lock for a while. False if another server holds it. */
  lock(holder: string, ms: number): Promise<boolean>;
  unlock(holder: string): Promise<void>;
  /** The oldest first-hand account that has been read but is in no story yet. */
  nextToPlace(skip: Set<string>): Promise<AccountToPlace | null>;
  /** Stories about events up to `days` before or after a day, taken-down ones included. */
  storiesAround(day: string, days: number): Promise<StoryRecord[]>;
  createStory(story: NewStory): Promise<string>;
  /** Attach an account and save the story's updated claims, and its event if that changes too. */
  attach(storyId: string, accountId: string, claims: StoryClaim[], stances: Stances, event?: NewStory): Promise<void>;
  noteCompareFailure(accountId: string, attempts: number): Promise<void>;

  // --- Moving a story forward ---
  getStory(id: string): Promise<StoryRecord | null>;
  getMembers(storyId: string): Promise<StoryMember[]>;
  /** For each contributor, how many other stories they witnessed that the news confirmed. */
  verifiedStories(contributorIds: string[], exceptStoryId: string): Promise<Map<string, number>>;
  /** Mark a news check as started. False if another server started one first. */
  startCheck(story: StoryRecord, now: string): Promise<boolean>;
  /** News checks started after this time, retries included. */
  countChecksSince(since: string): Promise<number>;
  /** Saves the patch if the story still meets the conditions. Returns whether it saved. */
  updateStory(id: string, patch: StoryPatch, conditions?: UpdateConditions): Promise<boolean>;
  /** Recent stories that may need another step, for the scheduled job. */
  listOpen(limit: number): Promise<string[]>;

  // --- Reading ---
  listPublished(limit: number): Promise<StoryRecord[]>;
  /** Stories still gathering accounts, with at least this many people, by day of the event. */
  listGathering(minPeople: number, limit: number): Promise<StoryRecord[]>;
  /** Stories with an entry on the Fake news page, newest first. */
  listFalse(limit: number): Promise<StoryRecord[]>;
  listForEditor(limit: number): Promise<StoryRecord[]>;
}

/** The scheduled job stops looking at a story this long after its last account, or after the owner put it back. */
const OPEN_DAYS = 14;
const DAY_MS = 24 * 60 * 60_000;
const shiftDay = (day: string, days: number) => new Date(Date.parse(day) + days * DAY_MS).toISOString().slice(0, 10);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// --- Supabase ---

type Row = Record<string, unknown>;

function toRecord(row: Row): StoryRecord {
  return {
    id: row.id as string,
    createdAt: row.created_at as string,
    updatedAt: row.updated_at as string,
    country: row.country as StoryRecord["country"],
    eventType: row.event_type as StoryRecord["eventType"],
    place: (row.place as string | null) ?? null,
    eventDate: row.event_date as string,
    summary: row.summary as string,
    claims: row.claims as StoryClaim[],
    status: row.status as StoryRecord["status"],
    reasons: row.reasons as string[],
    evaluation: (row.evaluation as StoryRecord["evaluation"]) ?? null,
    check: (row.news_check as StoryRecord["check"]) ?? null,
    checkState: row.check_state as StoryRecord["checkState"],
    checksRun: row.checks_run as number,
    checkStartedAt: (row.check_started_at as string | null) ?? null,
    article: (row.article as StoryRecord["article"]) ?? null,
    takenDown: row.editor_decision === "reject",
    publishedAt: (row.published_at as string | null) ?? null,
    log: row.log as StoryRecord["log"],
  };
}

const COLUMN: Record<Exclude<keyof StoryPatch, "takenDown">, string> = {
  status: "status",
  reasons: "reasons",
  evaluation: "evaluation",
  check: "news_check",
  checkState: "check_state",
  checksRun: "checks_run",
  article: "article",
  publishedAt: "published_at",
  log: "log",
};

function eventRow(s: NewStory): Row {
  return {
    country: s.country,
    event_type: s.eventType,
    place: s.place?.slice(0, 200) ?? null,
    event_date: s.eventDate,
    summary: s.summary.slice(0, 2000),
  };
}

/** Passkey writers have no phone hash in the database. */
const phoneConfirmed = (contributor: unknown) => typeof one(contributor).phone_hash === "string";

/** A joined row comes back as an object or a one-item list, depending on the relation. */
function one(value: unknown): Row {
  return ((Array.isArray(value) ? value[0] : value) as Row | undefined) ?? {};
}

export class SupabaseStoryStore implements StoryStore {
  constructor(private sb: SupabaseClient) {}

  /** Errors name the step only, never the data. */
  private fail(step: string): never {
    throw new Error(`db: ${step} failed`);
  }

  async lock(holder: string, ms: number) {
    const now = Date.now();
    // One UPDATE with the condition in it, so only one server can win.
    const { data, error } = await this.sb
      .from("job_locks")
      .update({ holder, expires_at: new Date(now + ms).toISOString() })
      .eq("name", "compare-accounts")
      .lt("expires_at", new Date(now).toISOString())
      .select("name");
    if (error || !data) this.fail("lock");
    return data.length === 1;
  }

  async unlock(holder: string) {
    const { error } = await this.sb
      .from("job_locks")
      .update({ holder: null, expires_at: "-infinity" })
      .eq("name", "compare-accounts")
      .eq("holder", holder);
    if (error) this.fail("unlock");
  }

  async nextToPlace(skip: Set<string>) {
    const { data, error } = await this.sb
      .from("fact_checks")
      .select("account_id, compare_attempts, report, accounts!inner(event_date, created_at, status, contributors!inner(phone_hash))")
      .eq("status", "done")
      .eq("submission_kind", "first_hand")
      .lt("compare_attempts", MAX_COMPARE_ATTEMPTS)
      .eq("accounts.status", "submitted")
      .order("created_at", { ascending: true })
      .limit(skip.size + 1);
    if (error || !data) this.fail("nextToPlace");
    for (const row of data as Row[]) {
      const accountId = row.account_id as string;
      if (skip.has(accountId)) continue;
      const account = one(row.accounts);
      return toPlace({
        accountId,
        phoneConfirmed: phoneConfirmed(account.contributors),
        report: row.report as FactCheckReport,
        writerDate: (account.event_date as string | null) ?? null,
        savedOn: String(account.created_at).slice(0, 10),
        attempts: row.compare_attempts as number,
      });
    }
    return null;
  }

  async storiesAround(day: string, days: number) {
    const { data, error } = await this.sb
      .from("stories")
      .select("*")
      .gte("event_date", shiftDay(day, -days))
      .lte("event_date", shiftDay(day, days))
      .order("people", { ascending: false })
      .limit(500);
    if (error || !data) this.fail("storiesAround");
    return data.map(toRecord);
  }

  async createStory(s: NewStory) {
    const { data, error } = await this.sb
      .from("stories")
      .insert(eventRow(s))
      .select("id")
      .single();
    if (error || !data) this.fail("createStory");
    return data.id as string;
  }

  async attach(storyId: string, accountId: string, claims: StoryClaim[], stances: Stances, event?: NewStory) {
    // Claims first: if a later step fails, the retry finds them and matches them.
    const updated_at = new Date().toISOString();
    const row = { claims, updated_at, active_at: updated_at, ...(event && eventRow(event)) };
    const saved = await this.sb.from("stories").update(row).eq("id", storyId);
    if (saved.error) this.fail("attach claims");
    const linked = await this.sb
      .from("story_accounts")
      .upsert({ account_id: accountId, story_id: storyId, stances }, { onConflict: "account_id" });
    if (linked.error) this.fail("attach account");
    const marked = await this.sb.from("accounts").update({ status: "grouped" }).eq("id", accountId).eq("status", "submitted");
    if (marked.error) this.fail("attach status");
  }

  async noteCompareFailure(accountId: string, attempts: number) {
    const { error } = await this.sb.from("fact_checks").update({ compare_attempts: attempts }).eq("account_id", accountId);
    if (error) this.fail("noteCompareFailure");
  }

  async getStory(id: string) {
    if (!UUID.test(id)) return null;
    const { data, error } = await this.sb.from("stories").select("*").eq("id", id).maybeSingle();
    if (error) this.fail("getStory");
    return data ? toRecord(data) : null;
  }

  async getMembers(storyId: string) {
    const { data, error } = await this.sb
      .from("story_accounts")
      .select(
        "account_id, stances, accounts!inner(contributor_id, raw_text, created_at, status, contributors!inner(created_at, phone_hash), fact_checks(submission_kind, report))",
      )
      .eq("story_id", storyId)
      .neq("accounts.status", "withdrawn")
      .order("created_at", { ascending: true })
      .limit(1000);
    if (error || !data) this.fail("getMembers");
    return (data as Row[]).flatMap((row): StoryMember[] => {
      const account = one(row.accounts);
      const check = one(account.fact_checks);
      const report = check.report as FactCheckReport | null | undefined;
      if (!report) return [];
      return [
        {
          accountId: row.account_id as string,
          contributorId: account.contributor_id as string,
          phoneConfirmed: phoneConfirmed(account.contributors),
          contributorSince: one(account.contributors).created_at as string,
          savedAt: account.created_at as string,
          kind: check.submission_kind as StoryMember["kind"],
          text: account.raw_text as string,
          safety: report.safety,
          stances: row.stances as Stances,
        },
      ];
    });
  }

  async verifiedStories(contributorIds: string[], exceptStoryId: string) {
    const stories = new Map<string, Set<string>>();
    for (let i = 0; i < contributorIds.length; i += 100) {
      const { data, error } = await this.sb
        .from("story_accounts")
        .select("story_id, accounts!inner(contributor_id), stories!inner(status)")
        .in("accounts.contributor_id", contributorIds.slice(i, i + 100))
        .eq("stories.status", "verified")
        .neq("story_id", exceptStoryId);
      if (error || !data) this.fail("verifiedStories");
      for (const row of data as Row[]) {
        const who = one(row.accounts).contributor_id as string;
        stories.set(who, (stories.get(who) ?? new Set()).add(row.story_id as string));
      }
    }
    return new Map([...stories].map(([who, set]) => [who, set.size]));
  }

  async startCheck(story: StoryRecord, now: string) {
    const { data, error } = await this.sb
      .from("stories")
      .update({ check_state: "running", check_started_at: now, checks_run: story.checksRun + 1, updated_at: now })
      .eq("id", story.id)
      .eq("check_state", story.checkState)
      .eq("checks_run", story.checksRun)
      .select("id");
    if (error || !data) this.fail("startCheck");
    if (data.length === 0) return false;
    // Without this record the daily limit would not hold, so no record, no check.
    const recorded = await this.sb.from("news_check_starts").insert({ story_id: story.id, started_at: now });
    if (recorded.error) this.fail("startCheck record");
    return true;
  }

  async countChecksSince(since: string) {
    const { count, error } = await this.sb
      .from("news_check_starts")
      .select("id", { count: "exact", head: true })
      .gte("started_at", since);
    if (error || count === null) this.fail("countChecksSince");
    return count;
  }

  async updateStory(id: string, patch: StoryPatch, conditions: UpdateConditions = {}) {
    const row: Row = { updated_at: new Date().toISOString() };
    const { takenDown, ...rest } = patch;
    for (const [key, value] of Object.entries(rest)) row[COLUMN[key as keyof typeof rest]] = value;
    if (patch.evaluation) row.people = patch.evaluation.people;
    if (takenDown !== undefined) {
      row.editor_decision = takenDown ? "reject" : "none";
      row.active_at = row.updated_at;
    }
    let query = this.sb.from("stories").update(row).eq("id", id);
    if (conditions.unlessTakenDown) query = query.neq("editor_decision", "reject");
    if (conditions.ifCheckedAt) query = query.eq("news_check->>checkedAt", conditions.ifCheckedAt);
    const { data, error } = await query.select("id");
    if (error || !data) this.fail("updateStory");
    return data.length === 1;
  }

  async listOpen(limit: number) {
    const { data, error } = await this.sb
      .from("stories")
      .select("id")
      .neq("status", "not_published")
      .or("people.gte.2,evaluation.is.null")
      .gte("active_at", new Date(Date.now() - OPEN_DAYS * DAY_MS).toISOString())
      .order("updated_at", { ascending: true })
      .limit(limit);
    if (error || !data) this.fail("listOpen");
    return data.map((r) => r.id as string);
  }

  async listPublished(limit: number) {
    const { data, error } = await this.sb
      .from("stories")
      .select("*")
      .not("published_at", "is", null)
      .order("published_at", { ascending: false })
      .limit(limit);
    if (error || !data) this.fail("listPublished");
    return data.map(toRecord);
  }

  async listGathering(minPeople: number, limit: number) {
    const { data, error } = await this.sb
      .from("stories")
      .select("*")
      .eq("status", "gathering")
      .is("published_at", null)
      .gte("people", minPeople)
      // Older ones are no longer being worked on, so they are not "on review".
      .gte("active_at", new Date(Date.now() - OPEN_DAYS * DAY_MS).toISOString())
      .order("event_date", { ascending: false })
      .limit(limit);
    if (error || !data) this.fail("listGathering");
    return data.map(toRecord);
  }

  async listFalse(limit: number) {
    const listedAt = "news_check->falseReport->>listedAt";
    const { data, error } = await this.sb
      .from("stories")
      .select("*")
      .is("published_at", null)
      .neq("editor_decision", "reject")
      .not(listedAt, "is", null)
      .order(listedAt, { ascending: false })
      .limit(limit);
    if (error || !data) this.fail("listFalse");
    return data.map(toRecord);
  }

  async listForEditor(limit: number) {
    const { data, error } = await this.sb.from("stories").select("*").order("updated_at", { ascending: false }).limit(limit);
    if (error || !data) this.fail("listForEditor");
    return data.map(toRecord);
  }
}

// --- In memory (development and the demo link) ---

/** What the story store needs from the in-memory account store. */
export interface MemoryTables {
  contributorSince(contributorId: string): string;
  phoneConfirmed(contributorId: string): boolean;
  accounts: Map<string, { contributorId: string; rawText: string; eventDate: string | null; createdAt: string }>;
  checks: Map<string, { status: string; submission_kind: string | null; report: FactCheckReport | null; created_at: string }>;
}

const copy = <T>(value: T): T => structuredClone(value);

export class MemoryStoryStore implements StoryStore {
  readonly stories = new Map<string, StoryRecord>();
  /** Account id to its place in a story. */
  readonly placed = new Map<string, { storyId: string; stances: Stances }>();
  private failures = new Map<string, number>();
  private checkStarts: string[] = [];
  private lockedBy: { holder: string; until: number } | null = null;

  constructor(private tables: MemoryTables) {}

  async lock(holder: string, ms: number) {
    if (this.lockedBy && this.lockedBy.until >= Date.now()) return false;
    this.lockedBy = { holder, until: Date.now() + ms };
    return true;
  }

  async unlock(holder: string) {
    if (this.lockedBy?.holder === holder) this.lockedBy = null;
  }

  async nextToPlace(skip: Set<string>) {
    for (const [accountId, check] of this.tables.checks) {
      const account = this.tables.accounts.get(accountId);
      const attempts = this.failures.get(accountId) ?? 0;
      if (!account || !check.report || skip.has(accountId) || this.placed.has(accountId)) continue;
      if (check.status !== "done" || check.submission_kind !== "first_hand" || attempts >= MAX_COMPARE_ATTEMPTS) continue;
      return toPlace({
        accountId,
        phoneConfirmed: this.tables.phoneConfirmed(account.contributorId),
        report: check.report,
        writerDate: account.eventDate,
        savedOn: account.createdAt.slice(0, 10),
        attempts,
      });
    }
    return null;
  }

  async storiesAround(day: string, days: number) {
    return this.all().filter((s) => s.eventDate >= shiftDay(day, -days) && s.eventDate <= shiftDay(day, days));
  }

  async createStory(s: NewStory) {
    const id = randomUUID();
    const now = new Date().toISOString();
    this.stories.set(id, {
      ...s,
      id,
      createdAt: now,
      updatedAt: now,
      claims: [],
      status: "gathering",
      reasons: [],
      evaluation: null,
      check: null,
      checkState: "none",
      checksRun: 0,
      checkStartedAt: null,
      article: null,
      takenDown: false,
      publishedAt: null,
      log: [],
    });
    return id;
  }

  async attach(storyId: string, accountId: string, claims: StoryClaim[], stances: Stances, event?: NewStory) {
    this.set(storyId, { claims: copy(claims), ...event });
    this.placed.set(accountId, { storyId, stances: copy(stances) });
  }

  async noteCompareFailure(accountId: string, attempts: number) {
    this.failures.set(accountId, attempts);
  }

  async getStory(id: string) {
    const story = this.stories.get(id);
    return story ? copy(story) : null;
  }

  async getMembers(storyId: string) {
    return [...this.placed].flatMap(([accountId, place]): StoryMember[] => {
      const account = this.tables.accounts.get(accountId);
      const check = this.tables.checks.get(accountId);
      if (place.storyId !== storyId || !account || !check?.report) return [];
      return [
        {
          accountId,
          contributorId: account.contributorId,
          phoneConfirmed: this.tables.phoneConfirmed(account.contributorId),
          contributorSince: this.tables.contributorSince(account.contributorId),
          savedAt: account.createdAt,
          kind: check.report.submissionKind,
          text: account.rawText,
          safety: check.report.safety,
          stances: copy(place.stances),
        },
      ];
    });
  }

  async verifiedStories(contributorIds: string[], exceptStoryId: string) {
    const wanted = new Set(contributorIds);
    const stories = new Map<string, Set<string>>();
    for (const [accountId, { storyId }] of this.placed) {
      const who = this.tables.accounts.get(accountId)?.contributorId;
      if (!who || !wanted.has(who) || storyId === exceptStoryId || this.stories.get(storyId)?.status !== "verified") continue;
      stories.set(who, (stories.get(who) ?? new Set()).add(storyId));
    }
    return new Map([...stories].map(([who, set]) => [who, set.size]));
  }

  async startCheck(story: StoryRecord, now: string) {
    const current = this.stories.get(story.id);
    if (!current || current.checkState !== story.checkState || current.checksRun !== story.checksRun) return false;
    this.set(story.id, { checkState: "running", checkStartedAt: now, checksRun: story.checksRun + 1 });
    this.checkStarts.push(now);
    return true;
  }

  async countChecksSince(since: string) {
    return this.checkStarts.filter((at) => at >= since).length;
  }

  async updateStory(id: string, patch: StoryPatch, conditions: UpdateConditions = {}) {
    const story = this.stories.get(id);
    if (!story || (conditions.unlessTakenDown && story.takenDown)) return false;
    if (conditions.ifCheckedAt && story.check?.checkedAt !== conditions.ifCheckedAt) return false;
    this.set(id, copy(patch));
    return true;
  }

  async listOpen(limit: number) {
    return this.all()
      .filter((s) => s.status !== "not_published" && (s.evaluation?.people ?? 2) >= 2)
      .slice(0, limit)
      .map((s) => s.id);
  }

  async listPublished(limit: number) {
    return this.all()
      .filter((s) => s.publishedAt !== null)
      .sort((a, b) => b.publishedAt!.localeCompare(a.publishedAt!))
      .slice(0, limit);
  }

  async listGathering(minPeople: number, limit: number) {
    return this.all()
      .filter((s) => s.status === "gathering" && s.publishedAt === null && (s.evaluation?.people ?? 0) >= minPeople)
      .sort((a, b) => b.eventDate.localeCompare(a.eventDate))
      .slice(0, limit);
  }

  async listFalse(limit: number) {
    const listedAt = (s: StoryRecord) => s.check?.falseReport?.listedAt ?? "";
    return this.all()
      .filter((s) => s.publishedAt === null && !s.takenDown && listedAt(s) !== "")
      .sort((a, b) => listedAt(b).localeCompare(listedAt(a)))
      .slice(0, limit);
  }

  async listForEditor(limit: number) {
    return this.all()
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
      .slice(0, limit);
  }

  private all(): StoryRecord[] {
    return [...this.stories.values()].map(copy);
  }

  private set(id: string, patch: Partial<StoryRecord>) {
    const story = this.stories.get(id);
    if (story) this.stories.set(id, { ...story, ...patch, updatedAt: new Date().toISOString() });
  }
}
