import { describe, expect, it } from "vitest";
import {
  ACCOUNTING_EXPORT_KINDS,
  ACCOUNTING_EXPORT_KIND_HINT,
  ACCOUNTING_EXPORT_KIND_LABEL,
  accountingExportFileName,
} from "./accounting-export.js";

describe("accounting export kinds", () => {
  it("labels and explains every kind", () => {
    for (const kind of ACCOUNTING_EXPORT_KINDS) {
      expect(ACCOUNTING_EXPORT_KIND_LABEL[kind]).toBeTruthy();
      expect(ACCOUNTING_EXPORT_KIND_HINT[kind]).toBeTruthy();
    }
  });

  it("names a file by kind, package and range", () => {
    expect(accountingExportFileName("SALES", "TALLY", "2026-04-01", "2026-04-30")).toBe("sales-tally-2026-04-01-to-2026-04-30.csv");
    expect(accountingExportFileName("RECEIPTS", "ZOHO", "2026-04-01", "2026-04-30")).toBe("receipts-zoho-2026-04-01-to-2026-04-30.csv");
    expect(accountingExportFileName("DISPUTES", "TALLY", "2026-11-01", "2026-11-30")).toBe("disputes-tally-2026-11-01-to-2026-11-30.csv");
  });
});
