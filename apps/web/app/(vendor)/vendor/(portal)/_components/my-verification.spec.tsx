// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  canSubmit: true,
  mutate: vi.fn(),
}));

vi.mock("@/lib/vendor-session", () => ({ useCurrentVendor: () => ({ agencyName: "Kumar Staffing", isMain: true }) }));
vi.mock("./queries", () => ({
  usePortalVerification: () => ({
    data: {
      onboardingState: "NOT_SUBMITTED",
      vendorType: "COMPANY",
      steps: [],
      submission: {
        canSubmit: mocks.canSubmit,
        agreementAccepted: true,
        documents: [
          { label: "PAN card", ready: true },
          { label: "Bank proof", ready: true },
        ],
        identity: [
          { label: "Company PAN", ready: true },
          { label: "Bank account number", ready: mocks.canSubmit },
        ],
      },
    },
    error: null,
    isPending: false,
  }),
  useSubmitForApproval: () => ({ mutate: mocks.mutate, isPending: false, error: null }),
  usePortalAgreement: () => ({ data: { acceptedVersion: 3 }, error: null, isPending: false }),
}));
vi.mock("@/lib/pipeline-config", () => ({ useStageName: () => (stage: string) => stage }));
vi.mock("sonner", () => ({ toast: { success: vi.fn() } }));

import { MyVerification } from "./my-verification";

beforeEach(() => {
  mocks.canSubmit = true;
  mocks.mutate.mockReset();
});
afterEach(cleanup);

describe("MyVerification submit for approval (T-2302)", () => {
  it("opens a confirmation with the agreement version and does not submit on click", async () => {
    const user = userEvent.setup();
    render(<MyVerification />);
    await user.click(screen.getByRole("button", { name: /Submit for approval/ }));
    expect(screen.getByText(/Vendor agreement version 3 accepted/)).toBeTruthy();
    expect(screen.getByText(/PAN card, Bank proof/)).toBeTruthy();
    expect(mocks.mutate).not.toHaveBeenCalled();
  });

  it("Cancel closes the dialog without calling the API", async () => {
    const user = userEvent.setup();
    render(<MyVerification />);
    await user.click(screen.getByRole("button", { name: /Submit for approval/ }));
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(mocks.mutate).not.toHaveBeenCalled();
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("Confirm calls submit once", async () => {
    const user = userEvent.setup();
    render(<MyVerification />);
    await user.click(screen.getByRole("button", { name: /Submit for approval/ }));
    await user.click(screen.getByRole("button", { name: "Confirm and submit" }));
    expect(mocks.mutate).toHaveBeenCalledTimes(1);
  });

  it("cannot open the dialog while a document is missing", async () => {
    mocks.canSubmit = false;
    const user = userEvent.setup();
    render(<MyVerification />);
    const button = screen.getByRole("button", { name: /Submit for approval/ }) as HTMLButtonElement;
    expect(button.disabled).toBe(true);
    await user.click(button);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("lists each identity detail of the type as done or missing (T-2340)", () => {
    mocks.canSubmit = false;
    render(<MyVerification />);
    expect(screen.getByText("Company PAN").parentElement?.textContent).toContain("(done)");
    expect(screen.getByText("Bank account number").parentElement?.textContent).toContain("(missing)");
    expect(screen.getByText(/Add a missing number under Your details/)).toBeTruthy();
  });
});
