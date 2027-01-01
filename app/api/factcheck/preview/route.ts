import { NextResponse } from "next/server";
import { z } from "zod";
import { PolishRequest } from "@/lib/accountInput";
import { getStore } from "@/lib/db";
import { env } from "@/lib/env";
import { checkAccount } from "@/lib/factcheck/pipeline";
import type { FactCheckReport } from "@/lib/factcheck/types";
import { getFactCheckAI } from "@/lib/factcheck/provider";
import { jsonError, sameOrigin } from "@/lib/http";
import { canWriteHere } from "@/lib/location";
import { rateLimit } from "@/lib/rateLimit";
import { getSession } from "@/lib/session";

/*
 * Demo link only: run the automatic fact check while the writer waits and
 * send back the full report, so the result can be tried out in the app. On
 * the real site this route does not exist (404): there the check runs in the
 * background and only the owner sees the details.
 *
 * The demo keeps accounts in memory only, and the next request may reach a
 * server that never saw this one, so the writer's text is sent again here
 * rather than looked up. If the account is in this server's memory, the
 * result is stored with it too, for the "Your accounts" and Manage pages.
 */

// A check takes one to three minutes with Claude.
export const maxDuration = 300;

const PreviewRequest = PolishRequest.pick({ text: true, approxPlace: true, eventDate: true, placeConfirmed: true }).extend({
  accountId: z.string().uuid().nullable().optional(),
});

/** Each check costs money, so the demo link has its own small limits. */
const PER_PERSON_PER_HOUR = 5;
const PER_SERVER_PER_DAY = 30;

export async function POST(request: Request) {
  if (!env.demoMode) return jsonError("not_found", 404);
  if (!(await sameOrigin())) return jsonError("forbidden", 403);
  if (!(await canWriteHere())) return jsonError("place_closed", 403);
  const contributorId = await getSession();
  if (!contributorId) return jsonError("unauthorized", 401);

  const parsed = PreviewRequest.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return jsonError("invalid_input", 400);

  const ai = getFactCheckAI();
  if (!ai) return jsonError("not_configured", 503);

  if (!rateLimit(`factcheck-demo:${contributorId}`, PER_PERSON_PER_HOUR, 60 * 60_000)) {
    return jsonError("rate_limited", 429);
  }
  if (!rateLimit("factcheck-demo:all", PER_SERVER_PER_DAY, 24 * 60 * 60_000)) {
    return jsonError("rate_limited", 429);
  }

  try {
    const outcome = await checkAccount(
      {
        contributorId,
        text: parsed.data.text,
        approxPlace: parsed.data.approxPlace,
        eventDate: parsed.data.eventDate,
        submittedAt: new Date().toISOString().slice(0, 10),
      },
      ai,
    );
    if (!outcome.ok) {
      return jsonError(outcome.reason === "refused" ? "refused" : "generic", outcome.reason === "refused" ? 422 : 502);
    }
    if (parsed.data.accountId) await keepResult(parsed.data.accountId, contributorId, outcome.report);
    return NextResponse.json({ report: outcome.report });
  } catch {
    console.error("factcheck preview: run failed");
    return jsonError("generic", 500);
  }
}

async function keepResult(accountId: string, contributorId: string, report: FactCheckReport) {
  try {
    const store = getStore();
    const account = await store.getForEditor(accountId);
    if (account?.contributorId !== contributorId) return;
    await store.saveCheck(accountId, { status: "done", attempts: 1, provider: report.provider, report });
  } catch {
    console.error("factcheck preview: could not keep result");
  }
}
