import { describe, expect, it } from "vitest";
import { cellAt } from "./partner-format";

describe("cellAt", () => {
  const columns = [{ key: "vendor" }, { key: "joinings" }];
  it("reads the cell of the named column", () => {
    expect(cellAt(columns, ["Deepa Staffing", 3], "joinings")).toBe(3);
  });
  it("is null for a missing column", () => {
    expect(cellAt(columns, ["Deepa Staffing", 3], "success")).toBeNull();
  });
});
