// @vitest-environment jsdom
import { QUICK_ACTION_PARAM } from "@fa/shared";
import { renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useOpenCreateFromUrl } from "./quick-action";

const mocks = vi.hoisted(() => ({ search: "", setParams: vi.fn() }));
vi.mock("@/lib/list-params", () => ({
  useListParams: () => ({ searchParams: new URLSearchParams(mocks.search), setParams: mocks.setParams }),
}));

beforeEach(() => {
  mocks.search = "";
  mocks.setParams.mockReset();
});

describe("useOpenCreateFromUrl", () => {
  it("does nothing when the quick action was not used", () => {
    const open = vi.fn();
    renderHook(() => useOpenCreateFromUrl(true, open));
    expect(open).not.toHaveBeenCalled();
    expect(mocks.setParams).not.toHaveBeenCalled();
  });

  it("opens the form once and takes the key out of the URL", () => {
    mocks.search = `${QUICK_ACTION_PARAM}=1`;
    const open = vi.fn();
    const { rerender } = renderHook(() => useOpenCreateFromUrl(true, open));
    rerender();
    expect(open).toHaveBeenCalledTimes(1);
    expect(mocks.setParams).toHaveBeenCalledWith({ [QUICK_ACTION_PARAM]: null });
    expect(mocks.setParams).toHaveBeenCalledTimes(1);
  });

  it("only drops the key for a role that may not create", () => {
    mocks.search = `${QUICK_ACTION_PARAM}=1`;
    const open = vi.fn();
    renderHook(() => useOpenCreateFromUrl(false, open));
    expect(open).not.toHaveBeenCalled();
    expect(mocks.setParams).toHaveBeenCalledWith({ [QUICK_ACTION_PARAM]: null });
  });

  it("ignores any value but 1", () => {
    mocks.search = `${QUICK_ACTION_PARAM}=0`;
    const open = vi.fn();
    renderHook(() => useOpenCreateFromUrl(true, open));
    expect(open).not.toHaveBeenCalled();
  });

  it("opens again when the key comes back after it left", () => {
    mocks.search = `${QUICK_ACTION_PARAM}=1`;
    const open = vi.fn();
    const { rerender } = renderHook(() => useOpenCreateFromUrl(true, open));
    mocks.search = "";
    rerender();
    mocks.search = `${QUICK_ACTION_PARAM}=1`;
    rerender();
    expect(open).toHaveBeenCalledTimes(2);
  });
});
