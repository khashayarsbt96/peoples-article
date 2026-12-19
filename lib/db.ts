import "server-only";
import { randomUUID } from "node:crypto";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { env, isProduction } from "./env";
import type { AccountToCheck } from "./factcheck/pipeline";
import type { CheckState, FactCheckReport, StoryStatus, SubmissionKind, VerdictResult } from "./factcheck/types";
import type { Locale, PilotCountry } from "./i18n/config";

export interface NewAccount {
  contributorId: string;
  uiLocale: Locale;
  country: PilotCountry | null;
  approxPlace: string | null;
  eventDate: string | null; // YYYY-MM-DD
  rawText: string;
  approvedTitle: string | null;
  approvedText: string;
  polishedByAi: boolean;
}

export type { CheckState };

/** A failed check is retried until it has run this many times. */
export const MAX_CHECK_ATTEMPTS = 3;

export interface CheckUpdate {
  status: CheckState;
  /** Completed runs so far, including this one. */
  attempts: number;
  provider?: string | null;
  report?: FactCheckReport | null;
  /** Short code such as "research:error". Never account text. */
  error?: string | null;
}

export interface CheckToRun {
  accountId: string;
  attempts: number;
  account: AccountToCheck;
}

/** One of the writer's own accounts, for their "Your accounts" page. */
export interface MyAccount {
  id: string;
  createdAt: string;
  title: string | null;
  /** The start of the approved text, for accounts saved without a headline. */
  preview: string;
  checkStatus: CheckState | null;
  storyStatus: StoryStatus | null;
}

/** A row of the editor list. */
export interface EditorListItem {
  id: string;
  createdAt: string;
  country: PilotCountry | null;
  title: string | null;
  preview: string;
  checkStatus: CheckState | null;
  submissionKind: SubmissionKind | null;
  outsideResult: VerdictResult | null;
  storyStatus: StoryStatus | null;
}

/** Everything an editor sees about one account. */
export interface EditorAccount {
  id: string;
  contributorId: string;
  createdAt: string;
  uiLocale: Locale;
  country: PilotCountry | null;
  approxPlace: string | null;
  eventDate: string | null;
  rawText: string;
  approvedTitle: string | null;
  approvedText: string;
  polishedByAi: boolean;
  check: {
    status: CheckState;
    attempts: number;
    provider: string | null;
    error: string | null;
    updatedAt: string;
    report: FactCheckReport | null;
  } | null;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const PREVIEW_CHARS = 140;
const previewOf = (text: string) => (text.length > PREVIEW_CHARS ? `${text.slice(0, PREVIEW_CHARS).trimEnd()}…` : text);

export interface Store {
  /** Find or create the contributor for a phone hash. Returns the contributor id. */
  upsertContributor(phoneHash: string, locale: Locale): Promise<string>;
  saveAccount(account: NewAccount): Promise<string>;
  /** Create or update the fact check record of an account. */
  saveCheck(accountId: string, update: CheckUpdate): Promise<void>;
  /** Checks still to run (pending, failed, or waiting for an AI key), oldest first. */
  listChecksToRun(limit: number): Promise<CheckToRun[]>;
  /** The writer's own accounts, newest first, without withdrawn ones. */
  listMyAccounts(contributorId: string, limit: number): Promise<MyAccount[]>;
  /** Recent accounts for editors, newest first, without withdrawn ones. */
  listForEditor(limit: number): Promise<EditorListItem[]>;
  /** One account with its fact check, or null if there is none with that id. */
  getForEditor(accountId: string): Promise<EditorAccount | null>;
}

const RUNNABLE: CheckState[] = ["pending", "failed", "not_configured"];

/** Skip checks touched this recently: the run started after saving may still be going. */
const QUIET_MS = 15 * 60_000;
const quietSince = () => new Date(Date.now() - QUIET_MS).toISOString();

function checkRow(accountId: string, u: CheckUpdate) {
  return {
    account_id: accountId,
    status: u.status,
    attempts: u.attempts,
    provider: u.provider ?? null,
    submission_kind: u.report?.submissionKind ?? null,
    outside_result: u.report?.outside.result ?? null,
    story_status: u.report?.provisionalStatus.status ?? null,
    report: u.report ?? null,
    error: u.error ? u.error.slice(0, 200) : null,
    updated_at: new Date().toISOString(),
  };
}

/** A joined row comes back as an object or a one-item list, depending on the relation. */
function one<T>(value: T | T[] | null | undefined): T | null {
  return Array.isArray(value) ? (value[0] ?? null) : (value ?? null);
}

type Row = Record<string, unknown>;

class SupabaseStore implements Store {
  constructor(private sb: SupabaseClient) {}

  async upsertContributor(phoneHash: string, locale: Locale) {
    const { data, error } = await this.sb
      .from("contributors")
      .upsert({ phone_hash: phoneHash, locale }, { onConflict: "phone_hash" })
      .select("id")
      .single();
    if (error || !data) throw new Error("db: upsertContributor failed");
    return data.id as string;
  }

