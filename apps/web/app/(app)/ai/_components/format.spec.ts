import { describe, expect, it } from "vitest";
import { lookupLabel, lookupSummary } from "./format";

describe("lookupLabel", () => {
  it("names a known lookup and falls back to the raw name", () => {
    expect(lookupLabel("pipeline_summary")).toBe("Pipeline counts");
    expect(lookupLabel("something_new")).toBe("something_new");
  });
});

describe("lookupSummary", () => {
  it("lists each lookup once, in the order it was first used", () => {
    expect(lookupSummary(["find_requirements", "find_candidates", "find_requirements"])).toBe("Jobs, Candidates");
  });

  it("is empty when nothing was looked up", () => {
    expect(lookupSummary([])).toBe("");
  });
});
