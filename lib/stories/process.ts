import "server-only";
import { MAX_CHECK_ATTEMPTS, getStore, getStoryStore } from "../db";
import { env } from "../env";
import { readAccount, type AccountToCheck } from "../factcheck/pipeline";
import { getFactCheckAI } from "../factcheck/provider";
import { advanceStory, placeWaiting } from "./run";

/*
 * What happens after an account is saved: the AI reads it, it is compared with
 * other accounts of the same event, and its story moves forward, up to being
 * checked against the news and published. Nothing here throws; whatever fails
 * is recorded or left waiting for the next account or the scheduled job.
 */

/** Read one saved account and store what it says. */
export async function readSavedAccount(accountId: string, account: AccountToCheck, previousAttempts = 0): Promise<void> {
  const store = getStore();
  try {
    const ai = getFactCheckAI();
    if (!ai) {
      await store.saveCheck(accountId, { status: "not_configured", attempts: previousAttempts });
      return;
    }
    const read = await readAccount(account, ai.reader);
    if (read.ok) {
      await store.saveCheck(accountId, {
        status: "done",
        attempts: previousAttempts + 1,
        provider: read.value.provider,
        report: read.value,
      });
    } else {
      await store.saveCheck(accountId, {
        status: "failed",
        // A refusal will not change on retry; an error might.
        attempts: read.reason === "refused" ? MAX_CHECK_ATTEMPTS : previousAttempts + 1,
        provider: ai.reader.name,
        error: `read:${read.reason}`,
      });
    }
  } catch {
    console.error("stories: reading an account failed");
    await store
      .saveCheck(accountId, { status: "failed", attempts: previousAttempts + 1, error: "read:error" })
      .catch(() => console.error("stories: could not record failure"));
  }
}

/** Compare waiting accounts and move the stories they join forward. */
export async function moveStories(options: { deadline: number; alsoOpen?: number }): Promise<void> {
  const ai = getFactCheckAI();
  if (!ai) return;
  const store = getStoryStore();
  let ids: string[] = [];
  try {
    ids = [...(await placeWaiting(store, ai.reader, { deadline: options.deadline }))];
    if (options.alsoOpen) ids = [...new Set([...ids, ...(await store.listOpen(options.alsoOpen))])];
  } catch {
    console.error("stories: comparing accounts failed");
  }
  for (const id of ids) await moveStory(id, options.deadline);
}

/** Apply the rules to a story with what is known now, without starting any AI work. Quick. */
export async function settleStory(id: string): Promise<void> {
  await advanceStory(id, getStoryStore(), null, { maxChecksPerDay: 0 });
}

/** Move one story forward as far as it can go now. */
export async function moveStory(id: string, deadline: number): Promise<void> {
  try {
    await advanceStory(id, getStoryStore(), getFactCheckAI(), { deadline, maxChecksPerDay: env.maxNewsChecksPerDay });
  } catch {
    console.error("stories: moving a story forward failed");
  }
}
