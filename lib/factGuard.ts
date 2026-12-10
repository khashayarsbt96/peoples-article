import { toWesternDigits } from "./digits";

/**
 * A cheap, deterministic second line of defence behind the "never add facts"
 * instruction: list numbers that appear in the AI draft but nowhere in the
 * writer's original text. The writer is asked to double-check them.
 *
 * Whole numbers are compared (10:30 is one number, not 10 and 30), so a part
 * of a time or date never vouches for an unrelated count. Persian and
 * Arabic-Indic digits are converted first, and thousands separators dropped.
 */
function numbers(text: string): Set<string> {
  const found = toWesternDigits(text).match(/\d+(?:[.,:/]\d+)*/g) ?? [];
  return new Set(found.map((n) => n.replace(/,(?=\d{3}\b)/g, "")));
}

export function newNumbers(original: string, draft: string): string[] {
  const before = numbers(original);
  return [...numbers(draft)].filter((n) => !before.has(n));
}
