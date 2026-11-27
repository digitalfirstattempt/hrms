// @vitest-environment jsdom
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { guardedHref, leaveBlocked, useLeaveGuard } from "./leave-guard";

const router = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => router }));

const HERE = { href: "http://localhost:3000/candidates/new", origin: "http://localhost:3000", pathname: "/candidates/new", search: "" };

/** A link in the page with `inner` inside it, and the click on that inner element. */
function link(attributes: Record<string, string>, inner = "<span>Clients</span>") {
  const a = document.createElement("a");
  for (const [name, value] of Object.entries(attributes)) a.setAttribute(name, value);
  a.innerHTML = inner;
  document.body.append(a);
  return a;
}
const click = (init: MouseEventInit = {}) => new MouseEvent("click", { bubbles: true, cancelable: true, button: 0, ...init });
/** Dispatches a click on `target` and says whether something cancelled it. */
function fire(target: Element, init: MouseEventInit = {}): boolean {
  let cancelled = false;
  // Runs last: notes whether the guard cancelled the click, then stops jsdom from trying to navigate.
  const last = (event: Event) => {
    cancelled = event.defaultPrevented;
    event.preventDefault();
  };
  window.addEventListener("click", last);
  target.dispatchEvent(click(init));
  window.removeEventListener("click", last);
  return cancelled;
}
/** `guardedHref` for a click on `target`, as the listener sees it. */
function read(target: Element, init: MouseEventInit = {}): string | null {
  let seen: string | null | undefined;
  const listener = (event: MouseEvent) => {
    seen = guardedHref(event, HERE);
  };
  const stay = (event: Event) => event.preventDefault();
  window.addEventListener("click", listener, true);
  window.addEventListener("click", stay);
  target.dispatchEvent(click(init));
  window.removeEventListener("click", listener, true);
  window.removeEventListener("click", stay);
  return seen ?? null;
}

beforeEach(() => {
  router.push.mockReset();
  router.replace.mockReset();
  window.history.replaceState(null, "", "/candidates/new");
});
afterEach(() => {
  cleanup();
  document.body.innerHTML = "";
});

describe("guardedHref", () => {
  it("takes a plain click on an in-app link, from an element inside it", () => {
    const a = link({ href: "/clients?status=ACTIVE#top" });
    expect(read(a.querySelector("span")!)).toBe("/clients?status=ACTIVE#top");
    expect(read(a)).toBe("/clients?status=ACTIVE#top");
  });

  it("takes an absolute link to this origin and a relative one", () => {
    expect(read(link({ href: "http://localhost:3000/dashboard" }))).toBe("/dashboard");
    expect(read(link({ href: "../clients" }))).toBe("/clients");
  });

  it.each([{ metaKey: true }, { ctrlKey: true }, { shiftKey: true }, { altKey: true }, { button: 1 }, { button: 2 }])("leaves a modified or non-left click to the browser: %o", (init) => {
    expect(read(link({ href: "/clients" }), init)).toBeNull();
  });

  it("leaves a link that opens elsewhere or downloads to the browser", () => {
    expect(read(link({ href: "/clients", target: "_blank" }))).toBeNull();
    expect(read(link({ href: "/clients", target: "report" }))).toBeNull();
    expect(read(link({ href: "/files/a.pdf", download: "" }))).toBeNull();
    expect(read(link({ href: "/clients", target: "_self" }))).toBe("/clients");
  });

  it("leaves another origin to the browser's own question", () => {
    expect(read(link({ href: "https://example.com/clients" }))).toBeNull();
    expect(read(link({ href: "mailto:deepa@example.com" }))).toBeNull();
  });

  it("ignores a link to the page already open (a hash link) and a click that is not on a link", () => {
    expect(read(link({ href: "#step-2" }))).toBeNull();
    expect(read(link({ href: "/candidates/new" }))).toBeNull();
    const button = document.createElement("button");
    document.body.append(button);
    expect(read(button)).toBeNull();
    expect(read(link({}))).toBeNull();
  });

  it("takes the same path with another query", () => {
    expect(read(link({ href: "/candidates/new?from=list" }))).toBe("/candidates/new?from=list");
  });

  it("leaves a click another handler already cancelled", () => {
    const a = link({ href: "/clients" });
    const event = click();
    event.preventDefault();
    expect(guardedHref({ ...init(event), target: a }, HERE)).toBeNull();
  });
});

/** The fields `guardedHref` reads, copied off an event that was never dispatched (so it has no target). */
function init(event: MouseEvent) {
  return { button: event.button, metaKey: event.metaKey, ctrlKey: event.ctrlKey, shiftKey: event.shiftKey, altKey: event.altKey, defaultPrevented: event.defaultPrevented };
}

