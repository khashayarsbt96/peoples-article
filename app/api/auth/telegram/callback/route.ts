import { cookies } from "next/headers";
import { NextResponse, type NextRequest } from "next/server";
import { getStore } from "@/lib/db";
import { requireSecret } from "@/lib/env";
import { clientIp } from "@/lib/http";
import { isLocale } from "@/lib/i18n/config";
import { canWriteHere } from "@/lib/location";
import { hashPhone } from "@/lib/phone";
import { rateLimit } from "@/lib/rateLimit";
import { createSession } from "@/lib/session";
import { finishTelegram, TELEGRAM_COOKIE, TELEGRAM_COOKIE_PATH, telegramConfigured } from "@/lib/telegram";

/** Telegram sends the writer back here with a one-time code. */
export async function GET(request: NextRequest) {
  const { origin, searchParams } = request.nextUrl;
  const [state, verifier, savedLang] = (request.cookies.get(TELEGRAM_COOKIE)?.value ?? "").split(".");
  const lang = savedLang && isLocale(savedLang) ? savedLang : "en";

  // The attempt is used up, whatever happens next. (An empty cookie set on the
  // response would lose its expiry when Next.js merges in the session cookie.)
  (await cookies()).delete({ name: TELEGRAM_COOKIE, path: TELEGRAM_COOKIE_PATH });

  const go = (path: string) => {
    const res = NextResponse.redirect(new URL(path, origin));
    res.headers.set("Cache-Control", "no-store");
    return res;
  };
  const fail = (error: string) => go(`/${lang}/login?error=${error}`);

  if (!(await canWriteHere())) return fail("place_closed");
  if (!telegramConfigured()) return fail("not_configured");
  // The attempt must have started in this browser, otherwise someone could
  // send a writer a link that signs them in to another person's account.
  if (!state || !verifier || searchParams.get("state") !== state) return fail("telegram_failed");
  const code = searchParams.get("code");
  if (!code) return fail("telegram_cancelled");
  if (!rateLimit(`telegram:ip:${await clientIp()}`, 20, 10 * 60_000)) return fail("rate_limited");

  const result = await finishTelegram(origin, code, verifier);
  if (!result.ok) return fail(result.reason === "no_phone" ? "telegram_no_phone" : "telegram_failed");

  // From here on only the hash is used, the same one as for a text-message
  // sign-in, so one number is one contributor whichever way they sign in.
  try {
    const phoneHash = hashPhone(result.phone, requireSecret("phoneHashPepper"));
    const contributorId = await getStore().upsertContributor(phoneHash, lang);
    await createSession(contributorId);
  } catch {
    console.error("telegram: could not create the session");
    return fail("generic");
  }
  return go(`/${lang}`);
}
