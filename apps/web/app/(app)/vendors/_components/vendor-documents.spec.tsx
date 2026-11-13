// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installDomPolyfills } from "@/lib/testing/dom";
import { VendorDocuments } from "./vendor-documents";
import type { Vendor } from "./queries";

const mocks = vi.hoisted(() => ({ mutate: vi.fn() }));
vi.mock("@/lib/pipeline-config", () => ({ useStageName: () => (s: string) => s }));
vi.mock("./queries", () => {
  const write = () => ({ mutate: mocks.mutate, error: null, isPending: false });
  return {
    useVendorDocuments: () => ({
      data: [
        {
          id: "d1",
          kind: "PAN",
          state: "CURRENT",
          dueOn: "2027-01-10",
          expiresOn: null,
          reviewIntervalDays: 365,
          changeReportedOn: null,
          lastVerifiedAt: null,
          verifiedBy: null,
        },
      ],
      error: null,
    }),
    useVendorDocumentEvents: () => ({ data: undefined, isPending: false, error: null }),
    useSetVendorDocumentSchedule: write,
    useVerifyVendorDocument: write,
    useReportVendorDocumentChange: write,
  };
});

beforeEach(() => {
  installDomPolyfills();
  mocks.mutate.mockReset();
});
afterEach(cleanup);

describe("VendorDocuments schedule", () => {
  it("never sends a review interval that is not a whole number (T-1677)", async () => {
    const user = userEvent.setup();
    render(<VendorDocuments vendor={{ id: "v1", name: "Deepa Sourcing" } as Vendor} canWrite />);
    await user.click(screen.getByRole("button", { name: "Schedule" }));
    const days = screen.getByLabelText(/^Review every/);
    await user.clear(days);
    await user.type(days, "abc");
    await user.click(screen.getByRole("button", { name: "Save schedule" }));
    for (const [body] of mocks.mutate.mock.calls) expect(Number.isInteger(body.reviewIntervalDays)).toBe(true);
  });

  it("sends a whole number of days", async () => {
    const user = userEvent.setup();
    render(<VendorDocuments vendor={{ id: "v1", name: "Deepa Sourcing" } as Vendor} canWrite />);
    await user.click(screen.getByRole("button", { name: "Schedule" }));
    const days = screen.getByLabelText(/^Review every/);
    await user.clear(days);
    await user.type(days, "180");
    await user.click(screen.getByRole("button", { name: "Save schedule" }));
    expect(mocks.mutate).toHaveBeenCalledWith(expect.objectContaining({ kind: "PAN", reviewIntervalDays: 180 }), expect.anything());
  });
});
