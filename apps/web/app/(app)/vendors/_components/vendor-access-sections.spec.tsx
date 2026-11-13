// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installDomPolyfills } from "@/lib/testing/dom";
import { VendorLogin } from "./vendor-login";
import { VendorSeats } from "./vendor-seats";
import { VendorSuspension } from "./vendor-suspension";
import type { Vendor } from "./queries";

const mocks = vi.hoisted(() => ({
  api: { GET: vi.fn(), POST: vi.fn(), PUT: vi.fn(), PATCH: vi.fn(), DELETE: vi.fn() },
  toast: { success: vi.fn(), error: vi.fn() },
}));
vi.mock("@/lib/api/client", () => ({ api: mocks.api }));
vi.mock("sonner", () => ({ toast: mocks.toast }));

const ok = (data: unknown) => ({ data, error: undefined, response: { ok: true, status: 200 } });
const fail = (status: number, message: string) => ({ data: undefined, error: { message }, response: { ok: false, status } });
const page = (items: unknown[], extra: Record<string, unknown> = {}) => ({ items, total: items.length, page: 1, pageSize: 5, ...extra });

function wrap(ui: ReactNode) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  return render(<QueryClientProvider client={client}>{ui}</QueryClientProvider>);
}
function get(routes: Record<string, unknown>) {
  mocks.api.GET.mockImplementation((path: string) => Promise.resolve((routes[path] ?? ok(page([]))) as never));
}
const vendor = (over: Record<string, unknown> = {}) => ({ id: "v1", name: "Deepa Staffing", status: "ACTIVE", login: null, contactEmail: "deepa@agency.example", suspension: null, ...over }) as unknown as Vendor;

beforeEach(() => {
  installDomPolyfills();
  vi.resetAllMocks();
});
afterEach(cleanup);

describe("VendorLogin", () => {
  it("says there is no login, and gives the Owner or Manager a way to make one", () => {
    wrap(<VendorLogin vendor={vendor()} canWrite />);
    expect(screen.getByText(/No login yet\. Give one so this agency/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Give portal login" })).toBeTruthy();
  });

  it("shows read-only roles no button and no hint to give one", () => {
    wrap(<VendorLogin vendor={vendor()} canWrite={false} />);
    expect(screen.queryByRole("button")).toBeNull();
    expect(screen.queryByText(/Give one so/)).toBeNull();
  });

  it("creates a login with the contact email pre-filled and the generated password", async () => {
    mocks.api.POST.mockResolvedValue(ok({}));
    wrap(<VendorLogin vendor={vendor()} canWrite />);
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "Give portal login" }));
    const email = screen.getByLabelText(/^Login email/) as HTMLInputElement;
    expect(email.value).toBe("deepa@agency.example");
    const password = (screen.getByLabelText(/^First password/) as HTMLInputElement).value;
    expect(password).toHaveLength(12);
    await user.clear(email);
    await user.type(email, "  login@agency.example ");
    await user.click(screen.getByRole("button", { name: "Create login" }));
    await waitFor(() => expect(mocks.api.POST).toHaveBeenCalledWith("/vendors/{id}/login", { params: { path: { id: "v1" } }, body: { email: "login@agency.example", password } }));
    await waitFor(() => expect(mocks.toast.success).toHaveBeenCalledWith("Login created. Share the email and password with the vendor."));
  });

  it("uses an empty email when the vendor has no contact email, and generates a new password on request", async () => {
    wrap(<VendorLogin vendor={vendor({ contactEmail: null })} canWrite />);
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "Give portal login" }));
    expect((screen.getByLabelText(/^Login email/) as HTMLInputElement).value).toBe("");
    const before = (screen.getByLabelText(/^First password/) as HTMLInputElement).value;
    await user.click(screen.getByRole("button", { name: "Generate a password" }));
    expect((screen.getByLabelText(/^First password/) as HTMLInputElement).value).not.toBe(before);
  });

  it("shows the API's 409 when the email already has a login and keeps the form open", async () => {
    mocks.api.POST.mockResolvedValue(fail(409, "That email already signs in to a vendor."));
    wrap(<VendorLogin vendor={vendor()} canWrite />);
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "Give portal login" }));
    await user.click(screen.getByRole("button", { name: "Create login" }));
    expect(await screen.findByText("That email already signs in to a vendor.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Create login" })).toBeTruthy();
  });

  it("shows the existing login and resets only the password", async () => {
    mocks.api.POST.mockResolvedValue(ok({}));
    wrap(<VendorLogin vendor={vendor({ login: { email: "v@agency.example", createdAt: "2026-11-01T10:00:00.000Z" } })} canWrite />);
    expect(screen.getByText("v@agency.example")).toBeTruthy();
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "Reset password" }));
    expect(screen.queryByLabelText(/^Login email/)).toBeNull();
    const password = (screen.getByLabelText(/^New password/) as HTMLInputElement).value;
    await user.click(screen.getAllByRole("button", { name: "Reset password" }).at(-1) as HTMLElement);
    await waitFor(() => expect(mocks.api.POST).toHaveBeenCalledWith("/vendors/{id}/login/reset", { params: { path: { id: "v1" } }, body: { password } }));
    await waitFor(() => expect(mocks.toast.success).toHaveBeenCalledWith("Password reset. Share the new password with the vendor."));
  });

  it("closes the form on Cancel without sending", async () => {
    wrap(<VendorLogin vendor={vendor()} canWrite />);
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "Give portal login" }));
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.queryByLabelText(/^Login email/)).toBeNull();
    expect(mocks.api.POST).not.toHaveBeenCalled();
  });
});

