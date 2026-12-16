import type { components } from "@/lib/api/schema";
import { requirementCode } from "@/lib/codes";
import { formatBusinessDate, formatDateTimeWithYear } from "@/lib/datetime";
import { formatExperience } from "@/lib/experience";

export type ClientTrackerRow = components["schemas"]["ClientTrackerRow"];
export type ClientTrackerField = components["schemas"]["ClientCustomFieldResponse"];

/** One column of the client tracker: its header and the cell text of a row (null = nothing recorded). */
export type TrackerColumn = { key: string; label: string; cell: (row: ClientTrackerRow) => string | null };

/**
 * The columns every client form has (Book1 REQUIREMENTS, T-2465): when the candidate was aligned, who they are, the job,
 * who aligned them, the vendor and the interview date.
 */
const FIXED: TrackerColumn[] = [
  { key: "createdAt", label: "Timestamp", cell: (r) => formatDateTimeWithYear(r.createdAt) },
  { key: "name", label: "Candidate name", cell: (r) => r.candidate.name },
  { key: "phone", label: "Contact number", cell: (r) => r.candidate.phone },
  { key: "email", label: "Mail ID", cell: (r) => r.candidate.email },
  { key: "education", label: "Qualification", cell: (r) => r.candidate.education },
  { key: "experience", label: "Fresher / experience", cell: (r) => formatExperience(r.candidate.experienceMonths) },
  { key: "dob", label: "DOB", cell: (r) => (r.candidate.dateOfBirth ? formatBusinessDate(r.candidate.dateOfBirth) : null) },
  { key: "position", label: "Position for", cell: (r) => `${r.requirement.title} (${requirementCode(r.requirement.code)})` },
  { key: "owner", label: "Aligned by", cell: (r) => r.owner.name },
  { key: "vendor", label: "Vendor", cell: (r) => r.vendor?.name ?? null },
  { key: "interview", label: "Interview date", cell: (r) => (r.interviewAt ? formatDateTimeWithYear(r.interviewAt) : null) },
];

/** A stored answer as the table shows it: a date as "9 Oct 2026", the rest as given. */
function answerCell(fieldId: string) {
  return (row: ClientTrackerRow) => {
    const answer = row.clientFieldAnswers.find((a) => a.fieldId === fieldId);
    if (!answer) return null;
    return answer.type === "DATE" ? formatBusinessDate(answer.value) : answer.value;
  };
}

/**
 * The tracker's columns: the fixed ones, then one per live client field in form order, then one per field the page's
 * stored answers name that the client no longer asks (removed since, labelled from the stored snapshot), so no stored
 * answer is hidden. Cells read the stored answers by field id.
 */
export function trackerColumns(fields: readonly ClientTrackerField[], rows: readonly ClientTrackerRow[]): TrackerColumn[] {
  const live = new Set(fields.map((f) => f.id));
  const columns = [...FIXED, ...fields.map((f) => ({ key: `field:${f.id}`, label: f.label, cell: answerCell(f.id) }))];
  const removed = new Map<string, string>();
  for (const row of rows) {
    for (const a of row.clientFieldAnswers) {
      if (!live.has(a.fieldId) && !removed.has(a.fieldId)) removed.set(a.fieldId, a.label);
    }
  }
  for (const [id, label] of removed) columns.push({ key: `field:${id}`, label: `${label} (removed)`, cell: answerCell(id) });
  return columns;
}
