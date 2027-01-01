import { z } from "zod";
import { locales, pilotCountries } from "./i18n/config";

export const MAX_ACCOUNT_CHARS = 10_000;
export const MIN_ACCOUNT_CHARS = 40;

const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .transform((v) => (v === "" ? null : v))
    .nullable()
    .optional()
    .transform((v) => v ?? null);

export const PolishRequest = z.object({
  text: z.string().trim().min(MIN_ACCOUNT_CHARS).max(MAX_ACCOUNT_CHARS),
  locale: z.enum(locales),
  approxPlace: optionalText(120),
  eventDate: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .nullable()
    .optional()
    .or(z.literal("").transform(() => null))
    .transform((v) => v ?? null),
  /** The writer ticked that they are not in a place we can't take accounts from (lib/location.ts). */
  placeConfirmed: z.literal(true),
});

export const SaveRequest = PolishRequest.extend({
  country: z
    .enum(pilotCountries)
    .nullable()
    .optional()
    .or(z.literal("").transform(() => null))
    .transform((v) => v ?? null),
  approvedTitle: optionalText(300),
  approvedText: z.string().trim().min(1).max(MAX_ACCOUNT_CHARS * 2),
  polishedByAi: z.boolean(),
});
