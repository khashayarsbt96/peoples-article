import { NextResponse } from "next/server";
import { PolishRequest } from "@/lib/accountInput";
import { newNumbers } from "@/lib/factGuard";
import { clientIp, jsonError, sameOrigin } from "@/lib/http";
import { canWriteHere } from "@/lib/location";
import { polishAccount } from "@/lib/polish";
import { rateLimit } from "@/lib/rateLimit";
import { getSession } from "@/lib/session";

export async function POST(request: Request) {
  if (!(await sameOrigin())) return jsonError("forbidden", 403);
  if (!(await canWriteHere())) return jsonError("place_closed", 403);
  const contributorId = await getSession();
  if (!contributorId) return jsonError("unauthorized", 401);
  if (!rateLimit(`polish:${contributorId}`, 20, 60 * 60_000)) return jsonError("rate_limited", 429);
  // One person can have many passkeys, so there is a limit per connection too.
  if (!rateLimit(`polish:ip:${await clientIp()}`, 60, 60 * 60_000)) return jsonError("rate_limited", 429);

  const parsed = PolishRequest.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return jsonError("invalid_input", 400);

  const result = await polishAccount({
    text: parsed.data.text,
    uiLocale: parsed.data.locale,
    approxPlace: parsed.data.approxPlace,
    eventDate: parsed.data.eventDate,
  });
  if (!result.ok) {
    const status = result.reason === "not_configured" ? 503 : result.reason === "refused" ? 422 : 502;
    return jsonError(result.reason === "error" ? "generic" : result.reason, status);
  }

  const draftText = `${result.draft.title}\n${result.draft.body}`;
  return NextResponse.json({
    draft: result.draft,
    demo: result.demo ?? false,
    newNumbers: newNumbers(parsed.data.text, draftText),
  });
}
