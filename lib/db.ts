import "server-only";
import { randomUUID } from "node:crypto";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { env, isProduction } from "./env";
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

export interface Store {
  /** Find or create the contributor for a phone hash. Returns the contributor id. */
  upsertContributor(phoneHash: string, locale: Locale): Promise<string>;
  saveAccount(account: NewAccount): Promise<string>;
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
}

/** Development-only store that forgets everything on restart. */
class MemoryStore implements Store {
  private contributors = new Map<string, string>();
  private accounts = new Map<string, NewAccount>();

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
    this.accounts.set(id, a);
    return id;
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
