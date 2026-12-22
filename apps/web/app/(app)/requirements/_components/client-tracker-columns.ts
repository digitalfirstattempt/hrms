import { POST_INTERVIEW_STATUS_LABEL, canAccess, findNavItem, isRejectionOvertaken, type Role, type Stage } from "@fa/shared";
import { lineupStageText } from "@/app/(app)/candidates/_components/submission-format";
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
  return `${formatInterviewWhen(row.interviewAt, row.interviewTimeSet, true)} · ${row.interviewUpcoming ? "Upcoming" : "Past"}`;
}

/** A form filled before the time was kept (T-2503, D-22503): the answers are there, when they were given is not known. */
export const FORM_TIME_UNKNOWN = "Time not recorded";

/** When the client form was first filled or last changed (T-2503); null while it is not filled. */
export function formTimestampText(row: Pick<ClientTrackerRow, "clientFormFilled" | "clientFormFilledAt">): string | null {
  if (!row.clientFormFilled) return null;
  return row.clientFormFilledAt ? formatDateTimeWithYear(row.clientFormFilledAt) : FORM_TIME_UNKNOWN;
}

/** The row's client form marker (T-2503), in the filter's own words. */
export function clientFormText(row: Pick<ClientTrackerRow, "clientFormFilled">): string {
  return TRACKER_FORM_LABEL[row.clientFormFilled ? "FILLED" : "NOT_FILLED"];
}

/**
 * The columns every client form has (Book1 REQUIREMENTS, T-2465): when the form was filled and whether it is (T-2503),
 * when the candidate was put forward, who they are, the job, who aligned them and the vendor. The Client, Stage, Outcome and Latest interview columns are added by `trackerColumns`.
 */
const FIXED: TrackerColumn[] = [
  { key: "clientFormFilledAt", label: "Timestamp", cell: formTimestampText, sortKey: "clientFormFilledAt" },
  { key: "clientForm", label: "Client form", cell: clientFormText },
  { key: "createdAt", label: "Put forward", cell: (r) => formatDateTimeWithYear(r.createdAt), sortKey: "createdAt" },
  { key: "name", label: "Candidate name", cell: (r) => r.candidate.name, sortKey: "name" },
  { key: "phone", label: "Contact number", cell: (r) => r.candidate.phone, sortKey: "phone" },
  { key: "email", label: "Mail ID", cell: (r) => r.candidate.email, sortKey: "email" },
  { key: "education", label: "Qualification", cell: (r) => r.candidate.education, sortKey: "qualification" },
  { key: "experience", label: "Fresher / experience", cell: (r) => formatExperience(r.candidate.experienceMonths), sortKey: "experience" },
  { key: "dob", label: "DOB", cell: (r) => (r.candidate.dateOfBirth ? formatBusinessDate(r.candidate.dateOfBirth) : null), sortKey: "dateOfBirth" },
  { key: "position", label: "Position for", cell: (r) => `${r.requirement.title} (${requirementCode(r.requirement.code)})`, sortKey: "position" },
  { key: "owner", label: "Aligned by", cell: (r) => r.owner.name, sortKey: "owner" },
  { key: "vendor", label: "Vendor", cell: (r) => r.vendor?.name ?? null, sortKey: "vendor" },
];

/** The Client column, shown only while no client is chosen (T-2492): the rows then mix clients. */
const CLIENT_COLUMN: TrackerColumn = { key: "client", label: "Client", cell: (r) => r.requirement.client.name, sortKey: "client" };

/** Where the candidate stands (T-2492): the stage in the agency's own words, the outcome after the interview, the latest round. */
function progressColumns(stageName: (stage: Stage) => string): TrackerColumn[] {
  return [
    { key: "stage", label: "Stage", cell: (r) => lineupStageText(r, stageName(r.stage)), sortKey: "stage" },
    { key: "outcome", label: "Outcome", cell: (r) => (r.postInterviewStatus && !isRejectionOvertaken(r) ? POST_INTERVIEW_STATUS_LABEL[r.postInterviewStatus] : null), sortKey: "outcome" },
    { key: "interview", label: "Latest interview", cell: latestInterviewText },
  ];
}

/** What the columns depend on beyond the page: whether a client is chosen and the agency's stage names (`useStageName`). */
export type TrackerColumnOptions = { clientChosen: boolean; stageName: (stage: Stage) => string };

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
  const fixed = clientChosen ? FIXED : FIXED.flatMap((c) => (c.key === "position" ? [CLIENT_COLUMN, c] : [c]));
  const columns = [...fixed, ...progressColumns(stageName)];
  if (!clientChosen) return columns;
  const live = new Set(fields.map((f) => f.id));
  columns.push(...fields.map((f) => ({ key: `field:${f.id}`, label: f.label, cell: answerCell(f.id) })));
  const removed = new Map<string, string>();
  for (const row of rows) {
    for (const a of row.clientFieldAnswers) {
      if (!live.has(a.fieldId) && !removed.has(a.fieldId)) removed.set(a.fieldId, a.label);
    }
  }
  for (const [id, label] of removed) columns.push({ key: `field:${id}`, label: `${label} (removed)`, cell: answerCell(id) });
  return columns;
}
