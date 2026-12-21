import { timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";
import { getStore } from "@/lib/db";
import { env } from "@/lib/env";
import { getFactCheckAI } from "@/lib/factcheck/provider";
import { moveStories, readSavedAccount } from "@/lib/stories/process";

/*
 * Scheduled catch-up (see vercel.json). First reads the accounts still
 * waiting: ones that failed, ones over the daily per-person limit, and ones
 * saved before an AI key was set. Then compares accounts not yet in a story,
 * and moves open stories forward: news checks that are due again, articles
 * still to be written.
 */

export const dynamic = "force-dynamic";
export const maxDuration = 300;

/** Stop starting new steps after this long, so a started one can finish. */
const READ_BUDGET_MS = 60_000;
const START_BUDGET_MS = 110_000;
const BATCH = 10;
const OPEN_STORIES = 30;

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
      if (Date.now() - started > READ_BUDGET_MS) break;
      await readSavedAccount(job.accountId, job.account, job.attempts);
      ran += 1;
    }
  } catch {
    console.error("cron/factcheck: could not list accounts");
    return NextResponse.json({ error: "generic", ran }, { status: 500 });
  }
  await moveStories({ deadline: started + START_BUDGET_MS, alsoOpen: OPEN_STORIES });
  return NextResponse.json({ ran });
}
