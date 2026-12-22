// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ result: { data: undefined as unknown, error: null as unknown, isPending: false } }));

vi.mock("@/lib/vendor-session", () => ({ useCurrentVendor: () => ({ agencyName: "Kumar Staffing", isMain: true }) }));
vi.mock("@/lib/api/client", () => ({ api: {} }));
vi.mock("sonner", () => ({ toast: { success: vi.fn() } }));
vi.mock("./queries", () => ({
  usePortalVerification: () => mocks.result,
  usePortalAgreement: () => ({ data: undefined }),
  useSubmitForApproval: () => ({ mutate: vi.fn(), isPending: false, error: null }),
}));

import { VerificationSummary } from "./verification-summary";

beforeEach(() => {
  mocks.result = { data: { onboardingState: "IN_VERIFICATION", vendorType: "AGENCY", steps: [], submission: null }, error: null, isPending: false };
});
afterEach(cleanup);

describe("VerificationSummary (T-2372)", () => {
  it("shows the state's sentence and links to the full card on Profile", () => {
    render(<VerificationSummary />);
    expect(screen.getByText(/Kumar Staffing is checking your details/)).toBeTruthy();
    expect(screen.getByRole("link", { name: "See details" }).getAttribute("href")).toBe("/vendor/profile");
  });

  it("shows a skeleton while loading, without the link", () => {
    mocks.result = { data: undefined, error: null, isPending: true };
    render(<VerificationSummary />);
    expect(screen.queryByRole("link", { name: "See details" })).toBeNull();
  });

  it("shows the load error", () => {
    mocks.result = { data: undefined, error: new Error("Boom"), isPending: false };
    render(<VerificationSummary />);
    expect(screen.queryByRole("link", { name: "See details" })).toBeNull();
    expect(screen.getByText(/Boom|went wrong/)).toBeTruthy();
  });
});
