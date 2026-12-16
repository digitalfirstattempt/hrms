import { canSeeLineupMoney, canWriteManagerRemark, postInterviewStatusesFor, type PostInterviewStatus, type Role } from "@fa/shared";
import type { components } from "@/lib/api/schema";
import { requirementCode } from "@/lib/codes";
import { formatBusinessDate, formatDateTime } from "@/lib/datetime";
import { formatPaise } from "@/lib/money";

export type LineupRow = components["schemas"]["LineupRow"];
export type LineupPage = components["schemas"]["LineupPage"];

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

/** Paise as rupees, or a dash for no amount; an amount of 0 is shown as ₹0 (it is a real amount). */
export function moneyText(paise: number | null | undefined): string {
  return paise === null || paise === undefined ? DASH : formatPaise(paise);
}

/** "45 days", "0 days" or a dash for no agreed days. */
export function daysText(days: number | null | undefined): string {
  if (days === null || days === undefined) return DASH;
  return days === 1 ? "1 day" : `${days} days`;
}

/** The text of every cell of a row (the table and the phone layout read the same). */
export function lineupCells(row: LineupRow) {
  return {
    interview: row.interviewAt ? formatDateTime(row.interviewAt) : DASH,
    phone: row.candidate.phone,
    location: dash(row.candidate.currentLocation),
    clientPosition: clientPosition(row),
    reference: referenceOf(row),
    joiningDate: formatBusinessDate(row.joiningDate),
    employeeCode: dash(row.employeeCode),
    lastWorkingDay: formatBusinessDate(row.lastWorkingDay),
    referenceRemark: dash(row.referenceRemark),
    managerRemark: dash(row.managerRemark),
    payout: moneyText(row.payoutPaise),
    paymentDays: daysText(row.paymentTermsDays),
    clientFee: moneyText(row.clientFeePaise),
  };
}

/** The Billed and Replacement labels of a row (D-22475 line 6); only what the API sent, never guessed from a missing key. */
export function lineupLabels(row: Pick<LineupRow, "billed" | "replacement">): string[] {
  const labels: string[] = [];
  if (row.billed === true) labels.push("Billed");
  if (row.replacement === true) labels.push("Replacement");
  return labels;
}

/**
 * Which badges the Outcome cell shows: the post-interview outcome when set, and the stage when there is no outcome or
 * the stage is final (Joined, Dropped). A hand-set outcome never hides that the candidate joined or dropped.
 */
export function outcomeBadges(row: Pick<LineupRow, "postInterviewStatus" | "stage">): { outcome: boolean; stage: boolean } {
  const outcome = row.postInterviewStatus != null;
  return { outcome, stage: !outcome || row.stage === "JOINED" || row.stage === "DROPPED" };
}

/** The table's columns for a role: the Client fee column only for the Owner and Managers (the API sends it to them only). */
export type LineupColumn =
  | "candidate"
  | "clientPosition"
  | "reference"
  | "outcome"
  | "joining"
  | "remarks"
  | "payout"
  | "clientFee"
  | "actions";

export function lineupColumns(role: Role): LineupColumn[] {
  const columns: LineupColumn[] = ["candidate", "clientPosition", "reference", "outcome", "joining", "remarks", "payout"];
  if (canSeeLineupMoney(role)) columns.push("clientFee");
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

/** The client fee total over the filter for the Owner and Managers; null when the API did not send one. */
export function feeTotalText(page: Pick<LineupPage, "clientFeeTotalPaise">): string | null {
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
