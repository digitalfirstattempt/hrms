import { describe, expect, it } from "vitest";
import { previewAttendanceCsv } from "./attendance-import-preview";

const HEAD = "email,date,check_in,check_out\n";

describe("previewAttendanceCsv", () => {
  it("counts rows and samples the known columns", () => {
    const result = previewAttendanceCsv(`${HEAD}deepa@example.com,2026-11-01,09:30,18:00\nasha@example.com,2026-11-01,09:40,\n`);
    expect(result).toEqual({
      ok: true,
      rowCount: 2,
      headers: ["email", "date", "check_in", "check_out"],
      sample: [
        ["deepa@example.com", "2026-11-01", "09:30", "18:00"],
        ["asha@example.com", "2026-11-01", "09:40", ""],
      ],
    });
  });

  it("reads headers loosely and check_out is optional", () => {
    const result = previewAttendanceCsv("Email, Date ,Check-In\nd@example.com,2026-11-01,09:00\n");
    expect(result).toMatchObject({ ok: true, rowCount: 1, headers: ["email", "date", "check_in"] });
  });

  it("names the missing columns", () => {
    expect(previewAttendanceCsv("email,date\nd@example.com,2026-11-01\n")).toEqual({
      ok: false,
      message: "The first row must name the columns. Add the missing column: check_in.",
    });
    expect(previewAttendanceCsv("name\nx\n")).toMatchObject({ ok: false, message: expect.stringContaining("email, date, check_in") });
  });

  it("refuses more than 500 rows", () => {
    const rows = Array.from({ length: 501 }, () => "d@example.com,2026-11-01,09:00").join("\n");
    expect(previewAttendanceCsv(`email,date,check_in\n${rows}\n`)).toEqual({ ok: false, message: "Import at most 500 attendance rows at a time." });
    const ok = Array.from({ length: 500 }, () => "d@example.com,2026-11-01,09:00").join("\n");
    expect(previewAttendanceCsv(`email,date,check_in\n${ok}\n`)).toMatchObject({ ok: true, rowCount: 500 });
  });

  it("handles a BOM, CRLF and blank lines", () => {
    const result = previewAttendanceCsv("﻿email,date,check_in\r\n\r\nd@example.com,2026-11-01,09:00\r\n\r\n");
    expect(result).toMatchObject({ ok: true, rowCount: 1 });
  });

  it("refuses an empty file and a header with no rows", () => {
    expect(previewAttendanceCsv("")).toMatchObject({ ok: false, message: expect.stringContaining("no attendance rows") });
    expect(previewAttendanceCsv("  \n\n")).toMatchObject({ ok: false });
    expect(previewAttendanceCsv("email,date,check_in\n")).toMatchObject({ ok: false, message: expect.stringContaining("no attendance rows") });
  });

  it("keeps a quoted comma inside one cell", () => {
    const result = previewAttendanceCsv('email,date,check_in\n"a,b@example.com",2026-11-01,09:00\n');
    expect(result).toMatchObject({ ok: true, sample: [["a,b@example.com", "2026-11-01", "09:00"]] });
  });
});
