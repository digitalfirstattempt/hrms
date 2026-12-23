import type { components } from "@/lib/api/schema";
import { formatPaise } from "@/lib/money";

type JoiningPage = components["schemas"]["JoiningPage"];

/** What `joiningTotalsText` says when the filter matches too many joinings to total (T-2484): never a partial sum. */
export const MONEY_TOTAL_CAPPED = "Too many joinings to total the money. Narrow the filter.";

/** One figure of the totals strip: its label and the amount as rupees. */
export type MoneyTotalItem = { label: string; value: string };

/**
 * The Joinings totals strip (T-2484, D-22484, Book1 JOINING "total payout amount for manager"): the client fee, vendor
 * payout and recruiter payout of every billable joining of the filter, for the roles the API sends them to (Owner,
 * Managers, Accounts). The capped sentence when the API had too many joinings to total; null when it sent neither
 * (every other role). The recruiter payout counts raised incentives
 * only: a row that says Expected is not in it (T-2514). A total of 0 is shown as ₹0, a real amount.
 */
export function joiningTotalsText(
  page: Pick<JoiningPage, "clientFeeTotalPaise" | "vendorPayoutTotalPaise" | "recruiterPayoutTotalPaise" | "moneyTotalCapped">,
): { capped: string } | { items: MoneyTotalItem[] } | null {
  if (page.moneyTotalCapped === true) return { capped: MONEY_TOTAL_CAPPED };
  if (page.clientFeeTotalPaise === undefined) return null;
  return {
    items: [
      { label: "Client fee (billable only)", value: formatPaise(page.clientFeeTotalPaise) },
      { label: "Vendor payout", value: formatPaise(page.vendorPayoutTotalPaise ?? 0) },
      { label: "Recruiter payout (raised only)", value: formatPaise(page.recruiterPayoutTotalPaise ?? 0) },
    ],
  };
}
