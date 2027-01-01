import { newNumbers } from "../factGuard";
import type { AiResult, StructuredModel } from "../factcheck/ai";
import { locales, type Locale } from "../i18n/config";
import { PRIVATE_PEOPLE_SYSTEM, type TextFaults } from "./prompts";
import { PrivatePeopleSchema } from "./types";

/*
 * The last look at a text before readers see it. No person approves it, so the
 * AI that wrote it is not trusted to judge itself: numbers are compared by
 * code, and names are looked for by a second AI that sees only the text.
 */

type InAll = Record<Locale, string>;

export async function findFaults(
  parts: InAll[],
  facts: string,
  reviewer: StructuredModel,
  /** What the writing AI said about its own text. */
  own: { namesPrivatePerson: boolean; unsupportedHarm: boolean },
): Promise<AiResult<TextFaults | null>> {
  const inLanguage = (l: Locale) => parts.map((p) => p[l]).join("\n");
  const numbers = [...new Set(locales.flatMap((l) => newNumbers(facts, inLanguage(l))))];

  const reviewed = await reviewer.generate({
    schema: PrivatePeopleSchema,
    system: PRIVATE_PEOPLE_SYSTEM,
    prompt: `<text>\n${locales.map(inLanguage).join("\n\n")}\n</text>`,
    effort: "medium",
  });
  // Without this answer the text can't be published, so the caller stops here.
  if (!reviewed.ok) return reviewed;
  const people = [...reviewed.value.private_people];
  if (people.length === 0 && own.namesPrivatePerson) people.push("a private person");

  const clean = numbers.length === 0 && people.length === 0 && !own.unsupportedHarm;
  return { ok: true, value: clean ? null : { numbers, people, harm: own.unsupportedHarm } };
}
