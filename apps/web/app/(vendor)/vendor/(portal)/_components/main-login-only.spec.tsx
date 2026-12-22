// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MainLoginOnly } from "./main-login-only";

const mocks = vi.hoisted(() => ({ isMain: true }));
vi.mock("@/lib/vendor-session", () => ({ useCurrentVendor: () => ({ agencyName: "Kumar Staffing", isMain: mocks.isMain }) }));

beforeEach(() => {
  mocks.isMain = true;
});
afterEach(cleanup);

describe("MainLoginOnly (T-2372)", () => {
  it("shows the page to the main login", () => {
    render(<MainLoginOnly><p>Payouts list</p></MainLoginOnly>);
    expect(screen.getByText("Payouts list")).toBeTruthy();
    expect(screen.queryByText(/main login opens this page/)).toBeNull();
  });

  it("shows a recruiter seat a note instead, with a way back to its submissions", () => {
    mocks.isMain = false;
    render(<MainLoginOnly><p>Payouts list</p></MainLoginOnly>);
    expect(screen.queryByText("Payouts list")).toBeNull();
    expect(screen.getByText("Your agency's main login opens this page")).toBeTruthy();
    expect(screen.getByRole("link", { name: "My submissions" }).getAttribute("href")).toBe("/vendor/submissions");
  });
});