  async saveAccount(a: NewAccount) {
    const { data, error } = await this.sb
      .from("accounts")
      .insert({
        contributor_id: a.contributorId,
        ui_locale: a.uiLocale,
        country: a.country,
        approx_place: a.approxPlace,
        event_date: a.eventDate,
        raw_text: a.rawText,
        approved_title: a.approvedTitle,
        approved_text: a.approvedText,
        polished_by_ai: a.polishedByAi,
      })
      .select("id")
      .single();
    if (error || !data) throw new Error("db: saveAccount failed");
    return data.id as string;
  }

  async saveCheck(accountId: string, update: CheckUpdate) {
    const { error } = await this.sb.from("fact_checks").upsert(checkRow(accountId, update), { onConflict: "account_id" });
    if (error) throw new Error("db: saveCheck failed");
  }

  async listChecksToRun(limit: number) {
    const { data, error } = await this.sb
      .from("fact_checks")
      .select("account_id, attempts, accounts!inner(contributor_id, raw_text, approx_place, event_date, created_at, status)")
      .in("status", RUNNABLE)
      .lt("attempts", MAX_CHECK_ATTEMPTS)
      .lt("updated_at", quietSince())
      .neq("accounts.status", "withdrawn")
      .order("created_at", { ascending: true })
      .limit(limit);
    if (error || !data) throw new Error("db: listChecksToRun failed");
    return data.flatMap((row): CheckToRun[] => {
      const a = Array.isArray(row.accounts) ? row.accounts[0] : row.accounts;
      if (!a) return [];
      return [
        {
          accountId: row.account_id as string,
          attempts: row.attempts as number,
          account: {
            contributorId: a.contributor_id as string,
            text: a.raw_text as string,
            approxPlace: (a.approx_place as string | null) ?? null,
            eventDate: (a.event_date as string | null) ?? null,
            submittedAt: String(a.created_at).slice(0, 10),
          },
        },
      ];
    });
  }

  async listMyAccounts(contributorId: string, limit: number) {
    const { data, error } = await this.sb
      .from("accounts")
      .select("id, created_at, approved_title, approved_text, fact_checks(status, story_status)")
      .eq("contributor_id", contributorId)
      .neq("status", "withdrawn")
      .order("created_at", { ascending: false })
      .limit(limit);
    if (error || !data) throw new Error("db: listMyAccounts failed");
    return data.map((row: Row): MyAccount => {
      const check = one(row.fact_checks as Row | Row[] | null);
      return {
        id: row.id as string,
        createdAt: row.created_at as string,
        title: (row.approved_title as string | null) ?? null,
        preview: previewOf(row.approved_text as string),
        checkStatus: (check?.status as CheckState | undefined) ?? null,
        storyStatus: (check?.story_status as StoryStatus | null | undefined) ?? null,
      };
    });
  }

  async listForEditor(limit: number) {
    const { data, error } = await this.sb
      .from("accounts")
      .select(
        "id, created_at, country, approved_title, approved_text, fact_checks(status, submission_kind, outside_result, story_status)",
      )
      .neq("status", "withdrawn")
      .order("created_at", { ascending: false })
      .limit(limit);
    if (error || !data) throw new Error("db: listForEditor failed");
    return data.map((row: Row): EditorListItem => {
      const check = one(row.fact_checks as Row | Row[] | null);
      return {
        id: row.id as string,
        createdAt: row.created_at as string,
        country: (row.country as PilotCountry | null) ?? null,
        title: (row.approved_title as string | null) ?? null,
        preview: previewOf(row.approved_text as string),
        checkStatus: (check?.status as CheckState | undefined) ?? null,
        submissionKind: (check?.submission_kind as SubmissionKind | null | undefined) ?? null,
        outsideResult: (check?.outside_result as VerdictResult | null | undefined) ?? null,
        storyStatus: (check?.story_status as StoryStatus | null | undefined) ?? null,
      };
    });
  }

  async getForEditor(accountId: string) {
    if (!UUID.test(accountId)) return null;
    const { data, error } = await this.sb
      .from("accounts")
      .select(
        "id, contributor_id, created_at, ui_locale, country, approx_place, event_date, raw_text, approved_title, approved_text, polished_by_ai, status, fact_checks(status, attempts, provider, error, updated_at, report)",
      )
      .eq("id", accountId)
      .neq("status", "withdrawn")
      .maybeSingle();
    if (error) throw new Error("db: getForEditor failed");
    if (!data) return null;
    const row = data as Row;
    const check = one(row.fact_checks as Row | Row[] | null);
    return {
      id: row.id as string,
      contributorId: row.contributor_id as string,
      createdAt: row.created_at as string,
      uiLocale: row.ui_locale as Locale,
      country: (row.country as PilotCountry | null) ?? null,
      approxPlace: (row.approx_place as string | null) ?? null,
      eventDate: (row.event_date as string | null) ?? null,
      rawText: row.raw_text as string,
      approvedTitle: (row.approved_title as string | null) ?? null,
      approvedText: row.approved_text as string,
      polishedByAi: row.polished_by_ai as boolean,
      check: check
        ? {
            status: check.status as CheckState,
            attempts: check.attempts as number,
            provider: (check.provider as string | null) ?? null,
            error: (check.error as string | null) ?? null,
            updatedAt: check.updated_at as string,
            report: (check.report as FactCheckReport | null) ?? null,
          }
        : null,
    };
  }
}

/** Development-only store that forgets everything on restart. */
class MemoryStore implements Store {
  private contributors = new Map<string, string>();
  private accounts = new Map<string, NewAccount & { createdAt: string }>();
  private checks = new Map<string, ReturnType<typeof checkRow>>();

