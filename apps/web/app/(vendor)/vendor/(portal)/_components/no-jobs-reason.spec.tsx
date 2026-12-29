// @vitest-environment jsdom
import { renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useNoJobsReason } from "./no-jobs-reason";

const mocks = vi.hoisted(() => ({ isMain: true, usePortalVerification: vi.fn() }));
vi.mock("@/lib/vendor-session", () => ({ useCurrentVendor: () => ({ agencyName: "Kumar Staffing", isMain: mocks.isMain }) }));
vi.mock("./queries", () => ({ usePortalVerification: mocks.usePortalVerification }));

const reason = (state?: string) => {
  mocks.usePortalVerification.mockReturnValue({ data: state && { onboardingState: state } });
  return renderHook(() => useNoJobsReason()).result.current;
};

beforeEach(() => {
  mocks.isMain = true;
  mocks.usePortalVerification.mockReset();
});

describe("useNoJobsReason (T-2567)", () => {
  it.each([
    ["NOT_SUBMITTED", /Submit your registration for approval/],
    ["SUBMITTED", /once Kumar Staffing approves you/],
    ["IN_VERIFICATION", /once Kumar Staffing approves you/],
    ["CORRECTION", /once Kumar Staffing approves you/],
    ["REJECTED", /was not approved, so no jobs are shown/],
  ])("explains %s", (state, text) => expect(reason(state)).toMatch(text));

  it("says nothing once approved or while it loads", () => {
    expect(reason("APPROVED")).toBeUndefined();
    expect(reason()).toBeUndefined();
  });

  it("never reads the verification for a seat, which gets the general rule", () => {
    mocks.isMain = false;
    expect(reason()).toMatch(/once Kumar Staffing has approved your agency/);
    expect(mocks.usePortalVerification).toHaveBeenCalledWith(false);
  });
});
