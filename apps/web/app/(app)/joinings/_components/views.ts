import { VENDOR_PAYOUT_STATUS_LABEL, canAccess, canWriteInvoices, findNavItem, isMonth, type JoiningStatus, type Role, type Stage } from "@fa/shared";
import { clientFeeHint } from "@/lib/client-fee-hint";
import { createInvoiceHref, invoiceHref } from "@/lib/invoice-links";
import { currentMonthInIndia, formatBusinessDate, formatDateTimeWithYear, mondayOf, shiftDay, todayInIndia } from "@/lib/datetime";
import { recruiterPayoutText } from "@/lib/expected-incentive";
import { formatPaise } from "@/lib/money";
import { listParamsUrl } from "@/lib/list-params";
import { isUuid } from "@/lib/uuid";
import type { Joining, JoiningCounts } from "./queries";

export const JOINING_VIEWS = ["pending", "month", "today", "tomorrow", "week", "joined", "dropped", "replacements"] as const;
export type JoiningView = (typeof JOINING_VIEWS)[number];

/**
 * The `GET /joinings` filter: one month, one day as `from` = `to`, every dropped placement before or after joining
 * (T-2362, D-22362),
 * every joining still Pending, due for the onboarding person's follow-up (T-2157, FLOW-037), or every confirmed joining
 * (T-2361: at Joined now; Selected is not Joined), optionally of one month (T-2434, from the "Joined this month" card;
 * T-2463: the dropped view too, from the "Not joined / Dropped" card).
 */
export type JoiningsFilter =
  | { month: string }
  | { from: string; to: string }
  | { dropped: true; month?: string }
  | { status: "SCHEDULED" }
  | { joined: true; month?: string };

/** The view in `?view=`; anything else is the month view. */
export function joiningView(value: string | null): JoiningView {
  return JOINING_VIEWS.find((v) => v === value) ?? "month";
}

/**
 * The filter for a view (T-767): Today and Tomorrow are one India day, read when called, so a
 * joining dated tomorrow moves to Today at India midnight; This week is the India week, Monday to Sunday (T-2463);
 * the month view takes `?month=` or this month.
 */
export function joiningsFilter(view: JoiningView, queryMonth: string): JoiningsFilter {
  // Dropped stays all-time unless the URL names a valid month (the KPI card links with `?month=`, T-2463, D-22463).
  if (view === "dropped") return isMonth(queryMonth) ? { dropped: true, month: queryMonth } : { dropped: true };
  if (view === "pending") return { status: "SCHEDULED" };
  // Joined stays all-time unless the URL names a valid month (the KPI card links with `?month=`, T-2434, D-22434).
  if (view === "joined") return isMonth(queryMonth) ? { joined: true, month: queryMonth } : { joined: true };
  // The replacements tab reads its own list; the joinings query is switched off there.
  if (view === "month") return { month: isMonth(queryMonth) ? queryMonth : currentMonthInIndia() };
  if (view === "week") {
    const monday = mondayOf(todayInIndia());
    return { from: monday, to: shiftDay(monday, 6) };
  }
  const day = shiftDay(todayInIndia(), view === "tomorrow" ? 1 : 0);
  return { from: day, to: day };
}

/** The client in `?clientId=` (T-2562): anything but an id is no filter, so a broken link still lists. */
export function clientFilter(value: string | null): string | undefined {
  return value !== null && isUuid(value) ? value : undefined;
}

/** The query of `GET /joinings` for the page: the view's filter, then each filter that is set. */
export type JoiningsQuery = JoiningsFilter & { status?: JoiningStatus; billed?: boolean; clientId?: string; page: number; pageSize: number };

/** `billed` is `billedQuery` of the filter; a filter that is not set is left out. The view's own `status` wins. */
export function joiningsQuery({
  filter,
  status,
  billed,
  clientId,
  page,
  pageSize,
}: {
  filter: JoiningsFilter;
  status: JoiningStatus | null;
  billed: boolean | null;
  clientId: string | undefined;
  page: number;
  pageSize: number;
}): JoiningsQuery {
  return { ...(status ? { status } : {}), ...filter, ...(billed === null ? {} : { billed }), ...(clientId ? { clientId } : {}), page, pageSize };
}

