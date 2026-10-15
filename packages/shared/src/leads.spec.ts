import { describe, expect, it } from "vitest";
import { LEAD_IMPORT_MAX_BYTES, LEAD_IMPORT_MAX_MB, LEAD_IMPORT_MAX_ROWS } from "./leads.js";

describe("lead import limits", () => {
  it("states the size in whole megabytes, derived from the byte limit", () => {
    expect(Number.isInteger(LEAD_IMPORT_MAX_MB)).toBe(true);
    expect(LEAD_IMPORT_MAX_MB * 1024 * 1024).toBe(LEAD_IMPORT_MAX_BYTES);
  });

  it("keeps the row limit positive", () => {
    expect(LEAD_IMPORT_MAX_ROWS).toBeGreaterThan(0);
  });
});
