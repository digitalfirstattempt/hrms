import { ATTENDANCE_IMPORT_MAX_ROWS } from "@fa/shared";

export const IMPORT_COLUMNS = ["email", "date", "check_in", "check_out"] as const;
const REQUIRED = ["email", "date", "check_in"] as const;
const SAMPLE_ROWS = 5;
const NO_ROWS = "This file has no attendance rows. Add a header row and at least one day below it.";

export type ImportPreview = { ok: true; rowCount: number; headers: string[]; sample: string[][] } | { ok: false; message: string };

/** Splits CSV text into records of fields: quotes, doubled quotes and line breaks inside quotes are honoured. Blank lines are dropped. */
function records(text: string): string[][] {
  const out: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  const endRow = () => {
    row.push(field);
    field = "";
    if (row.some((f) => f.trim() !== "")) out.push(row);
    row = [];
  };
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') {
        field += '"';
        i++;
      } else if (c === '"') quoted = false;
      else field += c;
    } else if (c === '"') quoted = true;
    else if (c === ",") {
      row.push(field);
      field = "";
    } else if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i + 1] === "\n") i++;
      endRow();
    } else field += c;
  }
  endRow();
  return out;
}

const normalize = (header: string) => header.trim().toLowerCase().replace(/[\s-]+/g, "_");

/**
 * A client-side look at an attendance CSV before it is sent (T-2301): the header names email, date and check_in, there is at
 * least one row and no more than `ATTENDANCE_IMPORT_MAX_ROWS`. Row-level checks (unknown person, taken day, bad time) are the API's.
 */
export function previewAttendanceCsv(text: string): ImportPreview {
  const rows = records(text.replace(/^﻿/, ""));
  const [header, ...body] = rows;
  if (!header) return { ok: false, message: NO_ROWS };
  const names = header.map(normalize);
  const missing = REQUIRED.filter((c) => !names.includes(c));
  if (missing.length > 0) {
    return { ok: false, message: `The first row must name the columns. Add the missing column${missing.length > 1 ? "s" : ""}: ${missing.join(", ")}.` };
  }
  if (body.length === 0) return { ok: false, message: NO_ROWS };
  if (body.length > ATTENDANCE_IMPORT_MAX_ROWS) return { ok: false, message: `Import at most ${ATTENDANCE_IMPORT_MAX_ROWS} attendance rows at a time.` };
  const picked = IMPORT_COLUMNS.filter((c) => names.includes(c));
  const sample = body.slice(0, SAMPLE_ROWS).map((r) => picked.map((c) => (r[names.indexOf(c)] ?? "").trim()));
  return { ok: true, rowCount: body.length, headers: [...picked], sample };
}
