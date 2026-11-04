import { describe, expect, it } from "vitest";
import { importErrorReport } from "./import-report";

const row = (over: Partial<Parameters<typeof importErrorReport>[1][number]>) => ({
  row: 2,
  name: "Deepa",
  phone: "1",
  reason: "Enter a valid email address.",
  code: "INVALID" as const,
  cells: ["Deepa", "1"],
  ...over,
});

describe("importErrorReport", () => {
  it("writes the row, the reason and the file's own columns", () => {
    const text = importErrorReport(["Full Name", "Mobile"], [row({}), row({ row: 5, reason: 'Says "no", twice', cells: ["A, B", "2"] })]);
    expect(text).toBe(
      '﻿Row,Why it was not imported,Full Name,Mobile\r\n2,Enter a valid email address.,Deepa,1\r\n5,"Says ""no"", twice","A, B",2\r\n',
    );
  });

  it("keeps a formula-looking cell as text", () => {
    expect(importErrorReport(["Name"], [row({ cells: ["=HYPERLINK(1)"] })])).toContain(",'=HYPERLINK(1)");
  });
});
