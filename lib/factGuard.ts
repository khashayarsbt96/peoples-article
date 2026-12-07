/**
 * A cheap, deterministic second line of defence behind the "never add facts"
 * instruction: list numbers that appear in the AI draft but nowhere in the
 * writer's original text. The writer is asked to double-check them.
 *
 * Persian (۰-۹) and Arabic-Indic (٠-٩) digits are converted first, so a number
 * the model rewrote into another script is not flagged by mistake.
 */
function toWesternDigits(text: string): string {
  return text
    .replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06f0))
    .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660));
}

function numbers(text: string): Set<string> {
  const found = toWesternDigits(text).match(/\d+(?:[.,:/]\d+)*/g) ?? [];
  return new Set(found.map((n) => n.replace(/,(?=\d{3}\b)/g, "")));
}

export function newNumbers(original: string, draft: string): string[] {
  const before = numbers(original);
  const beforeDigits = new Set([...before].flatMap((n) => n.split(/[.,:/]/)));
  return [...numbers(draft)].filter(
    (n) => !before.has(n) && !n.split(/[.,:/]/).every((part) => beforeDigits.has(part)),
  );
}
