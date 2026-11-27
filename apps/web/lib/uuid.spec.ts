import { describe, expect, it } from "vitest";
import { isUuid } from "./uuid";

describe("isUuid (T-2386c)", () => {
  it("accepts a UUID in either case", () => {
    expect(isUuid("0f8fad5b-d9cb-469f-a165-70867728950e")).toBe(true);
    expect(isUuid("0F8FAD5B-D9CB-469F-A165-70867728950E")).toBe(true);
  });

  it("refuses anything else, the empty string included", () => {
    for (const id of ["", "zzz", "not-a-uuid", "0f8fad5b-d9cb-469f-a165-70867728950", "0f8fad5bd9cb469fa16570867728950e", " 0f8fad5b-d9cb-469f-a165-70867728950e"]) {
      expect(isUuid(id)).toBe(false);
    }
  });
});
