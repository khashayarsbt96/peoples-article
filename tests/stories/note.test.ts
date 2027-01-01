import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import StoryPage from "@/app/[lang]/stories/[id]/page";
import { MemoryStore } from "@/lib/db";
import type { VerdictResult } from "@/lib/factcheck/types";
import { getDictionary } from "@/lib/i18n";
import { locales } from "@/lib/i18n/config";
import { addExamples } from "@/lib/stories/example";

const memory = new MemoryStore();
addExamples(memory);
vi.mock("@/lib/session", () => ({ getSession: async () => null }));
vi.mock("@/lib/db", async (original) => ({
  ...(await original<typeof import("@/lib/db")>()),
  getStoryStore: () => memory.stories,
}));

it("never says the accounts were checked against news sources when no outlet has reported the event", async () => {
  const [story] = await memory.stories.listPublished(1);
  const page = async (lang: string, result: VerdictResult) => {
    const check = { ...story.check!, outside: { ...story.check!.outside, result } };
    await memory.stories.updateStory(story.id, { check });
    const props = { params: Promise.resolve({ lang, id: story.id }), searchParams: Promise.resolve({}) };
    return renderToStaticMarkup(await StoryPage(props));
  };
  for (const lang of locales) {
    const { note, noteNoNews } = getDictionary(lang).published;
    for (const result of ["confirmed", "partial"] as const) {
      expect(await page(lang, result)).toContain(note);
    }
    const html = await page(lang, "no_coverage");
    expect(html).toContain(noteNoNews);
    expect(html).not.toContain(note);
  }
});
