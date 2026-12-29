// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AuthPage } from "./auth-page";

vi.mock("next-themes", () => ({ useTheme: () => ({ resolvedTheme: "light", setTheme: vi.fn() }) }));

afterEach(cleanup);

function show(props: Partial<React.ComponentProps<typeof AuthPage>> = {}) {
  render(
    <AuthPage title="Sign in" description="Use your work email." headline="One place." intro="For agencies." points={["First", "Second"]} {...props}>
      <form aria-label="Sign-in form" />
    </AuthPage>,
  );
}

describe("AuthPage (T-2566)", () => {
  it("has one h1 with the title, the description and the form inside main", () => {
    show();
    const headings = screen.getAllByRole("heading", { level: 1 });
    expect(headings).toHaveLength(1);
    expect(headings[0]?.textContent).toBe("Sign in");
    const main = screen.getByRole("main");
    expect(main.textContent).toContain("Use your work email.");
    expect(main.contains(screen.getByRole("form", { name: "Sign-in form" }))).toBe(true);
  });

  it("shows the headline, intro and every point in the side panel, hidden below lg", () => {
    show();
    const panel = screen.getByRole("complementary");
    expect(panel.className).toContain("hidden");
    expect(panel.className).toContain("lg:flex");
    expect(panel.textContent).toContain("One place.");
    expect(panel.textContent).toContain("For agencies.");
    expect(screen.getAllByRole("listitem").map((item) => item.textContent)).toEqual(["First", "Second"]);
  });

  it("draws an empty list when there are no points", () => {
    show({ points: [] });
    expect(screen.queryAllByRole("listitem")).toHaveLength(0);
  });

  it("shows the footer under the form only when one is given", () => {
    show();
    expect(screen.queryByText("Register your agency")).toBeNull();
    cleanup();
    show({ footer: <a href="/register">Register your agency</a> });
    expect(screen.getByRole("link", { name: "Register your agency" }).getAttribute("href")).toBe("/register");
  });

  it("has the theme toggle", () => {
    show();
    expect(screen.getByRole("button", { name: "Toggle theme" })).toBeTruthy();
  });
});
