import { describe, expect, it } from "vitest";
import { lastPage, pastTheEnd, srNo } from "./pagination";

const empty = { items: [], pageSize: 25 };

describe("lastPage", () => {
  it("rounds up and never goes below 1", () => {
    expect(lastPage(0, 25)).toBe(1);
    expect(lastPage(1, 25)).toBe(1);
    expect(lastPage(25, 25)).toBe(1);
    expect(lastPage(26, 25)).toBe(2);
    expect(lastPage(100, 25)).toBe(4);
  });
});

describe("pastTheEnd", () => {
  it("returns the last page for an empty page beyond the rows", () => {
    expect(pastTheEnd({ ...empty, page: 99, total: 30 })).toBe(2);
    expect(pastTheEnd({ ...empty, page: 3, total: 50 })).toBe(2);
  });

  it("goes to page 1 when the list has no rows at all", () => {
    expect(pastTheEnd({ ...empty, page: 2, total: 0 })).toBe(1);
  });

  it("leaves page 1 alone, empty or not", () => {
    expect(pastTheEnd({ ...empty, page: 1, total: 0 })).toBeNull();
    expect(pastTheEnd({ ...empty, page: 1, total: 40 })).toBeNull();
  });

  it("leaves a page that has rows alone", () => {
    expect(pastTheEnd({ items: [1], pageSize: 25, page: 2, total: 26 })).toBeNull();
  });

  it("leaves an empty page that is not past the end alone", () => {
    expect(pastTheEnd({ ...empty, page: 2, total: 50 })).toBeNull();
  });
});

describe("srNo (T-2480, T-2484)", () => {
  it("counts across pages from 1", () => {
    expect(srNo(1, 20, 0)).toBe(1);
    expect(srNo(1, 20, 19)).toBe(20);
    expect(srNo(3, 20, 0)).toBe(41);
    expect(srNo(2, 1, 0)).toBe(2);
  });
});
