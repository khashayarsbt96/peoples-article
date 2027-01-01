import "server-only";
import { createHash, randomBytes } from "node:crypto";
import { createRemoteJWKSet, jwtVerify, type JWTVerifyGetKey } from "jose";
import { env } from "./env";
import { normalizePhone } from "./phone";

/**
 * "Log in with Telegram" (OpenID Connect): https://core.telegram.org/bots/telegram-login
 * Telegram has already confirmed the number of every account, so the writer
 * shares it with one tap and no text message is needed. It is free and, unlike
 * Twilio, works for Iranian numbers.
 */
const ISSUER = "https://oauth.telegram.org";
const AUTH_URL = `${ISSUER}/auth`;
const TOKEN_URL = `${ISSUER}/token`;
const JWKS_URL = `${ISSUER}/.well-known/jwks.json`;

export const TELEGRAM_COOKIE = "pa_tg";
export const TELEGRAM_COOKIE_PATH = "/api/auth/telegram";

export type TelegramResult = { ok: true; phone: string } | { ok: false; reason: "no_phone" | "failed" };

export function telegramConfigured(): boolean {
  return Boolean(env.telegramClientId && env.telegramClientSecret);
}

/** Must match the address registered in BotFather exactly. */
export function callbackUrl(origin: string): string {
  return `${origin}${TELEGRAM_COOKIE_PATH}/callback`;
}

/** One sign-in attempt: where to send the writer, and the two values to remember until they return. */
export function beginTelegram(origin: string): { url: string; state: string; verifier: string } {
  const state = randomBytes(24).toString("base64url");
  const verifier = randomBytes(32).toString("base64url");
  const url = new URL(AUTH_URL);
  url.search = new URLSearchParams({
    client_id: env.telegramClientId!,
    redirect_uri: callbackUrl(origin),
    response_type: "code",
    // The least we can ask for. Telegram still sends the name, username,
    // picture and account id (seen January 1, 2027); finishTelegram drops them.
    scope: "openid phone",
    state,
    code_challenge: createHash("sha256").update(verifier).digest("base64url"),
    code_challenge_method: "S256",
  }).toString();
  return { url: url.toString(), state, verifier };
}

let remoteKeys: JWTVerifyGetKey | undefined;

/** Swap the one-time code for a signed statement from Telegram, and read the number from it. */
export async function finishTelegram(
  origin: string,
  code: string,
  verifier: string,
  keys: JWTVerifyGetKey = (remoteKeys ??= createRemoteJWKSet(new URL(JWKS_URL))),
): Promise<TelegramResult> {
  try {
    const res = await fetch(TOKEN_URL, {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
        Authorization: `Basic ${Buffer.from(`${env.telegramClientId}:${env.telegramClientSecret}`).toString("base64")}`,
      },
      body: new URLSearchParams({
        grant_type: "authorization_code",
        code,
        redirect_uri: callbackUrl(origin),
        client_id: env.telegramClientId!,
        code_verifier: verifier,
      }),
      cache: "no-store",
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) {
      // The status only: the body could contain personal data.
      console.error(`telegram: token request failed (${res.status})`);
      return { ok: false, reason: "failed" };
    }
    const { id_token } = (await res.json()) as { id_token?: unknown };
    if (typeof id_token !== "string") return { ok: false, reason: "failed" };

    const { payload } = await jwtVerify(id_token, keys, {
      issuer: ISSUER,
      audience: env.telegramClientId!,
      algorithms: ["RS256", "ES256"],
      requiredClaims: ["exp", "sub"],
    });
    // Telegram sends the profile too, unasked. Only the number may leave this
    // function. In demo mode, log the names of the fields, never their values.
    if (env.demoMode) console.info(`telegram: fields received: ${Object.keys(payload).sort().join(", ")}`);
    if (payload.phone_number_verified === false) return { ok: false, reason: "no_phone" };
    const phone = phoneFromClaim(payload.phone_number);
    return phone ? { ok: true, phone } : { ok: false, reason: "no_phone" };
  } catch {
    // Do not log the error object: it can contain the token.
    console.error("telegram: sign-in failed");
    return { ok: false, reason: "failed" };
  }
}

/** Telegram sends the number without a plus sign ("989123456789"). */
function phoneFromClaim(claim: unknown): string | null {
  if (typeof claim !== "string" && typeof claim !== "number") return null;
  const raw = String(claim).trim();
  return raw === "" ? null : normalizePhone(raw.startsWith("+") ? raw : `+${raw}`);
}
