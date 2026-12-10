import "server-only";
import type { Locale } from "./config";
import type { Dictionary } from "./en";
import en from "./en";
import fa from "./fa";
import he from "./he";

const dictionaries: Record<Locale, Dictionary> = { en, fa, he };

export function getDictionary(locale: Locale): Dictionary {
  return dictionaries[locale];
}

export type { Dictionary };
