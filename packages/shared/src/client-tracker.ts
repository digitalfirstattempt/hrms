/** The client tracker's columns (T-2465, T-2492, T-2512): the page and its CSV export read this one list. */

/** Each fixed column in order, with its header. The client's own questions follow them (`clientTrackerAnswerColumns`). */
export const CLIENT_TRACKER_COLUMN_LABEL = {
  clientFormFilledAt: "Timestamp",
  clientForm: "Client form",
  createdAt: "Put forward",
  name: "Candidate name",
  phone: "Contact number",
  email: "Mail ID",
  education: "Qualification",
  experience: "Fresher / experience",
  dob: "DOB",
  client: "Client",
  position: "Position for",
  owner: "Aligned by",
  vendor: "Vendor",
  stage: "Stage",
  outcome: "Outcome",
  interview: "Latest interview",
} as const;
export type ClientTrackerColumn = keyof typeof CLIENT_TRACKER_COLUMN_LABEL;

/** The fixed columns to show: Client only while no client is chosen, since the rows then mix clients (T-2492). */
export function clientTrackerColumns(clientChosen: boolean): ClientTrackerColumn[] {
  const keys = Object.keys(CLIENT_TRACKER_COLUMN_LABEL) as ClientTrackerColumn[];
  return clientChosen ? keys.filter((key) => key !== "client") : keys;
}

type TrackerAnswer = { fieldId: string; label: string };

/**
 * One column per live field of the chosen client in form order, then one per field the rows' stored answers name that
 * the client no longer asks ("(removed)", labelled from the stored copy), so no stored answer is hidden.
 */
export function clientTrackerAnswerColumns(
  fields: readonly { id: string; label: string }[],
  rows: readonly { clientFieldAnswers: readonly TrackerAnswer[] }[],
): TrackerAnswer[] {
  const live = new Set(fields.map((f) => f.id));
  const removed = new Map<string, string>();
  for (const row of rows) {
    for (const a of row.clientFieldAnswers) {
      if (!live.has(a.fieldId) && !removed.has(a.fieldId)) removed.set(a.fieldId, `${a.label} (removed)`);
    }
  }
  return [...fields.map((f) => ({ fieldId: f.id, label: f.label })), ...Array.from(removed, ([fieldId, label]) => ({ fieldId, label }))];
}

/** The client form marker, on a row and in the filter (T-2503). */
export const CLIENT_TRACKER_FORM_LABEL = { FILLED: "Filled", NOT_FILLED: "Not filled" } as const;

/** A form filled before the time was kept (T-2503, D-22503): the answers are there, when they were given is not known. */
export const CLIENT_FORM_TIME_UNKNOWN = "Time not recorded";

/** Whether the row's latest interview is still to come (T-2492). */
export function interviewTenseLabel(upcoming: boolean): string {
  return upcoming ? "Upcoming" : "Past";
}

/** The most rows one tracker export holds (T-2512, D-22512); more are refused (400), never cut short. */
export const CLIENT_TRACKER_EXPORT_MAX_ROWS = 5000;

/** `client-tracker-2026-12-23.csv`, named after the India day of the export. */
export function clientTrackerExportFileName(day: string): string {
  return `client-tracker-${day}.csv`;
}
