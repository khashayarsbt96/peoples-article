import { createHmac } from "node:crypto";

/**
 * Normalise a phone number to E.164 (+ followed by 8 to 15 digits).
 * Returns null when it cannot be a valid international number.
 * Foreign and virtual numbers are allowed on purpose.
 */
export function normalizePhone(input: string): string | null {
  const trimmed = input.trim().replace(/^00/, "+");
  if (!trimmed.startsWith("+")) return null;
  // Convert Persian and Arabic-Indic digits so people can type on their own keyboard.
  const westernised = trimmed.replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06f0))
    .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660));
  const digits = westernised.slice(1).replace(/[\s\-().]/g, "");
  if (!/^[1-9]\d{7,14}$/.test(digits)) return null;
  return `+${digits}`;
}

/**
 * Keyed hash of a normalised phone number. The pepper lives only in server
 * settings, never in the database, so a database leak alone cannot be
 * brute-forced back to phone numbers. The raw number is never stored.
 */
export function hashPhone(e164: string, pepper: string): string {
  return createHmac("sha256", pepper).update(e164).digest("hex");
}
