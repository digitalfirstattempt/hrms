import {
  LINEUP_LABEL_FILTERS,
  LINEUP_LABEL_FILTER_LABEL,
  LINEUP_STAGES,
  POST_INTERVIEW_STATUSES,
  canSeeLineupMoney,
  canWriteManagerRemark,
  isLineupNotInterested,
  isRejectionOvertaken,
  postInterviewStatusesFor,
  type PostInterviewStatus,
  type Role,
} from "@fa/shared";
import type { components, operations } from "@/lib/api/schema";
import { requirementCode } from "@/lib/codes";
import { dueText, formatBusinessDate, formatInterviewWhen, notDueText } from "@/lib/datetime";
import { formatPaise } from "@/lib/money";

export type LineupRow = components["schemas"]["LineupRow"];
export type LineupPage = components["schemas"]["LineupPage"];
type LineupsQuery = NonNullable<operations["SubmissionsController_lineups"]["parameters"]["query"]>;

/** The dash every empty Lineups cell shows (design system: a missing value is "—", never blank or 0). */
export const DASH = "—";

/** Text or a dash for an empty value. */
export function dash(value: string | null | undefined): string {
  return value && value.trim() ? value : DASH;
}

/** "Deepa Textiles · REQ-0012 Telecaller": the client / process / position cell. */
export function clientPosition(row: Pick<LineupRow, "requirement">): string {
  const { requirement } = row;
  return `${requirement.client.name} · ${requirementCode(requirement.code)} ${requirement.title}`;
}

/** The reference: the vendor the candidate came from, else the recruiter who owns the row (D-22468 `referenceOf`). */
export function referenceOf(row: Pick<LineupRow, "vendor" | "owner">): string {
  return row.vendor ? row.vendor.name : row.owner.name;
}

/**
 * The vendor's own remark (T-2480), shown under the reference remark: null when the row has no vendor and no vendor
 * remark (a staff candidate has nothing to show), else the remark or a dash.
 */
export function vendorRemarkText(row: Pick<LineupRow, "vendor" | "vendorRemark">): string | null {
  if (!row.vendor && !row.vendorRemark?.trim()) return null;
  return dash(row.vendorRemark);
}

// The Sr no lives with the pager helpers so the vendor portal's Lineups count the same way (T-2484).
export { srNo } from "@/lib/pagination";

/** Paise as rupees, or a dash for no amount; an amount of 0 is shown as ₹0 (it is a real amount). */
export function moneyText(paise: number | null | undefined): string {
  return paise === null || paise === undefined ? DASH : formatPaise(paise);
}

/** "45 days", "0 days" or a dash for no agreed days. */
export function daysText(days: number | null | undefined): string {
  if (days === null || days === undefined) return DASH;
  return days === 1 ? "1 day" : `${days} days`;
}

/** The payout text of a joining that a monthly slab counts (T-2505, D-22505); the page links it to Incentives. */
export const IN_MONTHLY_SLAB = "In monthly slab";

/**
 * Whether the Payout cell says `IN_MONTHLY_SLAB`: the row has no payout of its own and the API says the joining counts
 * in a slab, which pays per month. A row with an amount (even ₹0) shows the amount.
 */
export function paidByMonthlySlab(row: Pick<LineupRow, "payoutPaise" | "inMonthlySlab">): boolean {
  return row.payoutPaise === null && row.inMonthlySlab;
}

/** The text of every cell of a row (the table and the phone layout read the same). */
export function lineupCells(row: LineupRow) {
  return {
    // The Date column (T-2496, D-22496): the day of the latest outcome change, else of the move into the stage.
    date: formatBusinessDate(row.lineupDate),
    interview: row.interviewAt ? formatInterviewWhen(row.interviewAt, row.interviewTimeSet) : DASH,
    phone: row.candidate.phone,
    location: dash(row.candidate.currentLocation),
    clientPosition: clientPosition(row),
    reference: referenceOf(row),
    joiningDate: formatBusinessDate(row.joiningDate),
    employeeCode: dash(row.employeeCode),
    lastWorkingDay: formatBusinessDate(row.lastWorkingDay),
    referenceRemark: dash(row.referenceRemark),
    vendorRemark: vendorRemarkText(row),
    managerRemark: dash(row.managerRemark),
    payout: paidByMonthlySlab(row) ? IN_MONTHLY_SLAB : moneyText(row.payoutPaise),
    // The caller's own payout's due day (T-2496), else why it has none, as on My incentives (T-2508); null with no payout.
    due: dueText(row.dueInDays) ?? notDueText(row.payoutBucket),
    paymentDays: daysText(row.paymentTermsDays),
    clientFee: moneyText(row.clientFeePaise),
    vendorPayout: moneyText(row.vendorPayoutPaise),
  };
}

/**
 * The Billed and Replacement labels of a row (D-22475 line 6); only what the API sent, never guessed from a missing key.
 * Replacement comes for every role (D-22496), Billed for the Owner and Managers only.
 */
export function lineupLabels(row: Pick<LineupRow, "billed" | "replacement">): string[] {
  const labels: string[] = [];
  if (row.billed === true) labels.push("Billed");
  if (row.replacement === true) labels.push(LINEUP_LABEL_FILTER_LABEL.REPLACEMENT);
  return labels;
}

/**
 * Which badges the Outcome cell shows: the post-interview outcome when set, and the stage when there is no outcome or
 * the stage says more: Joined, Dropped, or Selected with an earlier round's outcome (T-2507). A hand-set outcome never
 * hides that the candidate was selected, joined or dropped, and a Rejected one is not shown once they were selected
 * after all (`isRejectionOvertaken`). A Dropped
 * row with status Not interested (T-2484) shows only its stage badge, named "Not interested" (`lineupStageLabel`): its
 * Rejected outcome would hide why.
 */
