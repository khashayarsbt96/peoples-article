import "server-only";
import { randomUUID } from "node:crypto";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { env, isProduction } from "./env";
import type { AccountToCheck } from "./factcheck/pipeline";
import type { FactCheckReport } from "./factcheck/types";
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

export type CheckState = "pending" | "done" | "failed" | "not_configured";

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

export interface Store {
  /** Find or create the contributor for a phone hash. Returns the contributor id. */
  upsertContributor(phoneHash: string, locale: Locale): Promise<string>;
  saveAccount(account: NewAccount): Promise<string>;
  /** Create or update the fact check record of an account. */
  saveCheck(accountId: string, update: CheckUpdate): Promise<void>;
  /** Checks still to run (pending, failed, or waiting for an AI key), oldest first. */
  listChecksToRun(limit: number): Promise<CheckToRun[]>;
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
    report: u.report ?? null,
    error: u.error ? u.error.slice(0, 200) : null,
    updated_at: new Date().toISOString(),
  };
}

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
}

let store: Store | null = null;

export function getStore(): Store {
  if (store) return store;
  if (env.demoMode) {
    // Demo links never touch a real database, even if one is configured.
    store = new MemoryStore();
  } else if (env.supabaseUrl && env.supabaseServiceRoleKey) {
    // Service role key is server-only. Row Level Security blocks every other key.
    store = new SupabaseStore(
      createClient(env.supabaseUrl, env.supabaseServiceRoleKey, {
        auth: { persistSession: false, autoRefreshToken: false },
      }),
    );
  } else if (!isProduction) {
    console.warn("db: Supabase not configured, using in-memory store (development only)");
    store = new MemoryStore();
  } else {
    throw new Error("db: SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are required in production");
  }
  return store;
}