describe("VendorSuspension", () => {
  it("explains an active vendor and offers Suspend to people who may write", () => {
    get({});
    wrap(<VendorSuspension vendor={vendor()} canWrite />);
    expect(screen.getByText(/Not suspended\./)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Suspend" })).toBeTruthy();
  });

  it("hides the buttons from read-only roles but still shows the log", async () => {
    get({
      "/vendors/{id}/status-changes": ok(page([{ id: "c1", fromStatus: "ACTIVE", toStatus: "SUSPENDED", reason: "Duplicate submissions", createdAt: "2026-11-02T10:00:00.000Z", changedBy: { name: "Deepa Owner" } }])),
    });
    wrap(<VendorSuspension vendor={vendor()} canWrite={false} />);
    expect(await screen.findByText("Duplicate submissions")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Suspend" })).toBeNull();
  });

  it("requires a reason, then suspends with the trimmed reason and toasts", async () => {
    get({});
    mocks.api.POST.mockResolvedValue(ok({}));
    wrap(<VendorSuspension vendor={vendor()} canWrite />);
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "Suspend" }));
    const dialog = await screen.findByRole("dialog");
    await user.click(within(dialog).getByRole("button", { name: "Suspend vendor" }));
    expect(await within(dialog).findByText("Give a reason.")).toBeTruthy();
    expect(mocks.api.POST).not.toHaveBeenCalled();
    await user.type(within(dialog).getByLabelText(/^Reason/), "  Duplicate submissions ");
    await user.click(within(dialog).getByRole("button", { name: "Suspend vendor" }));
    await waitFor(() => expect(mocks.api.POST).toHaveBeenCalledWith("/vendors/{id}/suspend", { params: { path: { id: "v1" } }, body: { reason: "Duplicate submissions" } }));
    await waitFor(() => expect(mocks.toast.success).toHaveBeenCalledWith("Deepa Staffing suspended."));
  });

  it("shows the API's sentence when the suspend is refused", async () => {
    get({});
    mocks.api.POST.mockResolvedValue(fail(409, "Already suspended."));
    wrap(<VendorSuspension vendor={vendor()} canWrite />);
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "Suspend" }));
    const dialog = await screen.findByRole("dialog");
    await user.type(within(dialog).getByLabelText(/^Reason/), "x");
    await user.click(within(dialog).getByRole("button", { name: "Suspend vendor" }));
    expect(await within(dialog).findByText("Already suspended.")).toBeTruthy();
    await user.click(within(dialog).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("shows why a suspended vendor is suspended and reinstates it back to Active", async () => {
    get({});
    mocks.api.POST.mockResolvedValue(ok({}));
    const suspended = vendor({ status: "SUSPENDED", suspension: { reason: "Fraud check", at: "2026-11-02T10:00:00.000Z", by: { name: "Deepa Owner" }, previousStatus: "ACTIVE" } });
    wrap(<VendorSuspension vendor={suspended} canWrite />);
    expect(screen.getByText("Fraud check")).toBeTruthy();
    expect(screen.getByText(/The vendor cannot sign in\./)).toBeTruthy();
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "Reinstate" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText(/can sign in again with its current password/)).toBeTruthy();
    await user.type(within(dialog).getByLabelText(/^Reason/), "Cleared");
    await user.click(within(dialog).getByRole("button", { name: "Reinstate vendor" }));
    await waitFor(() => expect(mocks.api.POST).toHaveBeenCalledWith("/vendors/{id}/reinstate", { params: { path: { id: "v1" } }, body: { reason: "Cleared" } }));
    await waitFor(() => expect(mocks.toast.success).toHaveBeenCalledWith("Deepa Staffing reinstated."));
  });

  it("warns when reinstating returns the vendor to a status that still cannot sign in", async () => {
    get({});
    const suspended = vendor({ status: "SUSPENDED", suspension: { reason: "Fraud check", at: "2026-11-02T10:00:00.000Z", by: { name: "Deepa Owner" }, previousStatus: "INACTIVE" } });
    wrap(<VendorSuspension vendor={suspended} canWrite />);
    await userEvent.setup().click(screen.getByRole("button", { name: "Reinstate" }));
    expect(await screen.findByText(/so it still cannot sign in until it is Active/)).toBeTruthy();
  });
});

