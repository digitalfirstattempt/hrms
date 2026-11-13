// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import Page, { metadata } from "./page";

vi.mock("./_components/platform-billing-view", () => ({ PlatformBillingView: () => <p>platform billing view</p> }));
vi.mock("@/lib/session", () => ({ useCurrentUser: () => ({ id: "me", role: "BOSS" }) }));
afterEach(cleanup);

describe("Platform billing page", () => {
  it("renders the view below a Suspense boundary and is titled for the module", () => {
    render(<Page />);
    expect(screen.getByText("platform billing view")).toBeTruthy();
    expect(String(metadata.title)).toMatch(/Platform billing/);
  });
});
