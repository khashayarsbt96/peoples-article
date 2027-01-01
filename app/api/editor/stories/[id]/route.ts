import { NextResponse, after } from "next/server";
import { z } from "zod";
import { getStoryStore } from "@/lib/db";
import { isEditor } from "@/lib/editors";
import { jsonError, sameOrigin } from "@/lib/http";
import { getSession } from "@/lib/session";
import { canPublish } from "@/lib/stories/decide";
import { canListFalse } from "@/lib/stories/falseReport";
import { moveStory } from "@/lib/stories/process";
import type { StoryPatch } from "@/lib/stories/store";

/*
 * An editor's decision on a story: publish it, or keep it off the site (which
 * also takes a live story down). Publishing still goes through the news check
 * and the article; if either is missing it runs now, in the background.
 * When the news contradicts the story, the editor can also list its claim on
 * the Fake news page, which keeps the story itself off the site, or unlist it.
 */

export const maxDuration = 300;
const START_BUDGET_MS = 110_000;

const DecisionRequest = z.discriminatedUnion("decision", [
  z.object({ decision: z.enum(["publish", "reject", "unlist_false"]) }),
  // `text` is the writtenAt of the text the editor read, so they never list one they haven't seen.
  z.object({ decision: z.literal("list_false"), text: z.string() }),
]);

export async function POST(req: Request, { params }: RouteContext<"/api/editor/stories/[id]">) {
  if (!(await sameOrigin())) return jsonError("forbidden", 403);
  // Not found, as on the editor pages: the address gives nothing away.
  if (!isEditor(await getSession())) return jsonError("not_found", 404);
  const parsed = DecisionRequest.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return jsonError("invalid_input", 400);

  const { id } = await params;
  const store = getStoryStore();
  try {
    const story = await store.getStory(id);
    if (!story) return jsonError("not_found", 404);

    const input = parsed.data;
    const { check } = story;
    const falseReport = check?.falseReport;
    /** Saves nothing if a newer news check has come in: it has no text yet, so nothing is listed then. */
    const setListed = async (listedAt: string | null, patch: StoryPatch = {}) =>
      check && falseReport
        ? store.updateStory(id, { ...patch, check: { ...check, falseReport: { ...falseReport, listedAt } } }, { ifCheckedAt: check.checkedAt })
        : false;

    if (input.decision === "unlist_false") {
      await setListed(null);
      return NextResponse.json({ ok: true });
    }

    if (input.decision === "reject" || input.decision === "list_false") {
      const now = new Date().toISOString();
      const offTheSite: StoryPatch = {
        editorDecision: "reject",
        status: "not_published",
        reasons: [],
        publishedAt: null,
        log: story.publishedAt ? [...story.log, { at: now, kind: "taken_down" }] : story.log,
      };
      if (input.decision === "list_false") {
        const asRead = canListFalse(story) && falseReport?.writtenAt === input.text;
        if (!asRead || !(await setListed(now, offTheSite))) return jsonError("not_false", 409);
      } else {
        await store.updateStory(id, offTheSite);
      }
      return NextResponse.json({ ok: true });
    }

    if (!canPublish(story)) return jsonError("too_few_accounts", 409);
    // A story can't be on the site and on the Fake news page.
    await setListed(null);
    await store.updateStory(id, {
      editorDecision: "publish",
      // An editor's yes is worth another try at a check that kept failing.
      ...(story.check ? {} : { checksRun: 0, checkState: "none" as const }),
    });
    const deadline = Date.now() + START_BUDGET_MS;
    if (story.check && story.article) await moveStory(id, deadline);
    else after(() => moveStory(id, deadline));
    return NextResponse.json({ ok: true });
  } catch {
    console.error("editor: could not save decision");
    return jsonError("generic", 500);
  }
}
