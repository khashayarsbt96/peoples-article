import type { AuthenticationResponseJSON, RegistrationResponseJSON } from "@simplewebauthn/server";
import { cookies } from "next/headers";
import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { getStore } from "@/lib/db";
import { env } from "@/lib/env";
import { clientIp, jsonError, sameOrigin } from "@/lib/http";
import { isLocale } from "@/lib/i18n/config";
import { canWriteHere } from "@/lib/location";
import { checkNewPasskey, checkPasskey, PASSKEY_COOKIE, PASSKEY_COOKIE_PATH, readTicket } from "@/lib/passkeys";
import { rateLimit } from "@/lib/rateLimit";
import { createSession } from "@/lib/session";

// Only the outer shape: the library checks everything inside.
const Body = z.object({
  mode: z.enum(["create", "use"]),
  locale: z.string().max(5),
  response: z.looseObject({
    id: z.string().min(1).max(1400),
    rawId: z.string().max(1400),
    type: z.literal("public-key"),
    response: z.looseObject({ clientDataJSON: z.string().max(10_000) }),
    clientExtensionResults: z.looseObject({}),
  }),
});

const DAY_MS = 24 * 60 * 60_000;

/** Second step: check what the device signed, then sign the writer in. */
export async function POST(request: NextRequest) {
  if (!(await sameOrigin())) return jsonError("forbidden", 403);
  if (!(await canWriteHere())) return jsonError("place_closed", 403);
  const parsed = Body.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return jsonError("passkey_failed", 400);
  const { mode, response } = parsed.data;
  const ip = await clientIp();
  if (!rateLimit(`passkey:check:ip:${ip}`, 30, 10 * 60_000)) return jsonError("rate_limited", 429);

  // Each challenge is for one try.
  const jar = await cookies();
  const challenge = await readTicket(jar.get(PASSKEY_COOKIE)?.value, mode);
  jar.delete({ name: PASSKEY_COOKIE, path: PASSKEY_COOKIE_PATH });
  if (!challenge) return jsonError("passkey_failed", 400);

  const site = { origin: request.nextUrl.origin, host: request.nextUrl.hostname };
  const store = getStore();

  if (mode === "create") {
    const passkey = await checkNewPasskey(response as unknown as RegistrationResponseJSON, challenge, site);
    if (!passkey) return jsonError("passkey_failed", 400);
    // The same limits as in the first step, for anyone who sends one challenge many times.
    if (!rateLimit(`passkey:made:ip:${ip}`, 20, 60 * 60_000)) return jsonError("rate_limited", 429);
    const today = await store.countPasskeyContributors(new Date(Date.now() - DAY_MS).toISOString());
    if (today >= env.maxNewPasskeysPerDay) return jsonError("passkey_limit", 429);
    const locale = isLocale(parsed.data.locale) ? parsed.data.locale : "en";
    await createSession(await store.createPasskeyContributor(passkey, locale));
    return NextResponse.json({ ok: true });
  }

  const passkey = await store.findPasskey(response.id);
  if (!passkey) return jsonError("passkey_unknown", 400);
  const counter = await checkPasskey(response as unknown as AuthenticationResponseJSON, passkey, challenge, site);
  if (counter === null) return jsonError("passkey_failed", 400);
  if (counter !== passkey.counter) await store.setPasskeyCounter(passkey.id, counter);
  await createSession(passkey.contributorId);
  return NextResponse.json({ ok: true });
}
