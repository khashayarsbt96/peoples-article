import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { getStore } from "@/lib/db";
import { env, isProduction } from "@/lib/env";
import { clientIp, jsonError, sameOrigin } from "@/lib/http";
import { canWriteHere } from "@/lib/location";
import { beginPasskey, PASSKEY_COOKIE, PASSKEY_COOKIE_PATH, PASSKEY_MINUTES } from "@/lib/passkeys";
import { rateLimit } from "@/lib/rateLimit";

const Body = z.object({ mode: z.enum(["create", "use"]) });

const DAY_MS = 24 * 60 * 60_000;

/** First step: what the browser needs to make or use a passkey. */
export async function POST(request: NextRequest) {
  if (!(await sameOrigin())) return jsonError("forbidden", 403);
  if (!(await canWriteHere())) return jsonError("place_closed", 403);
  const parsed = Body.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return jsonError("generic", 400);
  const { mode } = parsed.data;
  const ip = await clientIp();
  if (!rateLimit(`passkey:ip:${ip}`, 30, 10 * 60_000)) return jsonError("rate_limited", 429);

  // Passkeys are free to make and every account costs AI money, so new ones are
  // limited. Said now, before the writer's device saves a passkey for nothing.
  if (mode === "create") {
    if (!rateLimit(`passkey:new:ip:${ip}`, 20, 60 * 60_000)) return jsonError("rate_limited", 429);
    const today = await getStore().countPasskeyContributors(new Date(Date.now() - DAY_MS).toISOString());
    if (today >= env.maxNewPasskeysPerDay) return jsonError("passkey_limit", 429);
  }

  const { options, ticket } = await beginPasskey(mode, request.nextUrl.hostname);
  const res = NextResponse.json(options, { headers: { "Cache-Control": "no-store" } });
  res.cookies.set(PASSKEY_COOKIE, ticket, {
    httpOnly: true,
    secure: isProduction,
    sameSite: "strict",
    path: PASSKEY_COOKIE_PATH,
    maxAge: PASSKEY_MINUTES * 60,
  });
  return res;
}
