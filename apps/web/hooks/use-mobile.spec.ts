import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useIsMobile } from "./use-mobile";

// React's store hook is replaced by one that reads the snapshot at once, so the test can call the hook without a renderer.
const react = vi.hoisted(() => ({
  useSyncExternalStore: vi.fn((...args: [subscribe: (onChange: () => void) => () => void, getSnapshot: () => boolean, getServerSnapshot: () => boolean]) => args[1]()),
}));
vi.mock("react", () => ({ useSyncExternalStore: react.useSyncExternalStore }));

const mql = vi.hoisted(() => ({
  matches: false,
  addEventListener: vi.fn(),
  removeEventListener: vi.fn(),
}));
const matchMedia = vi.hoisted(() => vi.fn(() => mql));

beforeEach(() => {
  vi.stubGlobal("window", { matchMedia });
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
  mql.matches = false;
});

describe("useIsMobile", () => {
  it("is false on a wide screen", () => {
    mql.matches = false;
    expect(useIsMobile()).toBe(false);
  });

  it("is true under the 768px breakpoint", () => {
    mql.matches = true;
    expect(useIsMobile()).toBe(true);
    expect(matchMedia).toHaveBeenCalledWith("(max-width: 767px)");
  });

  it("reports false on the server, where there is no window", () => {
    useIsMobile();
    const args = react.useSyncExternalStore.mock.lastCall;
    if (!args) throw new Error("useSyncExternalStore was not called");
    expect(args[2]()).toBe(false);
  });

  it("subscribes to media query changes and unsubscribes on cleanup", () => {
    useIsMobile();
    const args = react.useSyncExternalStore.mock.lastCall;
    if (!args) throw new Error("useSyncExternalStore was not called");
    const onChange = vi.fn();
    const unsubscribe = args[0](onChange);
    expect(mql.addEventListener).toHaveBeenCalledWith("change", onChange);
    unsubscribe();
    expect(mql.removeEventListener).toHaveBeenCalledWith("change", onChange);
  });
});
