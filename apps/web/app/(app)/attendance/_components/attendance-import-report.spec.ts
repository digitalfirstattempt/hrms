import { describe, expect, it } from "vitest";
import { attendanceErrorReport, importSummary } from "./attendance-import-report";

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

describe("importSummary", () => {
  const result = (over: Partial<Parameters<typeof importSummary>[0]> = {}) => ({ created: 2, completed: 0, dryRun: false, rejected: [], ...over });

  it("says what was added and left out, with no word on open days when there are none", () => {
    expect(importSummary(result())).toBe("2 days added, 0 not imported.");
    expect(importSummary(result({ dryRun: true, created: 1 }))).toBe("Check only, nothing was saved: 1 day would be added, 0 would not be imported.");
  });

  it("names the open days that got a check-out (T-2190b)", () => {
    expect(importSummary(result({ created: 0, completed: 1 }))).toBe("0 days added, 1 day left open given a check-out, 0 not imported.");
    expect(importSummary(result({ dryRun: true, completed: 2 }))).toBe(
      "Check only, nothing was saved: 2 days would be added, 2 days left open would get a check-out, 0 would not be imported.",
    );
  });
});
