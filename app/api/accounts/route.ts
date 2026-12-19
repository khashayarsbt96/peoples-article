import { NextResponse, after } from "next/server";
import { SaveRequest } from "@/lib/accountInput";
import { getStore } from "@/lib/db";
import { env } from "@/lib/env";
import { runFactCheck } from "@/lib/factcheck/run";
import { jsonError, sameOrigin } from "@/lib/http";
import { rateLimit } from "@/lib/rateLimit";
import { getSession } from "@/lib/session";

// The automatic fact check runs after the response is sent, within this limit.
export const maxDuration = 300;

/** Automatic checks per person per day; the rest wait for the scheduled job. Each check costs money. */
const CHECKS_PER_DAY = 10;

export async function POST(request: Request) {
  if (!(await sameOrigin())) return jsonError("forbidden", 403);
  const contributorId = await getSession();
  if (!contributorId) return jsonError("unauthorized", 401);
  if (!rateLimit(`save:${contributorId}`, 20, 60 * 60_000)) return jsonError("rate_limited", 429);

  const parsed = SaveRequest.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return jsonError("invalid_input", 400);
  const d = parsed.data;

  const store = getStore();
  let accountId: string;
  try {
    accountId = await store.saveAccount({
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

  try {
    // Recorded first, so the scheduled job finds it even if the run below dies.
    await store.saveCheck(accountId, { status: "pending", attempts: 0 });
  } catch {
    console.error("accounts: could not queue fact check");
  }

  // Fact-check the account in the background. Claims come from the writer's
  // original text, not the polished draft, so the polish can never add facts
  // to what gets checked. If this run is skipped or fails, the record stays
  // pending or failed and the scheduled job picks it up.
  // On the demo link the writing screen runs the check itself and shows the
  // result (app/api/factcheck/preview), so it isn't run twice.
  if (!env.demoMode && rateLimit(`factcheck:${contributorId}`, CHECKS_PER_DAY, 24 * 60 * 60_000)) {
    const account = {
      contributorId,
      text: d.text,
      approxPlace: d.approxPlace,
      eventDate: d.eventDate,
      submittedAt: new Date().toISOString().slice(0, 10),
    };
    after(() => runFactCheck(accountId, account));
  }

  return NextResponse.json({ ok: true, id: accountId });
}
