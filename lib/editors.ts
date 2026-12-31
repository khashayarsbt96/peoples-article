import "server-only";
import { env } from "./env";

/**
 * Editors see every claim, verdict and source of the automatic fact check.
 * Writers only see a plain status (see lib/factcheck/writerStatus.ts), so the
 * check can't be used to tune a story until it passes.
 *
 * On the demo link everyone signed in is an editor: its data is made up and
 * kept in memory only.
 */
export function isEditor(contributorId: string | null): boolean {
  if (!contributorId) return false;
  if (env.demoMode) return true;
  return env.editorIds.includes(contributorId.toLowerCase());
}
