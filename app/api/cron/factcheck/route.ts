import { timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";
import { getStore } from "@/lib/db";
import { env } from "@/lib/env";
import { getFactCheckAI } from "@/lib/factcheck/provider";
import { runFactCheck } from "@/lib/factcheck/run";

/*
 * Scheduled catch-up for the automatic fact check (see vercel.json). Runs the
 * checks that are still waiting: ones that failed, ones over the daily
 * per-person limit, and ones saved before an AI key was set.
 */

export const dynamic = "force-dynamic";
export const maxDuration = 300;

/** Stop starting new checks after this long, so a started check can finish. */
const START_BUDGET_MS = 150_000;
const BATCH = 10;

function authorized(request: Request): boolean {
  if (!env.cronSecret) return false;
  const given = Buffer.from(request.headers.get("authorization") ?? "");
  const expected = Buffer.from(`Bearer ${env.cronSecret}`);
  return given.length === expected.length && timingSafeEqual(given, expected);
}

export async function GET(request: Request) {
  if (!authorized(request)) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  if (!getFactCheckAI()) return NextResponse.json({ ran: 0, skipped: "not_configured" });

  const started = Date.now();
  let ran = 0;
  try {
    const jobs = await getStore().listChecksToRun(BATCH);
    for (const job of jobs) {
      if (Date.now() - started > START_BUDGET_MS) break;
      await runFactCheck(job.accountId, job.account, job.attempts);
      ran += 1;
    }
  } catch {
    console.error("cron/factcheck: could not list checks");
    return NextResponse.json({ error: "generic", ran }, { status: 500 });
  }
  return NextResponse.json({ ran });
}
