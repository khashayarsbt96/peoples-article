import "server-only";

/**
 * Central place for reading configuration. Every secret comes from environment
 * variables (Vercel project settings in production, .env.local in development).
 * Nothing here is ever sent to the browser.
 */
export const isProduction = process.env.NODE_ENV === "production";

function read(name: string): string | undefined {
  const value = process.env[name];
  return value && value.trim() !== "" ? value : undefined;
}

export const env = {
  sessionSecret: read("SESSION_SECRET"),
  phoneHashPepper: read("PHONE_HASH_PEPPER"),

  twilioAccountSid: read("TWILIO_ACCOUNT_SID"),
  twilioAuthToken: read("TWILIO_AUTH_TOKEN"),
  twilioVerifyServiceSid: read("TWILIO_VERIFY_SERVICE_SID"),

  /** "Log in with Telegram", from BotFather > Login Widget. */
  telegramClientId: read("TELEGRAM_CLIENT_ID"),
  telegramClientSecret: read("TELEGRAM_CLIENT_SECRET"),

  /** Most new passkey writers in any 24 hours. Passkeys are free to make, so this limits the AI bill. */
  maxNewPasskeysPerDay: Number(read("MAX_NEW_PASSKEYS_PER_DAY") ?? 100) || 0,
  /** Most accounts from passkey writers read by the AI right away in any 24 hours. */
  maxPasskeyReadsPerDay: Number(read("MAX_PASSKEY_READS_PER_DAY") ?? 100) || 0,

  supabaseUrl: read("SUPABASE_URL"),
  supabaseServiceRoleKey: read("SUPABASE_SERVICE_ROLE_KEY"),

  anthropicApiKey: read("ANTHROPIC_API_KEY"),
  polishModel: read("CLAUDE_POLISH_MODEL") ?? "claude-sonnet-5-5",

  /** Which AI runs the automatic fact check. Only "claude" exists today. */
  factCheckProvider: read("FACTCHECK_PROVIDER") ?? "claude",
  /** Model that reads and compares accounts. Runs for every account, so it is a cheaper one. */
  readModel: read("CLAUDE_READ_MODEL") ?? "claude-sonnet-5-6",
  /** Model for outside research, verdicts and the published article. Runs once per story. */
  checkModel: read("CLAUDE_CHECK_MODEL") ?? "claude-opus-5-5",
  /** Most news checks started in any 24 hours, across all stories. The main cost control. */
  maxNewsChecksPerDay: Number(read("MAX_NEWS_CHECKS_PER_DAY") ?? 10) || 0,
  /** Vercel sends this as a bearer token on scheduled (cron) calls. */
  cronSecret: read("CRON_SECRET"),

  /**
   * Contributor ids allowed to open the Manage page and take stories down, separated by commas.
   * Each person finds their own id at the bottom of their "Your accounts" page.
   */
  editorIds: (read("EDITOR_IDS") ?? "")
    .split(",")
    .map((id) => id.trim().toLowerCase())
    .filter(Boolean),

  /**
   * Demo mode, for a test link that runs with no other keys: no SMS (code
   * 000000), an in-memory database that keeps nothing, and a placeholder draft
   * when no Anthropic key is set. A banner says so on every page.
   * Never turn this on for the real site.
   */
  demoMode: read("DEMO_MODE") === "true",
};

/** Accept the code 000000 without sending an SMS (local development or demo mode). */
export const fakeOtp = env.demoMode || (!isProduction && read("DEV_FAKE_OTP") === "true");

export function requireSecret(name: "sessionSecret" | "phoneHashPepper"): string {
  const value = env[name];
  if (value && value.length >= 32) return value;
  if (!isProduction || env.demoMode) {
    // Stable throwaway value so local development and demo links work without setup.
    return `dev-only-${name}-not-for-production-use-000000`;
  }
  throw new Error(`Missing or too short secret: ${name} (need at least 32 characters)`);
}
