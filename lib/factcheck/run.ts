import "server-only";
import { MAX_CHECK_ATTEMPTS, getStore } from "../db";
import { checkAccount, type AccountToCheck } from "./pipeline";
import { getFactCheckAI } from "./provider";

/**
 * Run the automatic fact check for one saved account and store the result.
 * Never throws: a failure is recorded so the scheduled job can retry it.
 */
export async function runFactCheck(accountId: string, account: AccountToCheck, previousAttempts = 0): Promise<void> {
  const store = getStore();
  try {
    const ai = getFactCheckAI();
    if (!ai) {
      await store.saveCheck(accountId, { status: "not_configured", attempts: previousAttempts });
      return;
    }

    const outcome = await checkAccount(account, ai);
    if (outcome.ok) {
      await store.saveCheck(accountId, {
        status: "done",
        attempts: previousAttempts + 1,
        provider: outcome.report.provider,
        report: outcome.report,
      });
    } else {
      await store.saveCheck(accountId, {
        status: "failed",
        // A refusal will not change on retry; an error might.
        attempts: outcome.reason === "refused" ? MAX_CHECK_ATTEMPTS : previousAttempts + 1,
        provider: ai.model.name,
        error: `${outcome.stage}:${outcome.reason}`,
      });
    }
  } catch {
    console.error("factcheck: run failed");
    await store
      .saveCheck(accountId, { status: "failed", attempts: previousAttempts + 1, error: "run:error" })
      .catch(() => console.error("factcheck: could not record failure"));
  }
}
