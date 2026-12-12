import { STAGE_LABEL, VENDOR_PAYOUT_STATUS_LABEL, isMonth } from "@fa/shared";
import { currentMonthInIndia, formatBusinessDate, formatDateTimeWithYear, mondayOf, shiftDay, todayInIndia } from "@/lib/datetime";
import { formatPaise } from "@/lib/money";
import { listParamsUrl } from "@/lib/list-params";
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
 * stay, the status filter and the page reset. The month cards set `?month=` so the list total equals the card.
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

/** The ten cells of one row of the Joined tab (T-2361), as text; a missing value is a dash. */
export type JoinedRow = {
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
};

/**
 * One confirmed joining as the Joined tab's columns (T-2361). The API leaves `payoutStatus` out for a role that may not
 * read vendor payouts (D-22361): a dash; null means the joining has no payout.
 */
export function joinedRow(joining: Joining): JoinedRow {
  const { submission, vendor, recruiter, replacementDays, joinedConfirmation } = joining;
  return {
    candidate: submission.candidate.name,
    client: submission.requirement.client.name,
    jd: submission.requirement.title,
    source: vendor ? `Vendor ${vendor.name} · Recruiter ${recruiter.name}` : `Recruiter ${recruiter.name}`,
    joiningDate: formatBusinessDate(joining.joiningDate),
    employeeCode: joining.employeeCode ?? "—",
    ctc: joining.annualCtcPaise === null ? "—" : formatPaise(joining.annualCtcPaise),
    replacementPeriod: replacementDays === null ? "—" : `${replacementDays} ${replacementDays === 1 ? "day" : "days"}`,
    payoutStatus: joining.payoutStatus === undefined ? "—" : joining.payoutStatus === null ? "No payout" : VENDOR_PAYOUT_STATUS_LABEL[joining.payoutStatus],
    confirmation: joinedConfirmation ? `${joinedConfirmation.by.name}, ${formatDateTimeWithYear(joinedConfirmation.at)}` : "—",
  };
}

/** The ten cells of one row of the Dropped tab (T-2362), as text; a missing value is a dash. */
export type DroppedRow = {
  candidate: string;
  client: string;
  jd: string;
  source: string;
  dropDate: string;
  dropReason: string;
  previousStage: string;
  when: string;
  replacementRequired: string;
  payoutHold: string;
};

/**
 * One dropped placement as the Dropped tab's columns (T-2362, D-22362). `replacementRequired` is null when the caller
 * may not read the replacement period and no case exists: a dash. The API leaves `payoutHold` out for a role that may
 * not read vendor payouts: a dash.
 */
export function droppedRow(joining: Joining): DroppedRow {
  const { submission, vendor, recruiter, previousStage, replacementRequired, payoutHold } = joining;
  const held = payoutHold ? [payoutHold.vendorPayoutHeld ? "Vendor payout" : null, payoutHold.incentiveHeld ? "Incentive" : null].filter((h) => h !== null) : [];
  return {
    candidate: submission.candidate.name,
    client: submission.requirement.client.name,
    jd: submission.requirement.title,
    source: vendor ? `Vendor ${vendor.name} · Recruiter ${recruiter.name}` : `Recruiter ${recruiter.name}`,
    dropDate: joining.droppedOn === null ? "—" : formatBusinessDate(joining.droppedOn),
    dropReason: joining.dropReason ?? "—",
    previousStage: previousStage === null ? "—" : STAGE_LABEL[previousStage],
    when: joining.droppedAfterJoining ? "After joining" : "Before joining",
    replacementRequired: replacementRequired === null ? "—" : replacementRequired ? "Yes" : "No",
    payoutHold: !payoutHold ? "—" : held.length === 0 ? "Not held" : `${held.join(" and ")} held${payoutHold.reason ? `: ${payoutHold.reason}` : ""}`,
  };
}
