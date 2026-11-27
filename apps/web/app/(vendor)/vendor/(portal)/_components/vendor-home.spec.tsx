// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { VendorHome } from "./vendor-home";

const mocks = vi.hoisted(() => ({ isMain: true }));
vi.mock("@/lib/vendor-session", () => ({ useCurrentVendor: () => ({ name: "Deepa Agency", isMain: mocks.isMain }) }));
vi.mock("./verification-summary", () => ({ VerificationSummary: () => <p>verification summary</p> }));
vi.mock("./my-notifications", () => ({ MyNotifications: () => <p>latest notices</p> }));
vi.mock("./my-turnaround", () => ({ MyTurnaround: () => <p>turnaround</p> }));

beforeEach(() => {
  mocks.isMain = true;
});
afterEach(cleanup);

describe("VendorHome dashboard (T-2372)", () => {
  it("shows the main login the welcome, verification, latest notices and turnaround", () => {
    render(<VendorHome />);
    expect(screen.getByRole("heading", { name: "Welcome, Deepa Agency" })).toBeTruthy();
    expect(screen.getByText("verification summary")).toBeTruthy();
    expect(screen.getByText("latest notices")).toBeTruthy();
    expect(screen.getByText("turnaround")).toBeTruthy();
  });

  it("shows a recruiter seat only the welcome and turnaround (notices and verification are 403 to a seat)", () => {
    mocks.isMain = false;
    render(<VendorHome />);
    expect(screen.getByRole("heading", { name: "Welcome, Deepa Agency" })).toBeTruthy();
    expect(screen.getByText("turnaround")).toBeTruthy();
    expect(screen.queryByText("verification summary")).toBeNull();
    expect(screen.queryByText("latest notices")).toBeNull();
  });
});
