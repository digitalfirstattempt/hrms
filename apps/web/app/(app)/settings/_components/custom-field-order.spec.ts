import { describe, expect, it } from "vitest";
import { entityFromParam, movedIds } from "./custom-field-order";

describe("movedIds", () => {
  it("moves a field up", () => expect(movedIds(["a", "b", "c"], 1, -1)).toEqual(["b", "a", "c"]));
  it("moves a field down", () => expect(movedIds(["a", "b", "c"], 1, 1)).toEqual(["a", "c", "b"]));
  it("keeps the order at the top and bottom edge", () => {
    expect(movedIds(["a", "b"], 0, -1)).toEqual(["a", "b"]);
    expect(movedIds(["a", "b"], 1, 1)).toEqual(["a", "b"]);
  });
  it("keeps the order for an index outside the list and for an empty list", () => {
    expect(movedIds(["a"], 5, 1)).toEqual(["a"]);
    expect(movedIds(["a"], -1, 1)).toEqual(["a"]);
    expect(movedIds([], 0, 1)).toEqual([]);
  });
  it("does not change its input", () => {
    const ids = ["a", "b"];
    movedIds(ids, 0, 1);
    expect(ids).toEqual(["a", "b"]);
  });
});

describe("entityFromParam", () => {
  it.each(["CANDIDATE", "CLIENT", "REQUIREMENT", "VENDOR"] as const)("reads %s", (e) => expect(entityFromParam(e)).toBe(e));
  it.each([null, undefined, "", "client", "LEAD"])("falls back to candidates for %s", (v) => expect(entityFromParam(v)).toBe("CANDIDATE"));
});
