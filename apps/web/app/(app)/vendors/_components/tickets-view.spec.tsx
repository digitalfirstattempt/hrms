// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installDomPolyfills } from "@/lib/testing/dom";
import { TicketsView } from "./tickets-view";

const mocks = vi.hoisted(() => ({
  api: { GET: vi.fn(), POST: vi.fn(), PUT: vi.fn(), PATCH: vi.fn(), DELETE: vi.fn() },
  q: new URLSearchParams(),
  setParams: vi.fn(),
  role: "BOSS",
  toast: { success: vi.fn(), error: vi.fn() },
  saveBlob: vi.fn(),
}));
vi.mock("@/lib/api/client", () => ({ api: mocks.api }));
vi.mock("sonner", () => ({ toast: mocks.toast }));
vi.mock("@/lib/save-blob", () => ({ saveBlob: mocks.saveBlob }));
vi.mock("@/lib/session", () => ({ useCurrentUser: () => ({ id: "me", role: mocks.role }) }));
vi.mock("@/lib/list-params", () => ({ useListParams: () => ({ searchParams: mocks.q, page: Number(mocks.q.get("page") ?? 1), get: (k: string) => mocks.q.get(k) ?? "", setParams: mocks.setParams }) }));

const ok = (data: unknown) => ({ data, error: undefined, response: { ok: true, status: 200 } });
const fail = (status: number, message: string) => ({ data: undefined, error: { message }, response: { ok: false, status } });
const ticket = (over: Record<string, unknown> = {}) => ({
  id: "t1",
  code: 5,
  kind: "PAYOUT",
  subject: "Payout not received",
  description: "The candidate joined on 3 Nov.",
  status: "OPEN",
  createdAt: "2026-11-10T10:00:00.000Z",
  vendor: { id: "v1", name: "Deepa Staffing" },
  candidate: null,
  payout: { code: 3, amountPaise: 500000 },
  canAct: true,
  resolutionNote: null,
  evidence: [],
  steps: [{ id: "s1", toStatus: "OPEN", note: null, at: "2026-11-10T10:00:00.000Z", byVendor: true, by: null }],
  ...over,
});
const list = (items: unknown[], total = items.length) => mocks.api.GET.mockResolvedValue(ok({ items, total, page: 1, pageSize: 20 }));

function renderView() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <TicketsView />
    </QueryClientProvider>,
  );
}
async function choose(user: ReturnType<typeof userEvent.setup>, trigger: HTMLElement, option: string) {
  await user.click(trigger);
  await user.click(await screen.findByRole("option", { name: option }));
}

beforeEach(() => {
  installDomPolyfills();
  vi.resetAllMocks();
  mocks.q = new URLSearchParams();
  mocks.role = "BOSS";
  list([]);
});
afterEach(cleanup);

describe("TicketsView list", () => {
  it("shows No access to a role that cannot open Vendors", () => {
    mocks.role = "RECRUITER";
    renderView();
    expect(screen.getByText("No access")).toBeTruthy();
    expect(mocks.api.GET).not.toHaveBeenCalled();
  });

  it("lists tickets with code, vendor, what they are about and status", async () => {
    list([ticket(), ticket({ id: "t2", code: 6, kind: "SUBMISSION", payout: null, candidate: { name: "Deepa Candidate" }, status: "RESOLVED" }), ticket({ id: "t3", code: 7, payout: null })]);
    renderView();
    expect(await screen.findByText("VTK-0005")).toBeTruthy();
    expect(screen.getByText("Payout VPY-0003")).toBeTruthy();
    expect(screen.getByText("Deepa Candidate")).toBeTruthy();
    expect(screen.getAllByText("Deepa Staffing").length).toBeGreaterThan(0);
  });

  it("shows empty, filtered-empty and error states", async () => {
    renderView();
    expect(await screen.findByText("No tickets yet")).toBeTruthy();
    cleanup();
    mocks.q = new URLSearchParams("q=zzz&status=OPEN&kind=PAYOUT");
    renderView();
    expect(await screen.findByText("No tickets match these filters")).toBeTruthy();
    expect(mocks.api.GET).toHaveBeenCalledWith("/vendor-tickets", { params: { query: { q: "zzz", status: "OPEN", kind: "PAYOUT", page: 1, pageSize: 20 } } });
    cleanup();
    mocks.api.GET.mockResolvedValue(fail(500, "Tickets are down."));
    renderView();
    expect(await screen.findByText("Tickets are down.")).toBeTruthy();
  });

  it("ignores unknown filter values", async () => {
    mocks.q = new URLSearchParams("status=NOPE&kind=NOPE");
    renderView();
    await screen.findByText("No tickets yet");
    expect(mocks.api.GET).toHaveBeenCalledWith("/vendor-tickets", { params: { query: { q: undefined, status: undefined, kind: undefined, page: 1, pageSize: 20 } } });
  });

  it("puts status, kind, search and page into the URL", async () => {
    list([ticket()], 45);
    renderView();
    const user = userEvent.setup();
    await choose(user, await screen.findByRole("combobox", { name: "Filter by status" }), "In review");
    expect(mocks.setParams).toHaveBeenCalledWith({ status: "IN_REVIEW", page: null });
    await choose(user, screen.getByRole("combobox", { name: "Filter by kind" }), "Payout");
    expect(mocks.setParams).toHaveBeenCalledWith({ kind: "PAYOUT", page: null });
    await user.type(screen.getByLabelText("Search tickets"), "bank{Enter}");
    expect(mocks.setParams).toHaveBeenCalledWith({ q: "bank", page: null });
    await user.click(screen.getByRole("button", { name: /next/i }));
    expect(mocks.setParams).toHaveBeenCalledWith({ page: "2" });
  });

  it("clears the filters back to all", async () => {
    mocks.q = new URLSearchParams("status=OPEN&kind=PAYOUT");
    list([ticket()]);
    renderView();
    const user = userEvent.setup();
    await choose(user, await screen.findByRole("combobox", { name: "Filter by status" }), "All statuses");
    expect(mocks.setParams).toHaveBeenCalledWith({ status: null, page: null });
    await choose(user, screen.getByRole("combobox", { name: "Filter by kind" }), "All kinds");
    expect(mocks.setParams).toHaveBeenCalledWith({ kind: null, page: null });
  });
});

