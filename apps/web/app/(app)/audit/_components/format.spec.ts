import { describe, expect, it } from "vitest";
import { auditExportFileName } from "./format";

describe("auditExportFileName", () => {
  it("names the days the list read", () => {
    expect(auditExportFileName({ from: "2026-10-22", to: "2026-11-20" })).toBe("audit-events-2026-10-22-to-2026-11-20.csv");
  });

  it("has a plain name before the list answers", () => {
    expect(auditExportFileName(undefined)).toBe("audit-events.csv");
  });
});