/**
 * The cards of the KPI strip (T-2434, CH-39; T-2463), in order; each but the ratio is the count of one list view.
 * `notJoinedOrDropped` is the month's not joined plus dropped, the Dropped tab of that month.
 */
export const JOINING_KPIS = ["today", "thisWeek", "pending", "joinedThisMonth", "notJoinedOrDropped", "joiningRatio"] as const;
export type JoiningKpi = (typeof JOINING_KPIS)[number];

/** A card's number now and in the period before (`null`: no change line), from `GET /joinings/counts` (T-2463). */
export function joiningKpiValue(kpi: JoiningKpi, counts: JoiningCounts): { current: number | null; previous: number | null } {
  const { previous } = counts;
  switch (kpi) {
    case "today":
      return { current: counts.today, previous: null };
    case "thisWeek":
      return { current: counts.thisWeek, previous: previous.thisWeek };
    case "pending":
      return { current: counts.pending, previous: null };
    case "joinedThisMonth":
      return { current: counts.joinedThisMonth, previous: previous.joinedThisMonth };
    case "notJoinedOrDropped":
      return {
        current: counts.notJoinedThisMonth + counts.droppedThisMonth,
        previous: previous.notJoinedThisMonth + previous.droppedThisMonth,
      };
    case "joiningRatio":
      return { current: counts.joiningRatio, previous: null };
  }
}

/**
 * The list view a KPI card links to (T-2434, T-2463): Today, This week, Due for joining, Joined of `month`, Dropped of
 * `month` (not joined and dropped are both at Dropped), and the ratio to the Joined view of `month`. Other URL keys
 * stay (the client too, T-2562: the cards count it), the status filter and the page reset. The month cards set `?month=` so the list total equals the card.
 */
export function joiningsKpiHref(kpi: JoiningKpi, search: URLSearchParams, month: string, pathname = "/joinings"): string {
  switch (kpi) {
    case "today":
      return listParamsUrl(pathname, search, { view: "today", status: null, page: null });
    case "thisWeek":
      return listParamsUrl(pathname, search, { view: "week", status: null, page: null });
    case "pending":
      return listParamsUrl(pathname, search, { view: "pending", status: null, page: null });
    case "joinedThisMonth":
    case "joiningRatio":
      return listParamsUrl(pathname, search, { view: "joined", month, status: null, page: null });
    case "notJoinedOrDropped":
      return listParamsUrl(pathname, search, { view: "dropped", month, status: null, page: null });
  }
}

/** The deadline of an open replacement case in words, from the API's `daysLeft` (negative once past). */
export function replacementDaysLabel(daysLeft: number): string {
  if (daysLeft < 0) return `Overdue by ${-daysLeft} ${-daysLeft === 1 ? "day" : "days"}`;
  if (daysLeft === 0) return "Due today";
  return `${daysLeft} ${daysLeft === 1 ? "day" : "days"} left`;
}

/** Whose candidate a placement is: its vendor, if any, and recruiter. On a dropped one, who owes the replacement (T-2506). */
export function sourceLabel({ vendor, recruiter }: { vendor: { name: string } | null; recruiter: { name: string } }): string {
  return vendor ? `Vendor ${vendor.name} · Recruiter ${recruiter.name}` : `Recruiter ${recruiter.name}`;
}

/** The sheet cells every Joinings tab shows (T-2361, T-2506; the last working day T-2464), as text; a missing value is a dash. */
export type JoinedRow = {
  /** The Date column, the same day as on Lineups (T-2515, D-22515). */
  date: string;
  lastWorkingDay: string;
  candidate: string;
  client: string;
  jd: string;
  source: string;
  joiningDate: string;
  employeeCode: string;
  ctc: string;
  replacementPeriod: string;
  payoutStatus: string;
  confirmation: string;
  /** The joiner's number (T-2482); a dash when the API leaves it out for the caller's role. */
  phone: string;
  location: string;
  referenceRemark: string;
  /** The vendor's own remark (T-2480), its own column next to the reference remark (T-2484). */
  vendorRemark: string;
  managerRemark: string;
};

