import { NextResponse } from "next/server";
import { z } from "zod";
import { requireSecret } from "@/lib/env";
import { clientIp, jsonError, sameOrigin } from "@/lib/http";
import { isLocale } from "@/lib/i18n/config";
import { canWriteHere } from "@/lib/location";
import { sendOtp } from "@/lib/otp";
import { hashPhone, normalizePhone } from "@/lib/phone";
import { rateLimit } from "@/lib/rateLimit";

const Body = z.object({ phone: z.string().max(40), locale: z.string().max(5) });

export async function POST(request: Request) {
  if (!(await sameOrigin())) return jsonError("forbidden", 403);
  if (!(await canWriteHere())) return jsonError("place_closed", 403);
  const parsed = Body.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return jsonError("invalid_phone", 400);

  const phone = normalizePhone(parsed.data.phone);
  if (!phone) return jsonError("invalid_phone", 400);

  const phoneKey = hashPhone(phone, requireSecret("phoneHashPepper"));
  const ip = await clientIp();
  if (!rateLimit(`send:phone:${phoneKey}`, 3, 10 * 60_000) || !rateLimit(`send:ip:${ip}`, 10, 10 * 60_000)) {
    return jsonError("rate_limited", 429);
  }

  const locale = isLocale(parsed.data.locale) ? parsed.data.locale : "en";
  const result = await sendOtp(phone, locale);
  if (result === "not_configured") return jsonError("not_configured", 503);
  if (result !== "ok") return jsonError("generic", 502);
  return NextResponse.json({ ok: true });
}
