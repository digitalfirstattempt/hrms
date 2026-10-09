const INR = new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR" });
const DAY = new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
const MOMENT = new Intl.DateTimeFormat("en-IN", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Kolkata" });

/** Integer paise as rupees, "₹450.50". The division is display-only; money is never stored as a float. */
export function formatPaise(paise: number) {
  return INR.format(paise / 100);
}

/**
 * A rupee amount typed by the user ("450", "450.5", "1,200.50") as integer paise, or `null` when it
 * is not a valid amount. Parsed from the digits, not through a float.
 */
export function rupeesToPaise(input: string): number | null {
  // Commas are only allowed between digits ("1,200", "1,20,000"), never leading, trailing or doubled.
  const match = /^(\d+(?:,\d+)*)(?:\.(\d{1,2}))?$/.exec(input.trim());
  if (!match) return null;
  const [, rupees = "0", fraction = ""] = match;
  return Number(rupees.replaceAll(",", "")) * 100 + Number(fraction.padEnd(2, "0"));
}

/** `YYYY-MM-DD` business date as "9 Oct 2026". It has no time, so it is read as UTC. */
export function formatDay(value: string) {
  return DAY.format(new Date(`${value}T00:00:00Z`));
}

/** A UTC timestamp in India time, "9 Oct 2026, 12:30 pm". */
export function formatMoment(value: string) {
  return MOMENT.format(new Date(value));
}

/** `YYYY-MM` as the first and last day of that month, for the list's `from` / `to`. */
export function monthRange(month: string): { from: string; to: string } | null {
  const match = /^(\d{4})-(\d{2})$/.exec(month);
  if (!match) return null;
  const year = Number(match[1]);
  const index = Number(match[2]);
  if (index < 1 || index > 12) return null;
  const lastDay = new Date(Date.UTC(year, index, 0)).getUTCDate();
  return { from: `${month}-01`, to: `${month}-${String(lastDay).padStart(2, "0")}` };
}

/** Human code, "EXP-0001". */
export function expenseCode(code: number) {
  return `EXP-${String(code).padStart(4, "0")}`;
}
