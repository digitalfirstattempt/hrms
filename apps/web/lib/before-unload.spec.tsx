// @vitest-environment jsdom
import { cleanup, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { useBeforeUnload } from "./before-unload";

afterEach(cleanup);

/** Fires `beforeunload` as the browser does and says whether the page asked to stay. */
function unload(): boolean {
  const event = new Event("beforeunload", { cancelable: true });
  window.dispatchEvent(event);
  return event.defaultPrevented;
}

describe("useBeforeUnload", () => {
  it("asks the browser to confirm leaving while active", () => {
    renderHook(() => useBeforeUnload(true));
    expect(unload()).toBe(true);
  });

  it("lets the page go when not active", () => {
    renderHook(() => useBeforeUnload(false));
    expect(unload()).toBe(false);
  });

  it("stops asking once it turns inactive and when the page unmounts", () => {
    const { rerender, unmount } = renderHook(({ active }) => useBeforeUnload(active), { initialProps: { active: true } });
    expect(unload()).toBe(true);
    rerender({ active: false });
    expect(unload()).toBe(false);
    rerender({ active: true });
    unmount();
    expect(unload()).toBe(false);
  });
});
