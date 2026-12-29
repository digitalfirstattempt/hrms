import { describe, expect, it } from "vitest";
import { migrationErrorReport, migrationTemplate } from "./data-migration-report";

describe("migrationErrorReport", () => {
  it("writes the row, the reason and the file's own cells", () => {
    const csv = migrationErrorReport(["Id", "Company"], [{ row: 3, externalId: "A3", outcome: "FAILED", person: "", reason: "Enter the client name.", cells: ["A3", ""] }]);
    expect(csv).toBe("﻿Row,Why it was not imported,Id,Company\r\n3,Enter the client name.,A3,\r\n");
  });

  it("keeps a formula-looking cell as text and quotes a comma", () => {
    const csv = migrationErrorReport(["Company"], [{ row: 2, externalId: "x", outcome: "FAILED", person: "", reason: "Bad, really.", cells: ["=SUM(A1)"] }]);
    expect(csv).toContain(`2,"Bad, really.",'=SUM(A1)`);
  });
});

describe("migrationTemplate", () => {
  it("is one header row with commas quoted and formulas kept as text", () => {
    expect(migrationTemplate(["Id", "Size, team", "=Total"])).toBe(`\uFEFFId,"Size, team",'=Total\r\n`);
  });
});
