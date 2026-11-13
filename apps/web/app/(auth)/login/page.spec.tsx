// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import LoginPage, { metadata } from "./page";

vi.mock("next/link", () => ({ default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => <a href={href} {...rest}>{children}</a> }));
vi.mock("./_components/login-form", () => ({ LoginForm: ({ next }: { next: string }) => <div data-testid="form">next={next}</div> }));

afterEach(cleanup);

const open = async (next?: string | string[]) => {
  const ui = await LoginPage({ searchParams: Promise.resolve({ next }) } as never);
  render(ui);
};

describe("login page", () => {
  it("is titled Sign in", () => {
    expect(metadata.title).toBe("Sign in");
  });

  it("shows the sign-in card and links to agency registration", async () => {
    await open();
    expect(screen.getByText("Use your work email to continue.")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Register your agency" }).getAttribute("href")).toBe("/register");
  });

  it("passes a safe next path to the form", async () => {
    await open("/clients?page=2");
    expect(screen.getByTestId("form").textContent).toBe("next=/clients?page=2");
  });

  it("replaces an unsafe next with the default page", async () => {
    await open("https://evil.example.com");
    expect(screen.getByTestId("form").textContent).not.toContain("evil");
  });

  it("ignores a repeated next parameter", async () => {
    await open(["/clients", "/leads"]);
    expect(screen.getByTestId("form").textContent).not.toContain("/leads");
  });
});