/**
 * One joining as the sheet's columns (T-2361). The API leaves `payoutStatus` out for a role that may not
 * read vendor payouts (D-22361): a dash; null means the joining has no payout.
 */
export function joinedRow(joining: Joining): JoinedRow {
  const { submission, replacementDays, joinedConfirmation } = joining;
  return {
    date: formatBusinessDate(joining.lineupDate),
    candidate: submission.candidate.name,
    client: submission.requirement.client.name,
    jd: submission.requirement.title,
    source: sourceLabel(joining),
    joiningDate: formatBusinessDate(joining.joiningDate),
    lastWorkingDay: formatBusinessDate(joining.lastWorkingDay),
    employeeCode: joining.employeeCode ?? "—",
    ctc: joining.annualCtcPaise === null ? "—" : formatPaise(joining.annualCtcPaise),
    replacementPeriod: replacementDays === null ? "—" : `${replacementDays} ${replacementDays === 1 ? "day" : "days"}`,
    payoutStatus: joining.payoutStatus === undefined ? "—" : joining.payoutStatus === null ? "No payout" : VENDOR_PAYOUT_STATUS_LABEL[joining.payoutStatus],
    confirmation: joinedConfirmation ? `${joinedConfirmation.by.name}, ${formatDateTimeWithYear(joinedConfirmation.at)}` : "—",
    phone: joining.candidatePhone ?? "—",
    location: joining.candidateLocation ?? "—",
    referenceRemark: joining.referenceRemark ?? "—",
    vendorRemark: joining.vendorRemark?.trim() ? joining.vendorRemark : "—",
    managerRemark: joining.managerRemark ?? "—",
  };
}

/**
 * Whether a tab shows the Number and Location columns (T-2482, D-22482): the API sends `candidatePhone` only
 * to the roles that open Lineups, so a page with the key on any row has them; a missing key is never shown as empty.
 */
export function showsJoinerContact(items: readonly Joining[]): boolean {
  return items.some((j) => j.candidatePhone !== undefined);
}

/**
 * The drop cells the Dropped tab adds to the sheet columns of `joinedRow` (T-2362, T-2506), as text; a missing value is
 * a dash.
 */
export type DroppedRow = {
  dropDate: string;
  dropReason: string;
  previousStage: string;
  when: string;
  replacementRequired: string;
  payoutHold: string;
};

/**
 * The drop columns of one dropped placement (T-2362, D-22362). `replacementRequired` is null when the caller
 * may not read the replacement period and no case exists: a dash. The API leaves `payoutHold` out for a role that may
 * not read vendor payouts: a dash. `stageLabel` is the agency's name of a stage (`useStageName`, T-2508).
 */
export function droppedRow(joining: Joining, stageLabel: (stage: Stage) => string): DroppedRow {
  const { previousStage, replacementRequired, payoutHold } = joining;
  const held = payoutHold ? [payoutHold.vendorPayoutHeld ? "Vendor payout" : null, payoutHold.incentiveHeld ? "Incentive" : null].filter((h) => h !== null) : [];
  return {
    dropDate: joining.droppedOn === null ? "—" : formatBusinessDate(joining.droppedOn),
    dropReason: joining.dropReason ?? "—",
    previousStage: previousStage === null ? "—" : stageLabel(previousStage),
    when: joining.droppedAfterJoining ? "After joining" : "Before joining",
    replacementRequired: replacementRequired === null ? "—" : replacementRequired ? "Yes" : "No",
    payoutHold: !payoutHold ? "—" : held.length === 0 ? "Not held" : `${held.join(" and ")} held${payoutHold.reason ? `: ${payoutHold.reason}` : ""}`,
  };
}

/** The Billed filter in `?billed=` (T-2464): billed or not billed; anything else is both. */
export const BILLED_FILTERS = ["billed", "unbilled"] as const;
export type BilledFilter = (typeof BILLED_FILTERS)[number];

