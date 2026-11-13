// @vitest-environment jsdom
import { renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { useClampPage } from "./pagination";

const page = (over: Partial<{ page: number; pageSize: number; total: number; items: unknown[] }>) => ({ page: 1, pageSize: 25, total: 0, items: [] as unknown[], ...over });

describe("useClampPage", () => {
  it("does nothing before data arrives", () => {
    const onPage = vi.fn();
    renderHook(() => useClampPage(undefined, onPage));
    expect(onPage).not.toHaveBeenCalled();
  });

  it("does nothing for a page that holds rows", () => {
    const onPage = vi.fn();
    renderHook(() => useClampPage(page({ page: 2, total: 40, items: [{}] }), onPage));
    expect(onPage).not.toHaveBeenCalled();
  });

  it("jumps to the last page when the response is past the end", () => {
    const onPage = vi.fn();
    renderHook(() => useClampPage(page({ page: 99, total: 30 }), onPage));
    expect(onPage).toHaveBeenCalledExactlyOnceWith(2);
  });

  it("does not jump for an empty first page", () => {
    const onPage = vi.fn();
    renderHook(() => useClampPage(page({ page: 1, total: 0 }), onPage));
    expect(onPage).not.toHaveBeenCalled();
  });

  it("uses the latest callback without jumping again", () => {
    const first = vi.fn();
    const second = vi.fn();
    const data = page({ page: 5, total: 10 });
    const { rerender } = renderHook(({ cb }) => useClampPage(data, cb), { initialProps: { cb: first } });
    rerender({ cb: second });
    expect(first).toHaveBeenCalledTimes(1);
    expect(second).not.toHaveBeenCalled();
  });
});
