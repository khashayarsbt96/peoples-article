import { NextResponse, after } from "next/server";
import { z } from "zod";
import { getStoryStore } from "@/lib/db";
import { isEditor } from "@/lib/editors";
import { jsonError, sameOrigin } from "@/lib/http";
import { getSession } from "@/lib/session";
import { moveStory, settleStory } from "@/lib/stories/process";
import { takingDown } from "@/lib/stories/run";

/*
 * The owner's only decision on a story: take it down, or undo that. Taking it
 * down removes the story, or its entry on the Fake news page, and keeps it off
 * the site whatever the rules say. Putting it back does not publish it: it
 * only hands the story back to the rules (lib/stories/decide.ts).
 */

export const maxDuration = 300;
const START_BUDGET_MS = 110_000;

const DecisionRequest = z.object({ decision: z.enum(["take_down", "put_back"]) });

export async function POST(req: Request, { params }: RouteContext<"/api/editor/stories/[id]">) {
  if (!(await sameOrigin())) return jsonError("forbidden", 403);
  // Not found, as on the owner's pages: the address gives nothing away.
  if (!isEditor(await getSession())) return jsonError("not_found", 404);
  const parsed = DecisionRequest.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return jsonError("invalid_input", 400);

  const { id } = await params;
  const store = getStoryStore();
  try {
    const story = await store.getStory(id);
    if (!story) return jsonError("not_found", 404);

    if (parsed.data.decision === "take_down") {
      const off = takingDown(story, new Date().toISOString());
      await store.updateStory(id, { ...off, takenDown: true, status: "not_published", reasons: [] });
    } else if (story.takenDown) {
      await store.updateStory(id, { takenDown: false, status: "gathering" });
      await settleStory(id);
      // A news check or an article that is due takes minutes.
      const deadline = Date.now() + START_BUDGET_MS;
      after(() => moveStory(id, deadline));
    }
    return NextResponse.json({ ok: true });
  } catch {
    console.error("editor: could not save decision");
    return jsonError("generic", 500);
  }
}
