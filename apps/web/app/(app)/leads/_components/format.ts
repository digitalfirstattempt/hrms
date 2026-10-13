import { MAX_EXPERIENCE_MONTHS, roundedYears } from "@/lib/experience";

/**
 * Typed years ("2.5", "0", "") as whole months: `null` for empty, `undefined` when it isn't a
 * number from 0 to 50 years.
 */
export function experienceInputToMonths(text: string): number | null | undefined {
  const value = text.trim();
  if (value === "") return null;
  if (!/^\d+(\.\d+)?$/.test(value)) return undefined;
  const months = Math.round(Number(value) * 12);
  return months <= MAX_EXPERIENCE_MONTHS ? months : undefined;
}

/** Whole months as the years input value; two decimals so every month count reads back the same. */
export function monthsToExperienceInput(months: number | null) {
  return months === null ? "" : roundedYears(months, 2);
}
