import { INCENTIVE_STATUS_LABEL, VENDOR_PAYOUT_STATUS_LABEL } from "@fa/shared";
import type { components } from "@/lib/api/schema";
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

/** The incentive heading note: "Not raised yet" until the raise sweep writes one the caller may read. */
export function incentiveStateLabel(payouts: Pick<JoiningPayouts, "incentiveState">): string | null {
  return payouts.incentiveState === "NOT_RAISED" ? "Not raised yet" : null;
}

/** Which lines the caller's response carries: a key the API left out is never shown, not even as empty. */
export function payoutLines(payouts: JoiningPayouts): { clientFee: boolean; vendorPayout: boolean } {
  return { clientFee: "clientFee" in payouts && payouts.clientFee !== undefined, vendorPayout: "vendorPayout" in payouts && payouts.vendorPayout !== undefined };
}