describe("TicketSheet", () => {
  async function open(over: Record<string, unknown> = {}) {
    list([ticket(over)]);
    renderView();
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "Open ticket VTK-0005" }));
    return { user, sheet: await screen.findByRole("dialog") };
  }

  it("shows what the vendor says, the payout, the history and the decision actions to someone who can act", async () => {
    const { sheet } = await open();
    expect(within(sheet).getByText("The candidate joined on 3 Nov.")).toBeTruthy();
    expect(within(sheet).getByText(/Payout/, { selector: "span" })).toBeTruthy();
    expect(within(sheet).getByRole("list", { name: "Ticket history" })).toBeTruthy();
    expect(within(sheet).getByRole("button", { name: "Take into review" })).toBeTruthy();
    expect(within(sheet).getByRole("button", { name: "Decide" })).toBeTruthy();
  });

  it("shows a candidate ticket and hides the actions when the API says the person cannot act", async () => {
    const { sheet } = await open({ kind: "SUBMISSION", payout: null, candidate: { name: "Deepa Candidate" }, canAct: false });
    expect(within(sheet).getByText("Candidate: Deepa Candidate")).toBeTruthy();
    expect(within(sheet).queryByRole("region", { name: "Actions" })).toBeNull();
    expect(within(sheet).queryByLabelText("Add evidence")).toBeNull();
  });

  it("offers Decide but not Take into review once the ticket is in review", async () => {
    const { sheet } = await open({ status: "IN_REVIEW" });
    expect(within(sheet).queryByRole("button", { name: "Take into review" })).toBeNull();
    expect(within(sheet).getByRole("button", { name: "Decide" })).toBeTruthy();
  });

  it("takes into review with an optional note, as null when empty", async () => {
    mocks.api.POST.mockResolvedValue(ok({}));
    const { user, sheet } = await open();
    await user.click(within(sheet).getByRole("button", { name: "Take into review" }));
    await user.click(within(within(sheet).getByRole("form", { name: "Take into review" })).getByRole("button", { name: "Take into review" }));
    await waitFor(() => expect(mocks.api.POST).toHaveBeenCalledWith("/vendor-tickets/{id}/review", { params: { path: { id: "t1" } }, body: { note: null } }));
    await waitFor(() => expect(mocks.toast.success).toHaveBeenCalledWith("Ticket is in review."));
  });

  it("sends the review note trimmed, and shows the API's refusal", async () => {
    mocks.api.POST.mockResolvedValueOnce(fail(409, "Already in review.")).mockResolvedValueOnce(ok({}));
    const { user, sheet } = await open();
    await user.click(within(sheet).getByRole("button", { name: "Take into review" }));
    const form = within(sheet).getByRole("form", { name: "Take into review" });
    await user.type(within(form).getByLabelText("Note to the vendor"), "  Checking with the bank ");
    await user.click(within(form).getByRole("button", { name: "Take into review" }));
    expect(await within(sheet).findByText("Already in review.")).toBeTruthy();
    await user.click(within(form).getByRole("button", { name: "Take into review" }));
    await waitFor(() => expect(mocks.api.POST).toHaveBeenLastCalledWith("/vendor-tickets/{id}/review", { params: { path: { id: "t1" } }, body: { note: "Checking with the bank" } }));
  });

  it("records a resolution with the note, and a rejection when chosen", async () => {
    mocks.api.POST.mockResolvedValue(ok({}));
    const { user, sheet } = await open();
    await user.click(within(sheet).getByRole("button", { name: "Decide" }));
    let form = within(sheet).getByRole("form", { name: "Decide ticket" });
    await user.type(within(form).getByLabelText(/^Note to the vendor/), "Paid on 5 Nov.");
    await user.click(within(form).getByRole("button", { name: "Record decision" }));
    await waitFor(() => expect(mocks.api.POST).toHaveBeenCalledWith("/vendor-tickets/{id}/resolve", { params: { path: { id: "t1" } }, body: { outcome: "RESOLVED", note: "Paid on 5 Nov." } }));
    await waitFor(() => expect(mocks.toast.success).toHaveBeenCalledWith("Ticket resolved."));
    await user.click(await within(sheet).findByRole("button", { name: "Decide" }));
    form = within(sheet).getByRole("form", { name: "Decide ticket" });
    await choose(user, within(form).getByRole("combobox"), "Rejected");
    await user.type(within(form).getByLabelText(/^Note to the vendor/), "Not valid.");
    await user.click(within(form).getByRole("button", { name: "Record decision" }));
    await waitFor(() => expect(mocks.toast.success).toHaveBeenCalledWith("Ticket rejected."));
  });

  it("shows the API's sentence when a decision is refused, and Cancel returns to the actions", async () => {
    mocks.api.POST.mockResolvedValue(fail(403, "Only the Owner can decide payout tickets."));
    const { user, sheet } = await open();
    await user.click(within(sheet).getByRole("button", { name: "Decide" }));
    const form = within(sheet).getByRole("form", { name: "Decide ticket" });
    await user.type(within(form).getByLabelText(/^Note to the vendor/), "x");
    await user.click(within(form).getByRole("button", { name: "Record decision" }));
    expect(await within(sheet).findByText("Only the Owner can decide payout tickets.")).toBeTruthy();
    await user.click(within(form).getByRole("button", { name: "Cancel" }));
    expect(within(sheet).getByRole("button", { name: "Decide" })).toBeTruthy();
  });

  it("adds evidence to a live ticket and refuses a wrong type", async () => {
    mocks.api.POST.mockResolvedValue(ok({}));
    const { user, sheet } = await open();
    const input = within(sheet).getByLabelText("Add evidence") as HTMLInputElement;
    await userEvent.setup({ applyAccept: false }).upload(input, new File(["x"], "a.exe", { type: "application/octet-stream" }));
    expect(within(sheet).getByText("The document must be a PDF, JPG or PNG file.")).toBeTruthy();
    await user.upload(input, new File(["%PDF"], "proof.pdf", { type: "application/pdf" }));
    await user.click(within(sheet).getByRole("button", { name: "Upload" }));
    await waitFor(() => expect(mocks.api.POST).toHaveBeenCalledWith("/vendor-tickets/{id}/evidence", expect.objectContaining({ params: { path: { id: "t1" } } })));
    await waitFor(() => expect(mocks.toast.success).toHaveBeenCalledWith("Evidence added."));
  });

  it("downloads evidence and toasts when it fails", async () => {
    const evidence = [{ id: "e1", fileName: "proof.pdf", sizeBytes: 1024, uploadedAt: "2026-11-10T10:00:00.000Z", byVendor: true }];
    mocks.api.GET.mockImplementation((path: string) => Promise.resolve(path === "/vendor-tickets" ? ok({ items: [ticket({ evidence })], total: 1, page: 1, pageSize: 20 }) : ok(new Blob(["x"]))));
    renderView();
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "Open ticket VTK-0005" }));
    await user.click(await screen.findByRole("button", { name: "Download proof.pdf" }));
    await waitFor(() => expect(mocks.saveBlob).toHaveBeenCalledWith(expect.any(Blob), "proof.pdf"));
    mocks.api.GET.mockImplementation((path: string) => Promise.resolve(path === "/vendor-tickets" ? ok({ items: [ticket({ evidence })], total: 1, page: 1, pageSize: 20 }) : fail(404, "File gone.")));
    await user.click(screen.getByRole("button", { name: "Download proof.pdf" }));
    await waitFor(() => expect(mocks.toast.error).toHaveBeenCalledWith("File gone."));
  });
});
