import { NextResponse, after } from "next/server";
import { z } from "zod";
import { getStoryStore } from "@/lib/db";
import { isEditor } from "@/lib/editors";
import { jsonError, sameOrigin } from "@/lib/http";
import { getSession } from "@/lib/session";
import { canPublish } from "@/lib/stories/decide";
import { moveStory } from "@/lib/stories/process";

/*
 * An editor's decision on a story: publish it, or keep it off the site (which
 * also takes a live story down). Publishing still goes through the news check
 * and the article; if either is missing it runs now, in the background.
 */

export const maxDuration = 300;
const START_BUDGET_MS = 110_000;

const DecisionRequest = z.object({ decision: z.enum(["publish", "reject"]) });

export async function POST(request: Request, { params }: RouteContext<"/api/editor/stories/[id]">) {
  if (!(await sameOrigin())) return jsonError("forbidden", 403);
  // Not found, as on the editor pages: the address gives nothing away.
  if (!isEditor(await getSession())) return jsonError("not_found", 404);
  const parsed = DecisionRequest.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return jsonError("invalid_input", 400);

  const { id } = await params;
  const store = getStoryStore();
  try {
    const story = await store.getStory(id);
    if (!story) return jsonError("not_found", 404);

    if (parsed.data.decision === "reject") {
      await store.updateStory(id, {
        editorDecision: "reject",
        status: "not_published",
        reasons: [],
        publishedAt: null,
        log: story.publishedAt ? [...story.log, { at: new Date().toISOString(), kind: "taken_down" }] : story.log,
      });
      return NextResponse.json({ ok: true });
    }

    if (!canPublish(story)) return jsonError("too_few_accounts", 409);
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
