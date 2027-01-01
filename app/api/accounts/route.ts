import { NextResponse, after } from "next/server";
import { SaveRequest } from "@/lib/accountInput";
import { getStore } from "@/lib/db";
import { env } from "@/lib/env";
import { jsonError, sameOrigin } from "@/lib/http";
import { canWriteHere } from "@/lib/location";
import { rateLimit } from "@/lib/rateLimit";
import { getSession } from "@/lib/session";
import { moveStories, readSavedAccount } from "@/lib/stories/process";

// Reading, comparing and publishing run after the response is sent, within this limit.
export const maxDuration = 300;

/** Start no new AI step after this long: a news check can take three minutes. */
const START_BUDGET_MS = 110_000;

/** Accounts read right away per person per day; the rest wait for the scheduled job. Each one costs money. */
const READS_PER_DAY = 10;
const DAY_MS = 24 * 60 * 60_000;

/**
 * Passkeys are free to make, so a limit per person does not stop one person
 * with many of them. Their accounts share one daily limit, counted in the
 * database, where every server sees it. If the count fails, the account waits.
 */
async function withinPasskeyLimit(contributorId: string): Promise<boolean> {
  try {
    const store = getStore();
    if (!(await store.isPasskeyContributor(contributorId))) return true;
    return (await store.countPasskeyAccounts(new Date(Date.now() - DAY_MS).toISOString())) <= env.maxPasskeyReadsPerDay;
  } catch {
    console.error("accounts: could not check the passkey limit");
    return false;
  }
}

export async function POST(request: Request) {
  if (!(await sameOrigin())) return jsonError("forbidden", 403);
  if (!(await canWriteHere())) return jsonError("place_closed", 403);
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
    console.error("accounts: could not queue the account");
  }

  // In the background: read the account, compare it with others about the same
  // event, and move that story forward. Claims come from the writer's original
  // text, not the polished draft, so the polish can never add facts to what
  // gets compared. If this run is skipped or fails, the record stays pending
  // or failed and the scheduled job picks it up.
  if (rateLimit(`read:${contributorId}`, READS_PER_DAY, DAY_MS) && (await withinPasskeyLimit(contributorId))) {
    const account = {
      contributorId,
      text: d.text,
      approxPlace: d.approxPlace,
      eventDate: d.eventDate,
      submittedAt: new Date().toISOString().slice(0, 10),
    };
    const deadline = Date.now() + START_BUDGET_MS;
    after(async () => {
      await readSavedAccount(accountId, account);
      await moveStories({ deadline });
    });
  }

  return NextResponse.json({ ok: true, id: accountId });
}
