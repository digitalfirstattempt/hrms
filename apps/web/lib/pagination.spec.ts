import { describe, expect, it, vi } from "vitest";
import { lastPage, pastTheEnd, useClampPage } from "./pagination";

// The hook runs its effect at once, so the test can see what it asks for without a renderer.
const react = vi.hoisted(() => ({
  useEffect: vi.fn((...args: [effect: () => void, deps?: unknown[]]) => args[0]()),
}));
vi.mock("react", () => ({
  useEffect: react.useEffect,
  useEffectEvent: <F>(fn: F) => fn,
}));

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

describe("useClampPage", () => {
  it("jumps to the last page when the response is past the end", () => {
    const onPage = vi.fn();
    useClampPage({ items: [], pageSize: 25, page: 9, total: 30 }, onPage);
    expect(onPage).toHaveBeenCalledWith(2);
  });

  it("does nothing while there is no data yet, or the page is fine", () => {
    const onPage = vi.fn();
    useClampPage(undefined, onPage);
    useClampPage({ items: [1], pageSize: 25, page: 2, total: 26 }, onPage);
    useClampPage({ items: [], pageSize: 25, page: 1, total: 0 }, onPage);
    expect(onPage).not.toHaveBeenCalled();
  });

  it("re-runs when the target or the echoed page changes", () => {
    useClampPage({ items: [], pageSize: 25, page: 9, total: 30 }, () => undefined);
    const deps = react.useEffect.mock.lastCall?.[1];
    expect(deps).toEqual([2, 9]);
  });
});
