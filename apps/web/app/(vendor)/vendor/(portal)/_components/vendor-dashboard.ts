import { formatPaise } from "@/lib/money";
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

const plural = (n: number, noun: string) => `${n} ${noun}${n === 1 ? "" : "s"}`;

/**
 * The dashboard's KPI cards (T-2375, D-22375): Submissions, Selected and Joined from the submissions page's `counts`,
 * and for the main login Payouts due and Payouts paid from the payouts page's `totals`. Every number is the API's; a
 * zero says what will appear. A recruiter seat cannot read payouts (403), so it gets no payout card rather than a
 * guessed one. `undefined` counts or totals mean "still loading".
 */
export function kpiCards(counts: SubmissionCounts | undefined, totals: PayoutTotals | undefined, isMain: boolean): DashboardKpi[] {
  const count = (n: number | undefined, empty: string) => ({ value: n === undefined ? undefined : String(n), hint: n === 0 ? empty : undefined });
  const cards: DashboardKpi[] = [
    { key: "submissions", label: "Submissions", href: "/vendor/submissions", tone: "primary", ...count(counts?.total, "Candidates you submit are counted here.") },
    { key: "selected", label: "Selected", href: "/vendor/submissions", tone: "info", ...count(counts?.selected, "Candidates a client selects are counted here.") },
    { key: "joined", label: "Joined", href: "/vendor/submissions", tone: "success", ...count(counts?.joined, "Candidates who join are counted here.") },
  ];
  if (!isMain) return cards;
  const money = (paise: number | undefined, n: number | undefined, empty: string) => ({
    value: paise === undefined ? undefined : formatPaise(paise),
    hint: n === undefined || paise === undefined ? undefined : n > 0 ? plural(n, "payout") : paise === 0 ? empty : undefined,
  });
  return [
    ...cards,
    { key: "payouts-due", label: "Payouts due", href: "/vendor/payouts", tone: "warning", ...money(totals?.duePaise, totals?.dueCount, "Nothing is due yet.") },
    { key: "payouts-paid", label: "Payouts paid", href: "/vendor/payouts", tone: "success", ...money(totals?.paidPaise, totals?.paidCount, "Payments made to you show here.") },
  ];
}
