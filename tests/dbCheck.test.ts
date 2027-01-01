import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const KEY = "sb_secret_never_show_this";

/** Load the modules fresh, because the settings are read once on import. */
async function load(settings: Record<string, string>) {
  for (const [name, value] of Object.entries(settings)) vi.stubEnv(name, value);
  return { ...(await import("@/lib/db")), ...(await import("@/lib/dbCheck")) };
}

beforeEach(() => {
  vi.resetModules();
  vi.stubEnv("SUPABASE_URL", "");
  vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "");
  vi.stubEnv("DEMO_MODE", "true");
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("database check", () => {
  it("leaves visitors on the in-memory demo even when the database is configured", async () => {
    const fetch = vi.fn();
    vi.stubGlobal("fetch", fetch);
    const { getStore } = await load({ SUPABASE_URL: "https://abc.supabase.co", SUPABASE_SERVICE_ROLE_KEY: KEY });
    await getStore().upsertContributor("a".repeat(64), "en");
    expect(fetch).not.toHaveBeenCalled();
  });

  it.each([
    [{}, "are missing"],
    [{ SUPABASE_URL: "https://abc.supabase.co" }, "SUPABASE_SERVICE_ROLE_KEY is missing"],
    [{ SUPABASE_URL: "abc", SUPABASE_SERVICE_ROLE_KEY: KEY }, "not a web address"],
    [{ SUPABASE_URL: "https://supabase.com/dashboard/project/abc", SUPABASE_SERVICE_ROLE_KEY: KEY }, "dashboard address"],
    [{ SUPABASE_URL: "https://abc.supabase.co", SUPABASE_SERVICE_ROLE_KEY: "sb_publishable_x" }, "publishable key"],
  ])("explains a wrong setting without showing it (%#)", async (settings, message) => {
    const { checkDatabase } = await load(settings);
    const result = await checkDatabase();
    expect(result.ok).toBe(false);
    expect(result.steps).toHaveLength(1);
    expect(result.steps[0].text).toContain(message);
    expect(JSON.stringify(result)).not.toContain(KEY);
  });

  it("stops before writing when a table can't be read, and hides the settings in errors", async () => {
    const fetch = vi.fn(async () => Response.json({ message: `bad key ${KEY}` }, { status: 401 }));
    vi.stubGlobal("fetch", fetch);
    const { checkDatabase } = await load({ SUPABASE_URL: "https://abc.supabase.co", SUPABASE_SERVICE_ROLE_KEY: KEY });
    const result = await checkDatabase();
    expect(result.ok).toBe(false);
    expect(fetch).toHaveBeenCalledTimes(7);
    expect(JSON.stringify(result)).not.toContain(KEY);
    expect(result.steps.at(-1)?.text).toContain("[hidden]");
  });
});