export function outcomeBadges(row: Pick<LineupRow, "postInterviewStatus" | "stage" | "status">): { outcome: boolean; stage: boolean } {
  if (isLineupNotInterested(row)) return { outcome: false, stage: true };
  const outcome = row.postInterviewStatus != null && !isRejectionOvertaken(row);
  return { outcome, stage: !outcome || row.stage === "JOINED" || row.stage === "DROPPED" || (row.stage === "SELECTED" && row.postInterviewStatus !== "SELECTED") };
}

/**
 * The hint under a client fee the fee total leaves out (T-2484, D-22484): the API sends `billable: false` for a joining
 * dropped inside the replacement period, or a dropped selection of a client billed per selection ("Not billable"), or a
 * joining not joined yet ("Not billable yet"). A live selection of such a client is billable (T-2505). Null when the row is
 * billable, has no fee to show, or the API sent no flag (every role but the Owner and Managers).
 */
export function clientFeeHint(row: Pick<LineupRow, "billable" | "clientFeePaise" | "stage">): string | null {
  if (row.billable !== false || row.clientFeePaise === null || row.clientFeePaise === undefined) return null;
  return row.stage === "DROPPED" ? "Not billable" : "Not billable yet";
}

/**
 * The table's columns for a role: Sr no, then Date (T-2496); the Client fee and Vendor payout columns only for the Owner and Managers
 * (the API sends them to them only).
 */
export type LineupColumn =
  | "srNo"
  | "date"
  | "candidate"
  | "clientPosition"
  | "reference"
  | "outcome"
  | "joining"
  | "remarks"
  | "payout"
  | "clientFee"
  | "vendorPayout"
  | "actions";

export function lineupColumns(role: Role): LineupColumn[] {
  const columns: LineupColumn[] = ["srNo", "date", "candidate", "clientPosition", "reference", "outcome", "joining", "remarks", "payout"];
  if (canSeeLineupMoney(role)) columns.push("clientFee", "vendorPayout");
  columns.push("actions");
  return columns;
}

/**
 * The row actions a caller gets (T-2471, T-2469a): Set outcome for every role that reads the row (the API holds it to
 * the write scope), the remark by reference for the row's owner only, the remark by manager for the Owner and Managers.
 * The API refuses the rest; these only hide what would be refused.
 */
export function lineupActions(row: Pick<LineupRow, "owner">, me: { id: string; role: Role }) {
  return {
    setOutcome: true,
    referenceRemark: row.owner.id === me.id,
    managerRemark: canWriteManagerRemark(me.role),
  };
}

/** What `feeTotalText` says when the filter matches too many joinings to total (T-2480): never a partial sum. */
export const FEE_TOTAL_CAPPED = "Too many rows to total the client fee. Narrow the filter.";

/**
 * The client fee total over the filter for the Owner and Managers (billable joinings and per-selection fees only, T-2484, T-2505); the capped sentence
 * when the API had too many rows to total; null when the API sent neither (every other role).
 */
export function feeTotalText(page: Pick<LineupPage, "clientFeeTotalPaise" | "clientFeeTotalCapped">): string | null {
  if (page.clientFeeTotalCapped === true) return FEE_TOTAL_CAPPED;
  return page.clientFeeTotalPaise === undefined ? null : `Client fee for this filter: ${formatPaise(page.clientFeeTotalPaise)}`;
}

/**
 * The outcomes the Set outcome dialog offers (T-2479, D-22479) and the one it starts on: a Recruiter does not get
 * Selected or Rejected (the API answers 403; they ask for the stage move instead). The row's own outcome is the start
 * when the role may pick it, else the first choice it may.
 */
export function outcomeChoices(role: Role, current: PostInterviewStatus | null): { choices: PostInterviewStatus[]; initial: PostInterviewStatus } {
  const choices = postInterviewStatusesFor(role);
  const initial = current && choices.includes(current) ? current : choices.includes("HR_SELECT") ? "HR_SELECT" : choices[0]!;
  return { choices, initial };
}

/** The Billed filter's URL values (T-2480): `billed=true` or `billed=false`, nothing for all. */
export const BILLED_FILTERS = ["true", "false"] as const;
export type BilledFilter = (typeof BILLED_FILTERS)[number];

/** The filters read from the URL; anything not in its allowed list is dropped. */
export type LineupFilters = { q: string; outcome: string | null; client: string | null; stage: string | null; billed: string | null; label: string | null; page: number; pageSize: number };

/**
 * The `GET /submissions/lineups` query for the URL's filters (T-2471, T-2480): an outcome or stage outside its list is
 * left out, as is an unknown label (T-2505, every role), and Billed is sent only for the Owner and Managers (the API ignores it for anyone else; the page hides it).
 */
export function lineupsQuery(filters: LineupFilters, role: Role): LineupsQuery {
  const outcome = POST_INTERVIEW_STATUSES.find((s) => s === filters.outcome);
  const stage = LINEUP_STAGES.find((s) => s === filters.stage);
  const label = LINEUP_LABEL_FILTERS.find((l) => l === filters.label);
  const billed = canSeeLineupMoney(role) ? BILLED_FILTERS.find((b) => b === filters.billed) : undefined;
  return {
    q: filters.q || undefined,
    postInterviewStatus: outcome,
    clientId: filters.client || undefined,
    stage,
    label,
    billed: billed === undefined ? undefined : billed === "true",
    page: filters.page,
    pageSize: filters.pageSize,
  };
}
