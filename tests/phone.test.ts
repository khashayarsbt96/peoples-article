import { describe, expect, it } from "vitest";
import { hashPhone, normalizePhone } from "@/lib/phone";

describe("normalizePhone", () => {
  it("accepts Israeli and Iranian numbers with spaces and dashes", () => {
    expect(normalizePhone("+972 50-123-4567")).toBe("+972501234567");
    expect(normalizePhone("+98 (912) 345 6789")).toBe("+989123456789");
  });
  it("accepts a 00 international prefix and Persian digits", () => {
    expect(normalizePhone("0098 912 345 6789")).toBe("+989123456789");
    expect(normalizePhone("+۹۸۹۱۲۳۴۵۶۷۸۹")).toBe("+989123456789");
    expect(normalizePhone("۰۰۹۸۹۱۲۳۴۵۶۷۸۹")).toBe("+989123456789");
  });
  it("rejects numbers without a country code or with letters", () => {
    expect(normalizePhone("0501234567")).toBeNull();
    expect(normalizePhone("+97250abc4567")).toBeNull();
    expect(normalizePhone("+123")).toBeNull();
  });
});

describe("hashPhone", () => {
  it("is stable, hex, and depends on the pepper", () => {
    const a = hashPhone("+972501234567", "pepper-one");
    expect(a).toMatch(/^[0-9a-f]{64}$/);
    expect(hashPhone("+972501234567", "pepper-one")).toBe(a);
    expect(hashPhone("+972501234567", "pepper-two")).not.toBe(a);
    expect(a).not.toContain("972501234567");
  });
});
