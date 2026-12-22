// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installDomPolyfills } from "@/lib/testing/dom";
import type { Vendor } from "./queries";
import { VendorVerification } from "./vendor-verification";

const mocks = vi.hoisted(() => ({ view: {} as Record<string, unknown>, can: true }));
vi.mock("@/lib/permissions", () => ({ useCan: () => mocks.can }));
vi.mock("@/lib/api/client", () => ({ api: {} }));
vi.mock("./queries", () => {
  const step = () => ({ mutate: vi.fn(), error: null, isPending: false });
  return {
    useVendorVerification: () => ({ data: mocks.view, error: null, isPending: false, refetch: vi.fn() }),
    useVendorVerificationEvents: () => ({ data: { items: [], page: 1, pageSize: 10, total: 0 }, error: null, isPending: false }),
    useDecideVendorStep: step,
    useApproveVendor: step,
    useRejectVendor: step,
    useReopenVendor: step,
  };
});

const vendor = { id: "v1", name: "Deepa Staffing" } as Vendor;
const blocker = "The current vendor agreement is not accepted yet.";
const approve = () => screen.queryByRole<HTMLButtonElement>("button", { name: "Approve vendor" });

beforeEach(() => {
  installDomPolyfills();
  mocks.can = true;
  mocks.view = { vendorType: "AGENCY", registrationSource: "STAFF", status: "IN_VERIFICATION", steps: [], canApprove: true, approvalBlocker: null };
});
afterEach(cleanup);

describe("VendorVerification approve (T-2507c)", () => {
  it("offers Approve when nothing blocks it", () => {
    render(<VendorVerification vendor={vendor} canWrite />);
    expect(approve()?.disabled).toBe(false);
  });

  it("disables Approve and says why when something blocks it", () => {
    Object.assign(mocks.view, { canApprove: false, approvalBlocker: blocker });
    render(<VendorVerification vendor={vendor} canWrite />);
    expect(approve()?.disabled).toBe(true);
    expect(screen.getByText(blocker)).toBeTruthy();
  });

  it("shows neither to someone who may not approve", () => {
    mocks.can = false;
    Object.assign(mocks.view, { canApprove: false, approvalBlocker: blocker });
    render(<VendorVerification vendor={vendor} canWrite />);
    expect(approve()).toBeNull();
    expect(screen.queryByText(blocker)).toBeNull();
  });
});