  async upsertContributor(phoneHash: string) {
    let id = this.contributors.get(phoneHash);
    if (!id) {
      id = randomUUID();
      this.contributors.set(phoneHash, id);
    }
    return id;
  }

  async saveAccount(a: NewAccount) {
    const id = randomUUID();
    this.accounts.set(id, { ...a, createdAt: new Date().toISOString() });
    return id;
  }

  async saveCheck(accountId: string, update: CheckUpdate) {
    this.checks.set(accountId, checkRow(accountId, update));
  }

  async listChecksToRun(limit: number) {
    const out: CheckToRun[] = [];
    for (const [accountId, check] of this.checks) {
      const a = this.accounts.get(accountId);
      if (!a || !RUNNABLE.includes(check.status) || check.attempts >= MAX_CHECK_ATTEMPTS) continue;
      if (check.updated_at >= quietSince()) continue;
      out.push({
        accountId,
        attempts: check.attempts,
        account: {
          contributorId: a.contributorId,
          text: a.rawText,
          approxPlace: a.approxPlace,
          eventDate: a.eventDate,
          submittedAt: a.createdAt.slice(0, 10),
        },
      });
    }
    return out.slice(0, limit);
  }

  private newestFirst() {
    return [...this.accounts.entries()].sort(([, a], [, b]) => b.createdAt.localeCompare(a.createdAt));
  }

  async listMyAccounts(contributorId: string, limit: number) {
    return this.newestFirst()
      .filter(([, a]) => a.contributorId === contributorId)
      .slice(0, limit)
      .map(([id, a]): MyAccount => {
        const check = this.checks.get(id);
        return {
          id,
          createdAt: a.createdAt,
          title: a.approvedTitle,
          preview: previewOf(a.approvedText),
          checkStatus: check?.status ?? null,
          storyStatus: check?.story_status ?? null,
        };
      });
  }

  async listForEditor(limit: number) {
    return this.newestFirst()
      .slice(0, limit)
      .map(([id, a]): EditorListItem => {
        const check = this.checks.get(id);
        return {
          id,
          createdAt: a.createdAt,
          country: a.country,
          title: a.approvedTitle,
          preview: previewOf(a.approvedText),
          checkStatus: check?.status ?? null,
          submissionKind: check?.submission_kind ?? null,
          outsideResult: check?.outside_result ?? null,
          storyStatus: check?.story_status ?? null,
        };
      });
  }

  async getForEditor(accountId: string) {
    const a = this.accounts.get(accountId);
    if (!a) return null;
    const check = this.checks.get(accountId);
    return {
      id: accountId,
      contributorId: a.contributorId,
      createdAt: a.createdAt,
      uiLocale: a.uiLocale,
      country: a.country,
      approxPlace: a.approxPlace,
      eventDate: a.eventDate,
      rawText: a.rawText,
      approvedTitle: a.approvedTitle,
      approvedText: a.approvedText,
      polishedByAi: a.polishedByAi,
      check: check
        ? {
            status: check.status,
            attempts: check.attempts,
            provider: check.provider,
            error: check.error,
            updatedAt: check.updated_at,
            report: check.report,
          }
        : null,
    };
  }
}

let store: Store | null = null;

/**
 * Pages and API routes can be bundled separately, each with its own copy of
 * this module, so the in-memory store is kept on globalThis to be shared.
 */
const shared = globalThis as typeof globalThis & { __peoplesArticleMemoryStore?: MemoryStore };
const memoryStore = () => (shared.__peoplesArticleMemoryStore ??= new MemoryStore());

export function getStore(): Store {
  if (store) return store;
  if (env.demoMode) {
    // Demo links never touch a real database, even if one is configured.
    store = memoryStore();
  } else if (env.supabaseUrl && env.supabaseServiceRoleKey) {
    // Service role key is server-only. Row Level Security blocks every other key.
    store = new SupabaseStore(
      createClient(env.supabaseUrl, env.supabaseServiceRoleKey, {
        auth: { persistSession: false, autoRefreshToken: false },
      }),
    );
  } else if (!isProduction) {
    console.warn("db: Supabase not configured, using in-memory store (development only)");
    store = memoryStore();
  } else {
    throw new Error("db: SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are required in production");
  }
  return store;
}
