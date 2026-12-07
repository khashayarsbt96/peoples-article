import { describe, expect, it } from "vitest";
import en from "@/lib/i18n/en";
import fa from "@/lib/i18n/fa";
import he from "@/lib/i18n/he";
import { negotiateLocale } from "@/lib/i18n/config";

function keys(obj: object, prefix = ""): string[] {
  return Object.entries(obj).flatMap(([k, v]) =>
    v && typeof v === "object" ? keys(v, `${prefix}${k}.`) : [`${prefix}${k}`],
  );
}

describe("dictionaries", () => {
  it("have the same keys and no empty strings", () => {
    for (const dict of [fa, he]) {
      expect(keys(dict).sort()).toEqual(keys(en).sort());
      for (const k of keys(dict)) {
        const value = k.split(".").reduce<any>((o, p) => o[p], dict);
        expect(value, k).not.toBe("");
      }
    }
  });
});

describe("negotiateLocale", () => {
  it("picks Persian and Hebrew from browser headers", () => {
    expect(negotiateLocale("fa-IR,fa;q=0.9,en;q=0.8")).toBe("fa");
    expect(negotiateLocale("he-IL,he;q=0.9")).toBe("he");
    expect(negotiateLocale("iw")).toBe("he");
    expect(negotiateLocale("de-DE,en;q=0.5")).toBe("en");
    expect(negotiateLocale(null)).toBe("en");
  });
});