describe("useLeaveGuard", () => {
  it("lets every link through and leaves with push while the form is clean", () => {
    const { result } = renderHook(() => useLeaveGuard(false));
    expect(fire(link({ href: "/clients" }))).toBe(false);
    expect(leaveBlocked("/clients")).toBe(false);
    act(() => result.current.leave("/candidates"));
    expect(router.push).toHaveBeenCalledExactlyOnceWith("/candidates");
    expect(result.current.dialog.open).toBe(false);
  });

  it("stops a sidebar link while dirty and asks; Keep editing stays", () => {
    const { result } = renderHook(() => useLeaveGuard(true));
    let cancelled = false;
    act(() => {
      cancelled = fire(link({ href: "/clients" }));
    });
    expect(cancelled).toBe(true);
    expect(result.current.dialog.open).toBe(true);
    act(() => result.current.dialog.onOpenChange(false));
    expect(result.current.dialog.open).toBe(false);
    expect(router.push).not.toHaveBeenCalled();
    expect(router.replace).not.toHaveBeenCalled();
  });

  it("goes to the link the person clicked on Discard", () => {
    const { result } = renderHook(() => useLeaveGuard(true));
    act(() => {
      fire(link({ href: "/clients?status=ACTIVE" }));
    });
    act(() => result.current.dialog.onConfirm());
    expect(router.replace).toHaveBeenCalledExactlyOnceWith("/clients?status=ACTIVE");
    expect(result.current.dialog.open).toBe(false);
  });

  it("does not stop a new-tab click, an outside link or a hash link while dirty", () => {
    const { result } = renderHook(() => useLeaveGuard(true));
    act(() => {
      expect(fire(link({ href: "/clients" }), { metaKey: true })).toBe(false);
      expect(fire(link({ href: "/clients", target: "_blank" }))).toBe(false);
      expect(fire(link({ href: "https://example.com/" }))).toBe(false);
      expect(fire(link({ href: "#top" }))).toBe(false);
    });
    expect(result.current.dialog.open).toBe(false);
  });

  it("takes navigation by code (the command menu) while dirty, and only then", () => {
    const { result, rerender } = renderHook(({ dirty }) => useLeaveGuard(dirty), { initialProps: { dirty: true } });
    let blocked = false;
    act(() => {
      blocked = leaveBlocked("/reports");
    });
    expect(blocked).toBe(true);
    expect(result.current.dialog.open).toBe(true);
    act(() => result.current.dialog.onConfirm());
    expect(router.replace).toHaveBeenCalledExactlyOnceWith("/reports");
    rerender({ dirty: false });
    expect(leaveBlocked("/reports")).toBe(false);
  });

  it("asks from the page's own Cancel while dirty", () => {
    const { result } = renderHook(() => useLeaveGuard(true));
    act(() => result.current.leave("/candidates"));
    expect(result.current.dialog.open).toBe(true);
    expect(router.push).not.toHaveBeenCalled();
    expect(router.replace).not.toHaveBeenCalled();
  });

  it("adds one history entry for the same address once dirty, and replaces it when it leaves", () => {
    const before = window.history.length;
    const { result, rerender } = renderHook(({ dirty }) => useLeaveGuard(dirty), { initialProps: { dirty: false } });
    expect(window.history.length).toBe(before);
    rerender({ dirty: true });
    rerender({ dirty: false });
    rerender({ dirty: true });
    expect(window.history.length).toBe(before + 1);
    expect(window.location.pathname).toBe("/candidates/new");
    act(() => result.current.go("/candidates?candidate=c9"));
    expect(router.replace).toHaveBeenCalledExactlyOnceWith("/candidates?candidate=c9");
    expect(router.push).not.toHaveBeenCalled();
  });

  it("asks on the browser's Back while dirty and keeps the page's entry in place", () => {
    const { result } = renderHook(() => useLeaveGuard(true));
    const armed = window.history.length;
    act(() => {
      window.dispatchEvent(new PopStateEvent("popstate"));
    });
    expect(result.current.dialog.open).toBe(true);
    expect(window.history.length).toBeGreaterThanOrEqual(armed);
    expect(window.location.pathname).toBe("/candidates/new");
  });

  it("goes back past its own entry and the page on Discard after Back, without asking again", () => {
    const go = vi.spyOn(window.history, "go").mockImplementation(() => {});
    const { result } = renderHook(() => useLeaveGuard(true));
    act(() => {
      window.dispatchEvent(new PopStateEvent("popstate"));
    });
    act(() => result.current.dialog.onConfirm());
    expect(go).toHaveBeenCalledExactlyOnceWith(-2);
    expect(router.push).not.toHaveBeenCalled();
    expect(router.replace).not.toHaveBeenCalled();
    act(() => {
      window.dispatchEvent(new PopStateEvent("popstate"));
    });
    expect(result.current.dialog.open).toBe(false);
    go.mockRestore();
  });

  it("stops guarding when the form turns clean and when the page unmounts", () => {
    const { rerender, unmount } = renderHook(({ dirty }) => useLeaveGuard(dirty), { initialProps: { dirty: true } });
    rerender({ dirty: false });
    expect(fire(link({ href: "/clients" }))).toBe(false);
    rerender({ dirty: true });
    unmount();
    expect(fire(link({ href: "/clients" }))).toBe(false);
    expect(leaveBlocked("/clients")).toBe(false);
  });
});
