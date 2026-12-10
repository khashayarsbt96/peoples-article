import { NextResponse } from "next/server";
import { SaveRequest } from "@/lib/accountInput";
import { getStore } from "@/lib/db";
import { jsonError, sameOrigin } from "@/lib/http";
import { rateLimit } from "@/lib/rateLimit";
import { getSession } from "@/lib/session";

export async function POST(request: Request) {
  if (!(await sameOrigin())) return jsonError("forbidden", 403);
  const contributorId = await getSession();
  if (!contributorId) return jsonError("unauthorized", 401);
  if (!rateLimit(`save:${contributorId}`, 20, 60 * 60_000)) return jsonError("rate_limited", 429);

  const parsed = SaveRequest.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return jsonError("invalid_input", 400);
  const d = parsed.data;

  try {
    await getStore().saveAccount({
      contributorId,
      uiLocale: d.locale,
      country: d.country,
      approxPlace: d.approxPlace,
      eventDate: d.eventDate,
      rawText: d.text,
      approvedTitle: d.approvedTitle,
      approvedText: d.approvedText,
      polishedByAi: d.polishedByAi,
    });
  } catch {
    console.error("accounts: save failed");
    return jsonError("generic", 500);
  }
  return NextResponse.json({ ok: true });
}