describe("VendorSeats", () => {
  const seat = (over: Record<string, unknown> = {}) => ({
    id: "s1",
    name: "Deepa Recruiter",
    email: "deepa@agency.example",
    disabled: false,
    submissionsCount: 1,
    openSubmissions: 1,
    maxOpenSubmissions: 5,
    createdAt: "2026-11-01T10:00:00.000Z",
    ...over,
  });

  it("shows an empty hint, and an error with the API's sentence", async () => {
    get({});
    wrap(<VendorSeats vendor={vendor()} canWrite />);
    expect(await screen.findByText(/No seats yet\./)).toBeTruthy();
    cleanup();
    get({ "/vendors/{vendorId}/seats": fail(403, "Not allowed.") });
    wrap(<VendorSeats vendor={vendor()} canWrite />);
    expect(await screen.findByText(/No access|Not allowed\./)).toBeTruthy();
  });

  it("lists seats with status, counts and limit, and shows the history", async () => {
    get({
      "/vendors/{vendorId}/seats": ok(page([seat(), seat({ id: "s2", name: "Deepa Two", disabled: true, submissionsCount: 3, maxOpenSubmissions: null })], { total: 2 })),
      "/vendors/{vendorId}/seats/events": ok(
        page([
          { id: "e1", kind: "CREATED", actorName: "Deepa Vendor", actorKind: "VENDOR", seatName: "Deepa Recruiter", createdAt: "2026-11-01T10:00:00.000Z" },
          { id: "e2", kind: "DISABLED", actorName: "Deepa Owner", actorKind: "STAFF", seatName: "Deepa Two", createdAt: "2026-11-02T10:00:00.000Z" },
        ]),
      ),
    });
    wrap(<VendorSeats vendor={vendor()} canWrite />);
    expect(await screen.findByText("Recruiter seats (2)")).toBeTruthy();
    expect(screen.getByText("Active")).toBeTruthy();
    expect(screen.getByText("Switched off")).toBeTruthy();
    expect(screen.getByText(/open of 5/)).toBeTruthy();
    const history = await screen.findByRole("region", { name: "Seat history" });
    expect(within(history).getByText(/added the seat/)).toBeTruthy();
    expect(within(history).getByText("(vendor)")).toBeTruthy();
    expect(within(history).getByText(/switched off/)).toBeTruthy();
  });

  it("shows read-only roles no buttons", async () => {
    get({ "/vendors/{vendorId}/seats": ok(page([seat()])) });
    wrap(<VendorSeats vendor={vendor()} canWrite={false} />);
    await screen.findByText("Deepa Recruiter");
    expect(screen.queryByRole("button", { name: /Reset password|Switch/ })).toBeNull();
  });

  it("asks before switching a seat off, then toasts", async () => {
    get({ "/vendors/{vendorId}/seats": ok(page([seat()])) });
    mocks.api.POST.mockResolvedValue(ok({}));
    wrap(<VendorSeats vendor={vendor()} canWrite />);
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "Switch off" }));
    expect(await screen.findByText("Switch off Deepa Recruiter?")).toBeTruthy();
    await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Switch off" }));
    await waitFor(() => expect(mocks.api.POST).toHaveBeenCalledWith("/vendors/{vendorId}/seats/{seatId}/disable", { params: { path: { vendorId: "v1", seatId: "s1" } } }));
    await waitFor(() => expect(mocks.toast.success).toHaveBeenCalledWith("Deepa Recruiter is switched off and signed out."));
  });

  it("toasts the API's refusal and closes the confirm", async () => {
    get({ "/vendors/{vendorId}/seats": ok(page([seat()])) });
    mocks.api.POST.mockResolvedValue(fail(409, "Seat already off."));
    wrap(<VendorSeats vendor={vendor()} canWrite />);
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "Switch off" }));
    await user.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Switch off" }));
    await waitFor(() => expect(mocks.toast.error).toHaveBeenCalledWith("Seat already off."));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("switches a seat on straight away", async () => {
    get({ "/vendors/{vendorId}/seats": ok(page([seat({ disabled: true })])) });
    mocks.api.POST.mockResolvedValue(ok({}));
    wrap(<VendorSeats vendor={vendor()} canWrite />);
    await userEvent.setup().click(await screen.findByRole("button", { name: "Switch on" }));
    await waitFor(() => expect(mocks.api.POST).toHaveBeenCalledWith("/vendors/{vendorId}/seats/{seatId}/enable", { params: { path: { vendorId: "v1", seatId: "s1" } } }));
    await waitFor(() => expect(mocks.toast.success).toHaveBeenCalledWith("Deepa Recruiter is switched on."));
  });

  it("resets a password with the generated or typed value, and shows a refusal", async () => {
    get({ "/vendors/{vendorId}/seats": ok(page([seat()])) });
    mocks.api.POST.mockResolvedValueOnce(fail(400, "Password is too weak.")).mockResolvedValueOnce(ok({}));
    wrap(<VendorSeats vendor={vendor()} canWrite />);
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "Reset password" }));
    const dialog = await screen.findByRole("dialog");
    const input = within(dialog).getByLabelText(/^New password/) as HTMLInputElement;
    expect(input.value).toHaveLength(12);
    await user.click(within(dialog).getByRole("button", { name: "Reset password" }));
    expect(await within(dialog).findByText("Password is too weak.")).toBeTruthy();
    await user.click(within(dialog).getByRole("button", { name: "Generate a password" }));
    await user.clear(input);
    await user.type(input, "typed-password-1");
    await user.click(within(dialog).getByRole("button", { name: "Reset password" }));
    await waitFor(() =>
      expect(mocks.api.POST).toHaveBeenLastCalledWith("/vendors/{vendorId}/seats/{seatId}/password", { params: { path: { vendorId: "v1", seatId: "s1" } }, body: { password: "typed-password-1" } }),
    );
    await waitFor(() => expect(mocks.toast.success).toHaveBeenCalledWith("Password reset for Deepa Recruiter. Share the new password with the recruiter."));
  });

  it("cancels the reset dialog without sending", async () => {
    get({ "/vendors/{vendorId}/seats": ok(page([seat()])) });
    wrap(<VendorSeats vendor={vendor()} canWrite />);
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "Reset password" }));
    await user.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(mocks.api.POST).not.toHaveBeenCalled();
  });

  it("pages seats and history", async () => {
    get({
      "/vendors/{vendorId}/seats": ok({ items: [seat()], total: 12, page: 1, pageSize: 5 }),
      "/vendors/{vendorId}/seats/events": ok({ items: [{ id: "e1", kind: "ENABLED", actorName: "Deepa Owner", actorKind: "STAFF", seatName: "Deepa Recruiter", createdAt: "2026-11-02T10:00:00.000Z" }], total: 12, page: 1, pageSize: 5 }),
    });
    wrap(<VendorSeats vendor={vendor()} canWrite />);
    const user = userEvent.setup();
    await screen.findByRole("region", { name: "Seat history" });
    const nexts = screen.getAllByRole("button", { name: /next/i });
    await user.click(nexts[0] as HTMLElement);
    await waitFor(() => expect(mocks.api.GET).toHaveBeenCalledWith("/vendors/{vendorId}/seats", { params: { path: { vendorId: "v1" }, query: { page: 2, pageSize: 5 } } }));
    await user.click(screen.getAllByRole("button", { name: /next/i }).at(-1) as HTMLElement);
    await waitFor(() => expect(mocks.api.GET).toHaveBeenCalledWith("/vendors/{vendorId}/seats/events", { params: { path: { vendorId: "v1" }, query: { page: 2, pageSize: 5 } } }));
  });

  it("shows nothing for an empty history and the API's sentence when the history fails", async () => {
    get({ "/vendors/{vendorId}/seats": ok(page([seat()])), "/vendors/{vendorId}/seats/events": fail(500, "History is down.") });
    wrap(<VendorSeats vendor={vendor()} canWrite />);
    expect(await screen.findByText("History is down.")).toBeTruthy();
    cleanup();
    get({ "/vendors/{vendorId}/seats": ok(page([seat()])) });
    wrap(<VendorSeats vendor={vendor()} canWrite />);
    await screen.findByText("Deepa Recruiter");
    expect(screen.queryByRole("region", { name: "Seat history" })).toBeNull();
  });
});
