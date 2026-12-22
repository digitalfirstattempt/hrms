import { describe, expect, it } from "vitest";
import { cellAt, shownText } from "./partner-format";

describe("cellAt", () => {
  const columns = [{ key: "vendor" }, { key: "joinings" }];
  it("reads the cell of the named column", () => {
    expect(cellAt(columns, ["Deepa Staffing", 3], "joinings")).toBe(3);
  });
  it("is null for a missing column", () => {
    expect(cellAt(columns, ["Deepa Staffing", 3], "success")).toBeNull();
  });
});

describe("shownText", () => {
  it("says how many of how many are shown, and in what order", () => {
    expect(shownText(5, 12, "client")).toBe("Showing 5 of 12 clients, most joinings first.");
    expect(shownText(4, 4, "vendor")).toBe("Showing all 4 vendors, most joinings first.");
    expect(shownText(1, 1, "recruiter")).toBe("Showing 1 recruiter, most joinings first.");
  });
});
