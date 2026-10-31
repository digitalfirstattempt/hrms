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

/** A channel's success rate as on Reports ("33.3%"); a dash when there were no submissions. */
export function formatPercent(value: number | null): string {
  return value === null ? "—" : `${value.toFixed(1)}%`;
}
