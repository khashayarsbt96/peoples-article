export const locales = ["en", "fa", "he"] as const;
export type Locale = (typeof locales)[number];
export const defaultLocale: Locale = "en";

export const localeInfo: Record<Locale, { name: string; dir: "ltr" | "rtl" }> = {
  en: { name: "English", dir: "ltr" },
  fa: { name: "فارسی", dir: "rtl" },
  he: { name: "עברית", dir: "rtl" },
};

export function isLocale(value: string): value is Locale {
  return (locales as readonly string[]).includes(value);
}

/** Pick the best supported locale from an Accept-Language header. */
export function negotiateLocale(acceptLanguage: string | null): Locale {
  if (!acceptLanguage) return defaultLocale;
  const ranked = acceptLanguage
    .split(",")
    .map((part) => {
      const [tag, ...params] = part.trim().split(";");
      const q = params.find((p) => p.trim().startsWith("q="));
      return { tag: tag.toLowerCase(), q: q ? Number(q.trim().slice(2)) || 0 : 1 };
    })
    .sort((a, b) => b.q - a.q);
  for (const { tag } of ranked) {
    const base = tag.split("-")[0];
    // "iw" is the legacy code for Hebrew, "pes" / "prs" are Persian variants.
    const mapped = base === "iw" ? "he" : base === "pes" || base === "prs" ? "fa" : base;
    if (isLocale(mapped)) return mapped;
  }
  return defaultLocale;
}

/** Countries the database and the stories know by name. ISO 3166-1 alpha-2. */
export type PilotCountry = "IL" | "IR";
/**
 * Countries the pilot is open for now, which a writer can choose on the form.
 * Iran was postponed on January 1, 2027: see "Where writers can be" in README.
 */
export const pilotCountries = ["IL"] as const satisfies readonly PilotCountry[];
