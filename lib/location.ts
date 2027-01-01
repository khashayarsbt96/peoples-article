import "server-only";
import { headers } from "next/headers";
import { isProduction } from "./env";

/*
 * Where people may write from. The rule is about where someone is now, not
 * their nationality or phone number.
 *
 * Claude may not be given text from people who are in a country missing from
 * Anthropic's list: https://www.anthropic.com/legal/supported-regions (policy
 * of November 12, 2026, read on January 1, 2027). Check that list again before
 * changing this one. Sending the text through a server elsewhere doesn't help,
 * so sign-in and every route that takes a writer's text ask canWriteHere()
 * first. Reading the site is open to everyone.
 *
 * The form names the same places, in write.place in lib/i18n: change both.
 * README, "Where writers can be", says what it takes to open Iran.
 */
const CLOSED = new Set([
  "IR", // Iran: postponed on January 1, 2027, not dropped
  "AF", // Afghanistan
  "BY", // Belarus
  "CN", // China, with Hong Kong and Macao
  "HK",
  "MO",
  "CU", // Cuba
  "EH", // Western Sahara
  "KP", // North Korea
  "MM", // Myanmar
  "RU", // Russia
  "SY", // Syria
  "VE", // Venezuela
  "XK", // Kosovo
  "YE", // Yemen
]);

/** Crimea, Sevastopol, Donetsk, Kherson, Luhansk and Zaporizhzhia (ISO 3166-2:UA). */
const CLOSED_IN_UKRAINE = new Set(["43", "40", "14", "65", "09", "23"]);

/** When the place is not known, the answer is no. */
export function isOpenTo(country: string | null, region: string | null): boolean {
  if (!country || !/^[A-Z]{2}$/.test(country)) return false;
  if (country === "UA") return region !== null && !CLOSED_IN_UKRAINE.has(region);
  return !CLOSED.has(country);
}

/**
 * Whether the person making this request can sign in and send an account.
 * Vercel works the country out from the connection. We look at it here and
 * never store or log it. On a developer's own computer nobody sets it.
 */
export async function canWriteHere(): Promise<boolean> {
  const h = await headers();
  const country = h.get("x-vercel-ip-country");
  if (country === null && !isProduction) return true;
  return isOpenTo(country, h.get("x-vercel-ip-country-region"));
}
