import {
  CLIENT_FORM_TIME_UNKNOWN,
  CLIENT_TRACKER_COLUMN_LABEL,
  POST_INTERVIEW_STATUS_LABEL,
  canAccess,
  clientTrackerAnswerColumns,
  clientTrackerColumns,
  findNavItem,
  interviewTenseLabel,
  isRejectionOvertaken,
  lineupStageText,
  type ClientTrackerColumn,
  type Role,
  type Stage,
} from "@fa/shared";
import type { components } from "@/lib/api/schema";
import { requirementCode } from "@/lib/codes";
import { formatBusinessDate, formatDateTimeWithYear, formatInterviewWhen } from "@/lib/datetime";
import { formatExperience } from "@/lib/experience";
import { TRACKER_FORM_LABEL, type TrackerSortKey } from "./client-tracker-filters";

export type ClientTrackerRow = components["schemas"]["ClientTrackerRow"];
export type ClientTrackerField = components["schemas"]["ClientCustomFieldResponse"];

/** One column of the client tracker: its header, the cell text of a row (null = nothing recorded) and, when the API can order by it, its sort. */
export type TrackerColumn = { key: string; label: string; cell: (row: ClientTrackerRow) => string | null; sortKey?: TrackerSortKey };

/** The tracker page's route; `clientTrackerHref` adds its filters. */
export const CLIENT_TRACKER_PATH = "/requirements/client-tracker";

/** Whether the role may open the tracker (its `NavItem` roles), so a link to it is shown only to them; the API decides the rows. */
export function canOpenClientTracker(role: Role): boolean {
  const item = findNavItem(CLIENT_TRACKER_PATH.slice(1));
  return item !== undefined && canAccess(role, item);
}

/** The client tracker filtered to one client and one of its jobs (T-2492: the requirement detail's Client tracker link). */
export function clientTrackerHref(clientId: string, requirementId: string): string {
  return `${CLIENT_TRACKER_PATH}?${new URLSearchParams({ client: clientId, requirement: requirementId }).toString()}`;
}

/** The latest round as the table shows it (T-2492): India time, then whether it is still to come or already past. */
export function latestInterviewText(row: Pick<ClientTrackerRow, "interviewAt" | "interviewTimeSet" | "interviewUpcoming">): string | null {
  if (!row.interviewAt) return null;
  return `${formatInterviewWhen(row.interviewAt, row.interviewTimeSet, true)} · ${interviewTenseLabel(row.interviewUpcoming)}`;
}

/** When the client form was first filled or last changed (T-2503); null while it is not filled. */
export function formTimestampText(row: Pick<ClientTrackerRow, "clientFormFilled" | "clientFormFilledAt">): string | null {
  if (!row.clientFormFilled) return null;
  return row.clientFormFilledAt ? formatDateTimeWithYear(row.clientFormFilledAt) : CLIENT_FORM_TIME_UNKNOWN;
}

/** The row's client form marker (T-2503), in the filter's own words. */
export function clientFormText(row: Pick<ClientTrackerRow, "clientFormFilled">): string {
  return TRACKER_FORM_LABEL[row.clientFormFilled ? "FILLED" : "NOT_FILLED"];
}

type StageNamer = (stage: Stage) => string;

/**
 * How each fixed column (`CLIENT_TRACKER_COLUMN_LABEL`, the list the CSV export reads too, T-2512) prints a row, and its
 * sort when the API can order by it.
 */
const COLUMN: Record<ClientTrackerColumn, { cell: (row: ClientTrackerRow, stageName: StageNamer) => string | null; sortKey?: TrackerSortKey }> = {
  clientFormFilledAt: { cell: formTimestampText, sortKey: "clientFormFilledAt" },
  clientForm: { cell: clientFormText },
  createdAt: { cell: (r) => formatDateTimeWithYear(r.createdAt), sortKey: "createdAt" },
  name: { cell: (r) => r.candidate.name, sortKey: "name" },
  phone: { cell: (r) => r.candidate.phone, sortKey: "phone" },
  email: { cell: (r) => r.candidate.email, sortKey: "email" },
  education: { cell: (r) => r.candidate.education, sortKey: "qualification" },
  experience: { cell: (r) => formatExperience(r.candidate.experienceMonths), sortKey: "experience" },
  dob: { cell: (r) => (r.candidate.dateOfBirth ? formatBusinessDate(r.candidate.dateOfBirth) : null), sortKey: "dateOfBirth" },
  client: { cell: (r) => r.requirement.client.name, sortKey: "client" },
  position: { cell: (r) => `${r.requirement.title} (${requirementCode(r.requirement.code)})`, sortKey: "position" },
  owner: { cell: (r) => r.owner.name, sortKey: "owner" },
  vendor: { cell: (r) => r.vendor?.name ?? null, sortKey: "vendor" },
  // Where the candidate stands (T-2492): the stage in the agency's own words, the outcome after the interview, the latest round.
  stage: { cell: (r, stageName) => lineupStageText(r, stageName(r.stage)), sortKey: "stage" },
  outcome: { cell: (r) => (r.postInterviewStatus && !isRejectionOvertaken(r) ? POST_INTERVIEW_STATUS_LABEL[r.postInterviewStatus] : null), sortKey: "outcome" },
  interview: { cell: latestInterviewText, sortKey: "interview" },
};

/** What the columns depend on beyond the page: whether a client is chosen and the agency's stage names (`useStageName`). */
export type TrackerColumnOptions = { clientChosen: boolean; stageName: StageNamer };

/** A stored answer as the table shows it: a date as "9 Oct 2026", the rest as given. */
function answerCell(fieldId: string) {
  return (row: ClientTrackerRow) => {
    const answer = row.clientFieldAnswers.find((a) => a.fieldId === fieldId);
    if (!answer) return null;
    return answer.type === "DATE" ? formatBusinessDate(answer.value) : answer.value;
  };
}

/**
 * The tracker's columns: the fixed ones (with Client before the job while no client is chosen), Stage, Outcome and
 * Latest interview, then one per live client field in form order, then one per field the page's stored answers name
 * that the client no longer asks (removed since, labelled from the stored snapshot), so no stored answer is hidden.
 * Cells read the stored answers by field id. With no client chosen there are no answer columns (T-2492): answers of
 * several clients' forms do not share columns.
 */
export function trackerColumns(
  fields: readonly ClientTrackerField[],
  rows: readonly ClientTrackerRow[],
  { clientChosen, stageName }: TrackerColumnOptions,
): TrackerColumn[] {
  const fixed = clientTrackerColumns(clientChosen).map((key) => {
    const { cell, sortKey } = COLUMN[key];
    return { key, label: CLIENT_TRACKER_COLUMN_LABEL[key], cell: (row: ClientTrackerRow) => cell(row, stageName), sortKey };
  });
  if (!clientChosen) return fixed;
  return [...fixed, ...clientTrackerAnswerColumns(fields, rows).map(({ fieldId, label }) => ({ key: `field:${fieldId}`, label, cell: answerCell(fieldId) }))];
}
