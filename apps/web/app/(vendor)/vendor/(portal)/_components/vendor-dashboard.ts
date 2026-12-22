import { VENDOR_LINEUP_STAGE_LABEL, type VendorLineupStage } from "@fa/shared";
import { formatPaise } from "@/lib/money";
import type { EarningsSummary } from "@/components/patterns/earnings-tiles";
import type { PayoutTotals, SubmissionCounts } from "./queries";

/** One KPI card of the vendor dashboard (spec PT-15): the number as text, one line under it and the page that lists it. */
export type DashboardKpi = {
  key: "submissions" | "selected" | "joined" | "payouts-due" | "payouts-paid";
  label: string;
  /** Undefined while the number loads: the card shows its skeleton. */
  value: string | undefined;
  /** The count behind a money card, or what will appear while the number is zero. */
  hint: string | undefined;
  href: string;
  tone: "primary" | "success" | "warning" | "info";
};

/** Lineups with the filter whose rows the card counts (T-2508). */
const lineupsHref = (stage: VendorLineupStage) => `/vendor/lineups?stage=${stage}`;

const plural = (n: number, noun: string) => `${n} ${noun}${n === 1 ? "" : "s"}`;

/**
 * The dashboard's KPI cards (T-2375, D-22375): Submissions, Selected and Joined from the submissions page's `counts`,
 * the last two the Lineups rows their links open (T-2508), and for the main login Payouts due from the payouts page's `earnings` (Due plus Overdue, so the
 * two pages agree; what is only expected is in the line under it, T-2507) and Payouts paid from its `totals`. Every number is the API's; a
 * zero says what will appear. A recruiter seat cannot read payouts (403), so it gets no payout card rather than a
 * guessed one. `undefined` counts or totals mean "still loading".
 */
export function kpiCards(counts: SubmissionCounts | undefined, totals: PayoutTotals | undefined, earnings: EarningsSummary | undefined, isMain: boolean): DashboardKpi[] {
  const count = (n: number | undefined, empty: string) => ({ value: n === undefined ? undefined : String(n), hint: n === 0 ? empty : undefined });
  const cards: DashboardKpi[] = [
    { key: "submissions", label: "Submissions", href: "/vendor/submissions", tone: "primary", value: counts && String(counts.total), hint: counts && (counts.total === 0 ? "Candidates you submit are counted here." : "All you added, put forward or not") },
    { key: "selected", label: VENDOR_LINEUP_STAGE_LABEL.SELECTED_OR_JOINED, href: lineupsHref("SELECTED_OR_JOINED"), tone: "info", ...count(counts?.selected, "Candidates a client selects are counted here.") },
    { key: "joined", label: VENDOR_LINEUP_STAGE_LABEL.JOINED, href: lineupsHref("JOINED"), tone: "success", ...count(counts?.joined, "Candidates who join are counted here.") },
  ];
  if (!isMain) return cards;
  const due = earnings && earnings.duePaise + earnings.overduePaise;
  const dueHint = !earnings ? undefined : earnings.expectedPaise > 0 ? `${formatPaise(earnings.expectedPaise)} more expected later` : due === 0 ? "Nothing is due yet." : undefined;
  const paidHint = !totals ? undefined : totals.paidCount > 0 ? `${plural(totals.paidCount, "payout")} paid in full` : totals.paidPaise === 0 ? "Payments made to you show here." : undefined;
  return [
    ...cards,
    { key: "payouts-due", label: "Payouts due", href: "/vendor/payouts", tone: "warning", value: due === undefined ? undefined : formatPaise(due), hint: dueHint },
    { key: "payouts-paid", label: "Payouts paid", href: "/vendor/payouts", tone: "success", value: totals && formatPaise(totals.paidPaise), hint: paidHint },
  ];
}
