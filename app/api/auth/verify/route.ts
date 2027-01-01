import { NextResponse } from "next/server";
import { z } from "zod";
import { getStore } from "@/lib/db";
import { requireSecret } from "@/lib/env";
import { clientIp, jsonError, sameOrigin } from "@/lib/http";
import { isLocale } from "@/lib/i18n/config";
import { canWriteHere } from "@/lib/location";
import { checkOtp } from "@/lib/otp";
import { hashPhone, normalizePhone } from "@/lib/phone";
import { rateLimit } from "@/lib/rateLimit";
import { createSession } from "@/lib/session";

const Body = z.object({
  phone: z.string().max(40),
  code: z.string().regex(/^\d{4,10}$/),
  locale: z.string().max(5),
});

export async function POST(request: Request) {
  if (!(await sameOrigin())) return jsonError("forbidden", 403);
  if (!(await canWriteHere())) return jsonError("place_closed", 403);
  const parsed = Body.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return jsonError("invalid_code", 400);

  const phone = normalizePhone(parsed.data.phone);
  if (!phone) return jsonError("invalid_phone", 400);

  const phoneHash = hashPhone(phone, requireSecret("phoneHashPepper"));
  const ip = await clientIp();
  if (!rateLimit(`check:phone:${phoneHash}`, 5, 10 * 60_000) || !rateLimit(`check:ip:${ip}`, 20, 10 * 60_000)) {
    return jsonError("rate_limited", 429);
  }

  const result = await checkOtp(phone, parsed.data.code);
  if (result === "not_configured") return jsonError("not_configured", 503);
  if (result !== "ok") return jsonError("invalid_code", 400);

  // From here on only the hash is used. The raw number is dropped with the request.
  const locale = isLocale(parsed.data.locale) ? parsed.data.locale : "en";
  const contributorId = await getStore().upsertContributor(phoneHash, locale);
  await createSession(contributorId);
  return NextResponse.json({ ok: true });
}
