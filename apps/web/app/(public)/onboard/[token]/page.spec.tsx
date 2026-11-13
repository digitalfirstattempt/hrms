// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import Page, { metadata } from "./page";

vi.mock("./_components/onboarding-intake", () => ({ OnboardingIntake: ({ token }: { token: string }) => <div>Intake {token}</div> }));

afterEach(cleanup);

describe("onboarding page", () => {
  it("passes the link's token to the intake form", async () => {
    render(await Page({ params: Promise.resolve({ token: "inv-1" }) }));
    expect(screen.getByText("Intake inv-1")).toBeTruthy();
    expect(screen.getByText("First Attempt · Client onboarding")).toBeTruthy();
  });

  it("keeps the link secret from search results and referrers", () => {
    expect(metadata.robots).toEqual({ index: false, follow: false });
    expect(metadata.referrer).toBe("no-referrer");
  });
});
