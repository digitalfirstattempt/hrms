import { describe, expect, it } from "vitest";
import { attendanceErrorReport } from "./attendance-import-report";

describe("attendanceErrorReport", () => {
  it("writes line, email and the reason", () => {
    expect(
      attendanceErrorReport([
        { line: 2, email: "deepa@example.com", message: "Enter the date as YYYY-MM-DD." },
        { line: 5, email: "x@example.com", message: 'Says "no", twice' },
      ]),
    ).toBe('﻿Line,Email,Why it was not imported\r\n2,deepa@example.com,Enter the date as YYYY-MM-DD.\r\n5,x@example.com,"Says ""no"", twice"\r\n');
  });

  it("keeps a formula-looking cell as text", () => {
    expect(attendanceErrorReport([{ line: 3, email: "=HYPERLINK(1)", message: "m" }])).toContain(",'=HYPERLINK(1),");
  });

  it("is just the header with no rows", () => {
    expect(attendanceErrorReport([])).toBe("﻿Line,Email,Why it was not imported\r\n");
  });
});
