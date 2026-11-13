// @vitest-environment jsdom
import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Toaster } from "./sonner";

const mocks = vi.hoisted(() => ({ theme: undefined as string | undefined, props: vi.fn() }));
vi.mock("next-themes", () => ({ useTheme: () => ({ theme: mocks.theme }) }));
vi.mock("sonner", () => ({
  Toaster: (props: Record<string, unknown>) => {
    mocks.props(props);
    return <div data-testid="sonner" />;
  },
}));

afterEach(() => {
  cleanup();
  mocks.props.mockReset();
});

const lastProps = () => mocks.props.mock.calls.at(-1)?.[0] as Record<string, unknown>;

describe("Toaster", () => {
  it("follows the app theme", () => {
    mocks.theme = "dark";
    render(<Toaster />);
    expect(lastProps().theme).toBe("dark");
  });

  it("falls back to the system theme before the theme is known", () => {
    mocks.theme = undefined;
    render(<Toaster />);
    expect(lastProps().theme).toBe("system");
  });

  it("has an icon for every kind of toast and passes extra props through", () => {
    mocks.theme = "light";
    render(<Toaster position="top-center" />);
    expect(Object.keys(lastProps().icons as object).sort()).toEqual(["error", "info", "loading", "success", "warning"]);
    expect(lastProps().position).toBe("top-center");
  });
});
