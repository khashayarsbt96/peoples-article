import { NextResponse, type NextRequest } from "next/server";
import { isProduction } from "@/lib/env";
import { isLocale } from "@/lib/i18n/config";
import { canWriteHere } from "@/lib/location";
import { beginTelegram, TELEGRAM_COOKIE, TELEGRAM_COOKIE_PATH, telegramConfigured } from "@/lib/telegram";

/** Send the writer to Telegram to confirm their number. */
export async function GET(request: NextRequest) {
  const { origin, searchParams } = request.nextUrl;
  const asked = searchParams.get("lang") ?? "";
  const lang = isLocale(asked) ? asked : "en";
  // Before leaving for Telegram, so that no trace is left on the phone for nothing.
  if (!(await canWriteHere())) {
    return NextResponse.redirect(new URL(`/${lang}/login?error=place_closed`, origin));
  }
  if (!telegramConfigured()) {
    return NextResponse.redirect(new URL(`/${lang}/login?error=not_configured`, origin));
  }

  const { url, state, verifier } = beginTelegram(origin);
  const res = NextResponse.redirect(url);
  res.headers.set("Cache-Control", "no-store");
  res.cookies.set(TELEGRAM_COOKIE, `${state}.${verifier}.${lang}`, {
    httpOnly: true,
    secure: isProduction,
    sameSite: "lax", // sent when Telegram sends the writer back to us
    path: TELEGRAM_COOKIE_PATH,
    maxAge: 10 * 60,
  });
  return res;
}