export function billedFilter(value: string | null): BilledFilter | null {
  return BILLED_FILTERS.find((f) => f === value) ?? null;
}

/** The `billed` query of `GET /joinings` for the filter: true, false, or left out (null). */
export function billedQuery(filter: BilledFilter | null): boolean | null {
  return filter === null ? null : filter === "billed";
}

/** Whether this role opens the invoices module (Owner, Manager, Accounts): the Billed badge links there (T-2464). */
export function opensInvoices(role: Role): boolean {
  const item = findNavItem("invoices", role);
  return item !== undefined && canAccess(role, item);
}

/**
 * The invoice cell of a joining (T-2464, T-2515): View invoice when billed, Raise invoice once the placement is in the
 * raise list, and before that the day it gets there (`later`, no link).
 */
export type InvoiceAction = { kind: "view" | "raise"; label: string; href: string } | { kind: "later"; label: string };

/**
 * View invoice for a billed placement, to a role that opens invoices. For one on no invoice, to a role that raises
 * invoices (`canWriteInvoices`): Raise invoice, opening the raise sheet with it ticked, from the day the API says it is
 * in that list (`billableOn`: joined, or or a drop whose fee is owed, T-2515), else "Billable from <day>".
 * Null when the API says it is not billable. The API decides again.
 */
export function invoiceAction(joining: Joining, role: Role, today: string = todayInIndia()): InvoiceAction | null {
  if (joining.billing) {
    return opensInvoices(role) ? { kind: "view", label: "View invoice", href: invoiceHref(joining.billing.invoiceId) } : null;
  }
  if (!joining.billableOn || !canWriteInvoices(role)) return null;
  if (joining.billableOn > today) return { kind: "later", label: `Billable from ${formatBusinessDate(joining.billableOn)}` };
  return { kind: "raise", label: "Raise invoice", href: createInvoiceHref({ submissionId: joining.submission.id, candidate: joining.submission.candidate }) };
}

/** The money cells of a row (T-2464), as text: null when the API left `amounts` out for the role. */
export type JoinedAmounts = {
  clientFee: string;
  /** Why the filter total leaves the fee out (`clientFeeHint`, T-2508); null when it counts. */
  clientFeeHint: string | null;
  vendor: string;
  /** The raised amount, else "Expected ₹…", "In monthly slab" or a dash (`recruiterPayoutText`, T-2514). */
  recruiter: string;
  /** When an expected amount falls due and what else is still expected, also beside a raised one; null for neither. */
  recruiterHint: string | null;
  paymentDays: string;
};

export function joinedAmounts(joining: Joining): JoinedAmounts | null {
  const { amounts } = joining;
  if (!amounts) return null;
  const money = (paise: number | null) => (paise === null ? "—" : formatPaise(paise));
  const days = amounts.paymentTermsDays;
  const recruiter = recruiterPayoutText({ ...amounts, raisedPaise: amounts.incentivePaise });
  return {
    clientFee: money(amounts.clientFeePaise),
    clientFeeHint: clientFeeHint({ billable: joining.billable, clientFeePaise: amounts.clientFeePaise, stage: joining.submission.stage }),
    vendor: money(amounts.vendorPayoutPaise),
    recruiter: recruiter.text,
    recruiterHint: [recruiter.expectedDue, recruiter.more].filter((part) => part !== null).join(" · ") || null,
    paymentDays: `${days} ${days === 1 ? "day" : "days"}`,
  };
}

/**
 * The terms line of the joining sheet (T-2464): the replacement period and the payment days the invoice is due after,
 * each only when the API sends it to the role; null when neither is known.
 */
export function joiningTermsLine(joining: Joining): string | null {
  const days = (n: number) => `${n} ${n === 1 ? "day" : "days"}`;
  const parts = [
    joining.replacementDays === null ? null : `Replacement period ${days(joining.replacementDays)}`,
    joining.amounts?.paymentTermsDays == null ? null : `Payment due ${days(joining.amounts.paymentTermsDays)} after the invoice`,
  ].filter((p) => p !== null);
  return parts.length === 0 ? null : parts.join(" · ");
}
