import { describe, expect, it } from "vitest";
import { newNumbers } from "@/lib/factGuard";

describe("newNumbers", () => {
  it("flags numbers the draft invented", () => {
    expect(newNumbers("Soldiers came at night.", "Around 30 soldiers came at 2:00.")).toEqual(["30", "2:00"]);
  });
  it("does not flag numbers that were in the original", () => {
    expect(newNumbers("About 200 people at 5 pm", "Around 200 people gathered at 5 p.m.")).toEqual([]);
  });
  it("treats Persian digits as the same number", () => {
    expect(newNumbers("حدود ۲۰۰ نفر", "About 200 people")).toEqual([]);
    expect(newNumbers("About 200 people", "حدود ۲۰۰ نفر")).toEqual([]);
  });
});
