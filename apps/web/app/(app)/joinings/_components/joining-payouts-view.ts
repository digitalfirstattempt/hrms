import { INCENTIVE_STATUS_LABEL, VENDOR_PAYOUT_STATUS_LABEL } from "@fa/shared";
import type { components } from "@/lib/api/schema";
import { formatBusinessDate } from "@/lib/datetime";
import { IN_MONTHLY_SLAB, expectedText } from "@/lib/expected-incentive";
import { formatPaise } from "@/lib/money";

export type JoiningPayouts = components["schemas"]["JoiningPayoutsResponse"];
type ClientFee = components["schemas"]["JoiningClientFee"];
type VendorPayout = components["schemas"]["JoiningVendorPayout"];

/** Where the client fee came from, as the billing-due list words it (T-1797). */
const FEE_BASIS_LABEL: Record<NonNullable<ClientFee["basis"]>, string> = {
  JD_PERCENT: "JD percent",
  JD_SLAB: "JD salary slab",
  JD_FLAT: "JD fee",
  SOURCING: "Sourcing fee",
  CLIENT_PERCENT: "Client percent",
  CLIENT_SLAB: "Client CTC slab",
  CLIENT_MILESTONE: "Client fee, all milestones",
  CLIENT: "Client fee",
  INVOICE: "As invoiced",
};

const FEE_MISSING_LABEL: Record<NonNullable<ClientFee["missing"]>, string> = {
  OFFERED_CTC: "Needs the offered CTC",
  MONTHLY_TAKE_HOME: "Needs the monthly take-home",
};

/** The client fee line: the amount (never a zero for a fee that is not worked out), or why there is none. */
export function clientFeeView(fee: ClientFee): { amount: string; detail: string } {
  if (fee.amountPaise === null) {
    return { amount: "Not priced yet", detail: fee.missing ? FEE_MISSING_LABEL[fee.missing] : "No fee on the JD or client" };
  }
  // A billed fee is the one on the invoice, so no rate applies to it any more (T-2522).
  if (fee.basis === "INVOICE") return { amount: formatPaise(fee.amountPaise), detail: FEE_BASIS_LABEL.INVOICE };
  const basis = fee.basis ? FEE_BASIS_LABEL[fee.basis] : "";
  const source = fee.fromSnapshot ? "rate at joining" : "current rate";
  return { amount: formatPaise(fee.amountPaise), detail: basis ? `${basis}, ${source}` : source };
}

/** The vendor payout line: the amount owed and its state, else "No vendor" or "No payout yet". */
export function vendorPayoutView(payout: VendorPayout | null, hasVendor: boolean): { amount: string; detail: string } {
  if (!payout) return hasVendor ? { amount: "No payout yet", detail: "Raised when the candidate joins" } : { amount: "No vendor", detail: "Own sourcing" };
  const status = VENDOR_PAYOUT_STATUS_LABEL[payout.status];
  const left = payout.status === "PAID" || payout.status === "CANCELLED" ? status : `${status}, ${formatPaise(payout.outstandingPaise)} to pay`;
  return { amount: formatPaise(payout.amountPaise), detail: `${payout.vendor.name} · ${left}` };
}

/** One incentive's state: Held wins over the status, as a held one can be neither approved nor paid (T-1748). */
export function incentiveStatusLabel(incentive: { status: keyof typeof INCENTIVE_STATUS_LABEL; held: boolean }): string {
  return incentive.held ? `${INCENTIVE_STATUS_LABEL[incentive.status]}, held` : INCENTIVE_STATUS_LABEL[incentive.status];
}

/** One line of the Incentive row: an amount (or a label in its place) and what it is. */
export type IncentiveLine = { key: string; amount: string; detail: string | null };

/**
 * The incentives of a joining in words: the raised ones, then those expected and not raised yet (T-2514a, D-22514) with
 * their due day, never added together. As on Lineups and Joinings, "In monthly slab" takes the place of a fee not set
 * yet, and shows only when nothing has an amount; with nothing at all it is "Not raised yet".
 */
export function incentiveLines(payouts: Pick<JoiningPayouts, "incentives" | "expected" | "inMonthlySlab">): IncentiveLine[] {
  const raised = payouts.incentives.map((i) => ({
    key: i.id,
    amount: formatPaise(i.amountPaise),
    detail: `${i.recipient.name} · ${incentiveStatusLabel(i)} · due ${formatBusinessDate(i.dueOn)}`,
  }));
  if (payouts.inMonthlySlab && raised.length === 0 && payouts.expected.every((line) => line.amountPaise === null)) {
    return [{ key: "slab", amount: IN_MONTHLY_SLAB, detail: "Paid per month, not per candidate" }];
  }
  const expected = payouts.expected.map((line, index) => {
    const { amount, due } = expectedText(line);
    return { key: `expected-${index}`, amount, detail: `${line.recipient.name} · ${due}${line.dueOn ? ` (${formatBusinessDate(line.dueOn)})` : ""}` };
  });
  const lines = [...raised, ...expected];
  return lines.length > 0 ? lines : [{ key: "none", amount: "Not raised yet", detail: null }];
}

/** Which lines the caller's response carries: a key the API left out is never shown, not even as empty. */
export function payoutLines(payouts: JoiningPayouts): { clientFee: boolean; vendorPayout: boolean } {
  return { clientFee: "clientFee" in payouts && payouts.clientFee !== undefined, vendorPayout: "vendorPayout" in payouts && payouts.vendorPayout !== undefined };
}
