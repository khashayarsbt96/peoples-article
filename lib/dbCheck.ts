import "server-only";
import { createHash, randomBytes } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { openDatabaseForCheck } from "./db";
import { env } from "./env";

/*
 * Connection check: can this server save to and read from the real database?
 *
 * It uses the same store code as the site, also while demo mode is on, with a
 * made-up account and story that it deletes again at the end. The story is
 * dated 1900, so no real account can be compared with it, and it is never
 * published.
 */

const TABLES = [
  "contributors",
  "accounts",
  "fact_checks",
  "stories",
  "story_accounts",
  "news_check_starts",
  "job_locks",
] as const;

const TITLE = "Connection check (made up)";
// Persian and Hebrew too, so that a text encoding problem would show.
const TEXT = "Made-up text to test saving. متن آزمایشی ۱۲۳. טקסט לבדיקה.";
const DAY = "1900-01-01";

export interface CheckStep {
  ok: boolean;
  text: string;
}

export interface DatabaseCheck {
  ok: boolean;
  steps: CheckStep[];
}

/** What is wrong with the two settings, without ever showing their values. */
function settingsProblem(): string | null {
  const url = env.supabaseUrl?.trim();
  const key = env.supabaseServiceRoleKey?.trim();
  if (!url && !key) return "SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are missing";
  if (!url) return "SUPABASE_URL is missing";
  if (!key) return "SUPABASE_SERVICE_ROLE_KEY is missing";
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return "SUPABASE_URL is not a web address (it should look like https://abc.supabase.co)";
  }
  if (parsed.hostname === "supabase.com") return "SUPABASE_URL is the dashboard address, not the Project URL";
  if (parsed.pathname !== "/") return "SUPABASE_URL has something after the address; it should end in .supabase.co";
  if (key.startsWith("sb_publishable_")) return "SUPABASE_SERVICE_ROLE_KEY holds the publishable key, not the secret key";
  return null;
}

/** Database errors here carry no account data, but make sure no setting slips through. */
function clean(message: string): string {
  let text = message;
  for (const secret of [env.supabaseServiceRoleKey, env.supabaseUrl]) {
    if (secret) text = text.replaceAll(secret.trim(), "[hidden]");
  }
  return text.slice(0, 200);
}

async function unreadableTables(sb: SupabaseClient): Promise<string[]> {
  const results = await Promise.all(
    TABLES.map(async (table) => {
      const { error } = await sb.from(table).select("*").limit(0);
      return error ? `${table} (${clean([error.code, error.message].filter(Boolean).join(": "))})` : null;
    }),
  );
  return results.filter((r) => r !== null);
}

export async function checkDatabase(): Promise<DatabaseCheck> {
  const steps: CheckStep[] = [];
  const add = (ok: boolean, text: string) => {
    steps.push({ ok, text });
    return ok;
  };
  const done = (): DatabaseCheck => ({ ok: steps.every((s) => s.ok), steps });

  const problem = settingsProblem();
  const db = problem ? null : openDatabaseForCheck();
  if (!add(db !== null, problem ?? "Both settings are in place") || !db) return done();

  const unreadable = await unreadableTables(db.sb);
  const readable = unreadable.length === 0;
  if (!add(readable, readable ? `All ${TABLES.length} tables can be read` : `Tables that can't be read: ${unreadable.join("; ")}`)) {
    return done();
  }

  // A random value in the shape of a phone hash. It belongs to no number.
  const phoneHash = createHash("sha256").update(randomBytes(32)).digest("hex");
  let accountId: string | null = null;
  let storyId: string | null = null;
  try {
    const contributorId = await db.accounts.upsertContributor(phoneHash, "en");
    accountId = await db.accounts.saveAccount({
      contributorId,
      uiLocale: "en",
      country: null,
      approxPlace: null,
      eventDate: DAY,
      rawText: TEXT,
      approvedTitle: TITLE,
      approvedText: TEXT,
      polishedByAi: false,
    });
    // Without a report the scheduled job leaves it alone.
    await db.accounts.saveCheck(accountId, { status: "done", attempts: 1 });
    storyId = await db.stories.createStory({
      country: "other",
      eventType: "other",
      place: null,
      eventDate: DAY,
      summary: TITLE,
    });
    await db.stories.attach(storyId, accountId, [], {});
    add(true, "Saved a made-up account and story");

    const [mine, account, story] = await Promise.all([
      db.accounts.listMyAccounts(contributorId, 5),
      db.accounts.getForEditor(accountId),
      db.stories.getStory(storyId),
    ]);
    const same =
      mine.length === 1 &&
      mine[0].id === accountId &&
      mine[0].story?.id === storyId &&
      account?.rawText === TEXT &&
      account.check?.status === "done" &&
      story?.summary === TITLE;
    add(same, same ? "Read them back, with English, Persian and Hebrew text intact" : "What was read back differs from what was saved");
  } catch (e) {
    // Store errors name the step only, never the data.
    add(false, `Saving or reading stopped: ${clean(e instanceof Error ? e.message : "unknown error")}`);
  } finally {
    add(...(await removeTestData(db, phoneHash, accountId, storyId)));
  }
  return done();
}

/** Deleting the contributor and the story takes everything linked to them along. */
async function removeTestData(
  db: NonNullable<ReturnType<typeof openDatabaseForCheck>>,
  phoneHash: string,
  accountId: string | null,
  storyId: string | null,
): Promise<[boolean, string]> {
  try {
    const removed = await Promise.all([
      db.sb.from("contributors").delete().eq("phone_hash", phoneHash),
      ...(storyId ? [db.sb.from("stories").delete().eq("id", storyId)] : []),
    ]);
    const left = await Promise.all([
      accountId ? db.accounts.getForEditor(accountId) : null,
      storyId ? db.stories.getStory(storyId) : null,
    ]);
    if (removed.every((r) => !r.error) && left.every((r) => r === null)) return [true, "Deleted the made-up data again"];
  } catch {
    // Reported below.
  }
  return [false, `The made-up data could not be deleted (story ${storyId ?? "none"}, account ${accountId ?? "none"})`];
}
