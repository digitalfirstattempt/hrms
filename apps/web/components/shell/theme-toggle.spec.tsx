// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ThemeToggle } from "./theme-toggle";

const mocks = vi.hoisted(() => ({ resolvedTheme: "light", setTheme: vi.fn() }));
vi.mock("next-themes", () => ({ useTheme: () => ({ resolvedTheme: mocks.resolvedTheme, setTheme: mocks.setTheme }) }));

beforeEach(() => {
  mocks.setTheme.mockReset();
});
afterEach(cleanup);

describe("ThemeToggle", () => {
  it("switches light to dark", async () => {
    mocks.resolvedTheme = "light";
    render(<ThemeToggle />);
    await userEvent.setup().click(screen.getByRole("button", { name: "Toggle theme" }));
    expect(mocks.setTheme).toHaveBeenCalledWith("dark");
  });

  it("switches dark to light", async () => {
    mocks.resolvedTheme = "dark";
    render(<ThemeToggle />);
    await userEvent.setup().click(screen.getByRole("button", { name: "Toggle theme" }));
    expect(mocks.setTheme).toHaveBeenCalledWith("light");
  });
});
