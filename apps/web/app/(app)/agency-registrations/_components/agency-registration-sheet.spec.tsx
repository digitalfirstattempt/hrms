// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/errors";
import { installDomPolyfills } from "@/lib/testing/dom";
import { AgencyRegistrationSheet } from "./agency-registration-sheet";

type Mutation = { mutate: ReturnType<typeof vi.fn>; isPending: boolean; error: Error | null };
const mut = (): Mutation => ({ mutate: vi.fn(), isPending: false, error: null });
const h = vi.hoisted(() => ({ one: {} as Record<string, unknown>, approve: undefined as unknown, reject: undefined as unknown }));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock("sonner", () => ({ toast }));
vi.mock("@/lib/api/client", () => ({ api: {} }));
vi.mock("./queries", () => ({
  useAgencyRegistration: () => h.one,
  useApproveAgencyRegistration: () => h.approve,
  useRejectAgencyRegistration: () => h.reject,
}));

let approve: Mutation;
let reject: Mutation;
const reg = (over: Record<string, unknown> = {}) => ({
  id: "r1",
  code: 12,
  agencyName: "Deepa Staffing",
  ownerName: "Deepa",
  email: "deepa@example.com",
  phone: null,
  status: "PENDING_APPROVAL",
  createdAt: "2026-11-12T19:00:00.000Z",
  verifiedAt: "2026-11-12T20:00:00.000Z",
  decidedBy: null,
  decidedAt: null,
  rejectionReason: null,
  agency: null,
  ...over,
});
const loaded = (r: Record<string, unknown>) => ({ data: r, isPending: false, error: null });
const onClose = vi.fn();
const show = (id: string | null = "r1") => render(<AgencyRegistrationSheet id={id} onClose={onClose} />);

beforeEach(() => {
  installDomPolyfills();
  vi.clearAllMocks();
  approve = mut();
  reject = mut();
  h.approve = approve;
  h.reject = reject;
  h.one = loaded(reg());
});
afterEach(cleanup);

describe("AgencyRegistrationSheet reading", () => {
  it("stays closed without an id", () => {
    show(null);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("shows skeletons then an error", () => {
    h.one = { data: undefined, isPending: true, error: null };
    const first = show();
    expect(screen.queryByText("Deepa Staffing")).toBeNull();
    first.unmount();
    h.one = { data: undefined, isPending: false, error: new ApiError(404, ["Request not found."]) };
    show();
    expect(screen.getByText(/Request not found/)).toBeTruthy();
  });

  it("prints the request with India dates and a dash for a missing mobile", () => {
    show();
    expect(screen.getByText("Deepa Staffing")).toBeTruthy();
    expect(screen.getByText("deepa@example.com")).toBeTruthy();
    expect(screen.getByText("—")).toBeTruthy();
    // 19:00 UTC on the 12th is the 13th in India.
    expect(screen.getAllByText(/13 Nov 2026/).length).toBeGreaterThan(0);
    expect(screen.getByText("Waiting for approval")).toBeTruthy();
  });

  it("shows the mobile and who decided on a rejected request with its reason", () => {
    h.one = loaded(
      reg({
        status: "REJECTED",
        phone: "9876543210",
        decidedBy: { name: "Asha" },
        decidedAt: "2026-11-13T05:00:00.000Z",
        rejectionReason: "Not a real agency",
      }),
    );
    show();
    expect(screen.getByText("9876543210")).toBeTruthy();
    expect(screen.getByText(/Asha/)).toBeTruthy();
    expect(screen.getByText("Not a real agency")).toBeTruthy();
    expect(screen.queryByText("Decision")).toBeNull();
  });

  it("names the workspace created for an approved request", () => {
    h.one = loaded(reg({ status: "APPROVED", agency: { name: "Deepa Staffing", code: 5 } }));
    show();
    expect(screen.getByText(/was created/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Approve/ })).toBeNull();
  });

  it("says the email is not confirmed yet", () => {
    h.one = loaded(reg({ status: "PENDING_VERIFICATION", verifiedAt: null }));
    show();
    expect(screen.getByText("Not yet")).toBeTruthy();
  });
});

describe("AgencyRegistrationSheet deciding", () => {
  it("approves a verified request", async () => {
    const user = userEvent.setup();
    show();
    await user.click(screen.getByRole("button", { name: /Approve and create workspace/ }));
    approve.mutate.mock.calls[0][1].onSuccess();
    expect(toast.success).toHaveBeenCalledWith("Approved. The agency workspace was created.");
  });

  it("shows the API's sentence when approving fails, and the approving state", () => {
    approve.error = new ApiError(409, ["Already approved."]);
    approve.isPending = true;
    show();
    expect(screen.getByText("Already approved.")).toBeTruthy();
    expect((screen.getByRole("button", { name: /Approving…/ }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("cannot approve before the email is confirmed but can still reject", () => {
    h.one = loaded(reg({ status: "PENDING_VERIFICATION", verifiedAt: null }));
    show();
    expect(screen.getByText(/has not confirmed their email/)).toBeTruthy();
    expect((screen.getByRole("button", { name: /Approve and create workspace/ }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole("button", { name: /Reject/ }) as HTMLButtonElement).disabled).toBe(false);
  });

  it("rejects with a trimmed reason", async () => {
    const user = userEvent.setup();
    show();
    await user.click(screen.getByRole("button", { name: /Reject/ }));
    await user.type(screen.getByLabelText(/^Reason for rejection/), "  Duplicate  ");
    await user.click(screen.getByRole("button", { name: "Reject" }));
    expect(reject.mutate.mock.calls[0][0]).toBe("Duplicate");
    reject.mutate.mock.calls[0][1].onSuccess();
    expect(toast.success).toHaveBeenCalledWith("Request rejected.");
  });

  it("requires a reason and can be cancelled", async () => {
    const user = userEvent.setup();
    show();
    await user.click(screen.getByRole("button", { name: /Reject/ }));
    await user.click(screen.getByRole("button", { name: "Reject" }));
    expect(reject.mutate).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.getByRole("button", { name: /Approve and create workspace/ })).toBeTruthy();
  });

  it("shows the API's sentence and a saving state for a rejection", async () => {
    const user = userEvent.setup();
    reject.error = new ApiError(409, ["Already decided."]);
    reject.isPending = true;
    show();
    await user.click(screen.getByRole("button", { name: /Reject/ }));
    expect(screen.getByText("Already decided.")).toBeTruthy();
    expect((screen.getByRole("button", { name: "Saving…" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("closes through the sheet's close control", async () => {
    const user = userEvent.setup();
    show();
    await user.keyboard("{Escape}");
    expect(onClose).toHaveBeenCalled();
  });
});
