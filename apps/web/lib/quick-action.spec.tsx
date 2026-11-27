// @vitest-environment jsdom
import { cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useCreatePageFromUrl } from "./quick-action";

const nav = vi.hoisted(() => ({ search: "", replace: vi.fn() }));
vi.mock("next/navigation", () => ({
  usePathname: () => "/requirements",
  useRouter: () => ({ replace: nav.replace, push: vi.fn() }),
  useSearchParams: () => new URLSearchParams(nav.search),
}));

beforeEach(() => {
  nav.search = "";
  nav.replace.mockReset();
});
afterEach(cleanup);

describe("useCreatePageFromUrl", () => {
  it("replaces ?new=1 with the create page when the role may create", () => {
    nav.search = "new=1";
    renderHook(() => useCreatePageFromUrl(true, "/requirements/new"));
    expect(nav.replace).toHaveBeenCalledOnce();
    expect(nav.replace).toHaveBeenCalledWith("/requirements/new");
  });

  it("only drops the key, keeping the other params, when the role may not create", () => {
    nav.search = "new=1&status=OPEN";
    renderHook(() => useCreatePageFromUrl(false, "/requirements/new"));
    expect(nav.replace).toHaveBeenCalledOnce();
    expect(nav.replace).toHaveBeenCalledWith("/requirements?status=OPEN", { scroll: false });
  });

  it("leaves a clean address when ?new was the only key and the role may not create", () => {
    nav.search = "new=1";
    renderHook(() => useCreatePageFromUrl(false, "/requirements/new"));
    expect(nav.replace).toHaveBeenCalledWith("/requirements", { scroll: false });
  });

  it("does nothing without ?new=1 (another value included)", () => {
    nav.search = "status=OPEN";
    renderHook(() => useCreatePageFromUrl(true, "/requirements/new"));
    nav.search = "new=yes";
    renderHook(() => useCreatePageFromUrl(true, "/requirements/new"));
    expect(nav.replace).not.toHaveBeenCalled();
  });

  it("acts once while the key stays in the URL across renders", () => {
    nav.search = "new=1";
    const { rerender } = renderHook(() => useCreatePageFromUrl(true, "/requirements/new"));
    rerender();
    rerender();
    expect(nav.replace).toHaveBeenCalledOnce();
  });
});
