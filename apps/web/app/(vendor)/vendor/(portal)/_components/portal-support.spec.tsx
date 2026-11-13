// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installDomPolyfills } from "@/lib/testing/dom";
import { MyDocumentRequests } from "./my-document-requests";
import { MyTickets } from "./my-tickets";

const mocks = vi.hoisted(() => ({
  api: { GET: vi.fn(), POST: vi.fn(), PUT: vi.fn(), PATCH: vi.fn(), DELETE: vi.fn() },
  q: new URLSearchParams(),
  setParams: vi.fn(),
  toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() },
  saveBlob: vi.fn(),
  isMain: true,
}));
vi.mock("@/lib/api/client", () => ({ api: mocks.api }));
vi.mock("sonner", () => ({ toast: mocks.toast }));
vi.mock("@/lib/save-blob", () => ({ saveBlob: mocks.saveBlob }));
vi.mock("@/lib/vendor-session", async () => {
  const actual = await vi.importActual<typeof import("@/lib/vendor-session")>("@/lib/vendor-session");
  return { ...actual, useCurrentVendor: () => ({ id: "v1", name: "Deepa Staffing", isMain: mocks.isMain }) };
});
vi.mock("@/lib/list-params", async () => {
  const actual = await vi.importActual<typeof import("@/lib/list-params")>("@/lib/list-params");
  return { ...actual, useListParams: () => ({ searchParams: mocks.q, page: 1, get: (k: string) => mocks.q.get(k) ?? "", setParams: mocks.setParams }) };
});
const ok = (data: unknown) => ({ data, error: undefined, response: { ok: true, status: 200 } });
const fail = (status: number, message: string) => ({ data: undefined, error: { message }, response: { ok: false, status } });
const page = (items: unknown[], extra: Record<string, unknown> = {}) => ({ items, total: items.length, page: 1, pageSize: 20, ...extra });

function wrap(ui: ReactNode) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  return render(<QueryClientProvider client={client}>{ui}</QueryClientProvider>);
}
function get(routes: Record<string, unknown>) {
  mocks.api.GET.mockImplementation((path: string) => Promise.resolve((routes[path] ?? ok(page([]))) as never));
}

beforeEach(() => {
  installDomPolyfills();
  vi.resetAllMocks();
  mocks.q = new URLSearchParams();
  mocks.isMain = true;
});
afterEach(cleanup);

describe("MyTickets", () => {
  const ticket = (over: Record<string, unknown> = {}) => ({
    id: "t1",
    code: 5,
    kind: "PAYOUT",
    subject: "Payout not received",
    description: "The candidate joined on 3 Nov.",
    status: "OPEN",
    createdAt: "2026-11-10T10:00:00.000Z",
    candidate: null,
    payout: { code: 3, amountPaise: 500000 },
    resolutionNote: null,
    evidence: [],
    steps: [{ id: "s1", toStatus: "OPEN", note: null, at: "2026-11-10T10:00:00.000Z", byVendor: true, by: null }],
    ...over,
  });

  it("lists tickets, and shows empty, error and paging", async () => {
    get({ "/vendor-portal/tickets": ok(page([ticket()])) });
    wrap(<MyTickets />);
    expect(await screen.findByRole("article", { name: "Ticket VTK-0005" })).toBeTruthy();
    cleanup();
    get({});
    wrap(<MyTickets />);
    expect(await screen.findByText("No tickets yet")).toBeTruthy();
    cleanup();
    get({ "/vendor-portal/tickets": fail(500, "Tickets are down.") });
    wrap(<MyTickets />);
    expect(await screen.findByText("Tickets are down.")).toBeTruthy();
    cleanup();
    get({ "/vendor-portal/tickets": ok({ items: [ticket()], total: 45, page: 1, pageSize: 20 }) });
    wrap(<MyTickets />);
    await userEvent.setup().click(await screen.findByRole("button", { name: /next/i }));
    expect(mocks.setParams).toHaveBeenCalledWith({ tpage: "2" });
  });

  it("opens a ticket to read it, its decision and its history", async () => {
    get({ "/vendor-portal/tickets": ok(page([ticket({ status: "RESOLVED", resolutionNote: "Paid on 12 Nov.", candidate: { name: "Deepa Candidate" } })])) });
    wrap(<MyTickets />);
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: /Open ticket VTK-0005/ }));
    const sheet = await screen.findByRole("dialog");
    expect(within(sheet).getByText("The candidate joined on 3 Nov.")).toBeTruthy();
    expect(within(sheet).getByText("Candidate: Deepa Candidate")).toBeTruthy();
    expect(within(sheet).getByRole("region", { name: "Decision" }).textContent).toContain("Paid on 12 Nov.");
    expect(within(sheet).getByRole("list", { name: "Ticket history" })).toBeTruthy();
    expect(within(sheet).queryByLabelText("Add evidence")).toBeNull();
  });

  it("adds evidence to a live ticket and refuses a wrong type", async () => {
    get({ "/vendor-portal/tickets": ok(page([ticket()])) });
    mocks.api.POST.mockResolvedValue(ok({}));
    wrap(<MyTickets />);
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: /Open ticket VTK-0005/ }));
    const input = (await screen.findByLabelText("Add evidence")) as HTMLInputElement;
    await userEvent.setup({ applyAccept: false }).upload(input, new File(["x"], "a.exe", { type: "application/octet-stream" }));
    expect(screen.getByText("The document must be a PDF, JPG or PNG file.")).toBeTruthy();
    expect(mocks.api.POST).not.toHaveBeenCalled();
    await user.upload(input, new File(["%PDF"], "proof.pdf", { type: "application/pdf" }));
    await user.click(screen.getByRole("button", { name: "Upload" }));
    await waitFor(() => expect(mocks.api.POST).toHaveBeenCalledWith("/vendor-portal/tickets/{id}/evidence", expect.objectContaining({ params: { path: { id: "t1" } } })));
    await waitFor(() => expect(mocks.toast.success).toHaveBeenCalledWith("Evidence added."));
  });

  it("shows the API's sentence when evidence is refused", async () => {
    get({ "/vendor-portal/tickets": ok(page([ticket()])) });
    mocks.api.POST.mockResolvedValue(fail(409, "A ticket holds at most 5 files."));
    wrap(<MyTickets />);
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: /Open ticket VTK-0005/ }));
    await user.upload((await screen.findByLabelText("Add evidence")) as HTMLInputElement, new File(["%PDF"], "proof.pdf", { type: "application/pdf" }));
    await user.click(screen.getByRole("button", { name: "Upload" }));
    expect(await screen.findByText("A ticket holds at most 5 files.")).toBeTruthy();
  });

  it("downloads evidence, and toasts when the download fails", async () => {
    const evidence = [{ id: "e1", fileName: "proof.pdf", sizeBytes: 1024, uploadedAt: "2026-11-10T10:00:00.000Z", byVendor: true }];
    mocks.api.GET.mockImplementation((path: string) => Promise.resolve(path === "/vendor-portal/tickets" ? ok(page([ticket({ evidence })])) : ok(new Blob(["x"]))));
    wrap(<MyTickets />);
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: /Open ticket VTK-0005/ }));
    await user.click(await screen.findByRole("button", { name: "Download proof.pdf" }));
    await waitFor(() => expect(mocks.saveBlob).toHaveBeenCalledWith(expect.any(Blob), "proof.pdf"));
    mocks.api.GET.mockImplementation((path: string) => Promise.resolve(path === "/vendor-portal/tickets" ? ok(page([ticket({ evidence })])) : fail(404, "File gone.")));
    await user.click(screen.getByRole("button", { name: "Download proof.pdf" }));
    await waitFor(() => expect(mocks.toast.error).toHaveBeenCalledWith("File gone."));
  });

  it("raises a ticket from the sheet and opens the new ticket", async () => {
    mocks.api.GET.mockImplementation((path: string) =>
      Promise.resolve(
        path === "/vendor-portal/payouts"
          ? ok(page([{ id: "p1", code: 3, candidateName: "Deepa Joined", amountPaise: 500000, dueOn: "2026-12-01" }]))
          : path === "/vendor-portal/tickets"
            ? ok(page([ticket({ subject: "Payout not received" })]))
            : ok(page([])),
      ),
    );
    mocks.api.POST.mockResolvedValue(ok(ticket()));
    wrap(<MyTickets />);
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: /Raise a ticket/ }));
    await user.click(await screen.findByRole("button", { name: /Deepa Joined/ }));
    await user.type(screen.getByLabelText(/^Subject/), "Payout not received");
    await user.type(screen.getByLabelText(/^What is wrong/), "Unpaid.");
    await user.click(screen.getByRole("button", { name: "Raise ticket" }));
    await waitFor(() => expect(mocks.toast.success).toHaveBeenCalledWith("Ticket raised."));
    expect(await screen.findByText("Payout ticket, raised", { exact: false })).toBeTruthy();
  });

  it("opens the raise sheet from the button", async () => {
    get({});
    wrap(<MyTickets />);
    await userEvent.setup().click(await screen.findByRole("button", { name: /Raise a ticket/ }));
    expect(await screen.findByText("Tell First Attempt what looks wrong. You can attach proof once the ticket is raised.")).toBeTruthy();
  });
});

describe("MyDocumentRequests", () => {
  const request = (over: Record<string, unknown> = {}) => ({
    id: "d1",
    label: "PAN card",
    status: "REQUESTED",
    canUpload: true,
    history: [{ id: "h1", kind: "REQUESTED", byVendor: false, comment: "Please send a clear copy.", at: "2026-11-10T10:00:00.000Z", fileVersion: null }],
    files: [],
    ...over,
  });

  it("renders nothing when there are no requests", async () => {
    get({ "/vendor-portal/document-requests": ok(page([])) });
    const { container } = wrap(<MyDocumentRequests />);
    await waitFor(() => expect(container.textContent).toBe(""));
  });

  it("shows the API's error with a retry", async () => {
    get({ "/vendor-portal/document-requests": fail(500, "Requests are down.") });
    wrap(<MyDocumentRequests />);
    expect(await screen.findByText("Requests are down.")).toBeTruthy();
    get({ "/vendor-portal/document-requests": ok(page([request()])) });
    await userEvent.setup().click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText("PAN card")).toBeTruthy();
  });

  it.each([
    ["REQUESTED", "First Attempt asked for this document. Send the file below."],
    ["SUBMITTED", "Your file is with First Attempt for review."],
    ["CORRECTION_NEEDED", "First Attempt needs a corrected file. Read the comment and send it again below."],
    ["ACCEPTED", "Accepted. Nothing more to do."],
    ["CANCELLED", "First Attempt withdrew this request."],
  ])("tells the vendor what %s means", async (status, text) => {
    get({ "/vendor-portal/document-requests": ok(page([request({ status, canUpload: false })])) });
    wrap(<MyDocumentRequests />);
    expect(await screen.findByText(text)).toBeTruthy();
    expect(screen.queryByLabelText(/Send the file|Send a corrected file/)).toBeNull();
  });

  it("shows the history with 'You' for the vendor's own events and the file version", async () => {
    get({
      "/vendor-portal/document-requests": ok(
        page([
          request({
            history: [
              { id: "h1", kind: "REQUESTED", byVendor: false, comment: null, at: "2026-11-10T10:00:00.000Z", fileVersion: null },
              { id: "h2", kind: "SUBMITTED", byVendor: true, comment: null, at: "2026-11-11T10:00:00.000Z", fileVersion: 1 },
            ],
          }),
        ]),
      ),
    });
    wrap(<MyDocumentRequests />);
    const history = await screen.findByRole("list", { name: "History" });
    expect(within(history).getByText("First Attempt: Document requested")).toBeTruthy();
    expect(within(history).getByText("You: File submitted (version 1)")).toBeTruthy();
  });

  it("sends the file, with the exact route, and toasts", async () => {
    get({ "/vendor-portal/document-requests": ok(page([request()])) });
    mocks.api.POST.mockResolvedValue(ok({}));
    wrap(<MyDocumentRequests />);
    const user = userEvent.setup();
    await user.upload((await screen.findByLabelText("Send the file")) as HTMLInputElement, new File(["%PDF"], "pan.pdf", { type: "application/pdf" }));
    await user.click(screen.getByRole("button", { name: "Send file" }));
    await waitFor(() => expect(mocks.api.POST).toHaveBeenCalledWith("/vendor-portal/document-requests/{id}/file", expect.objectContaining({ params: { path: { id: "d1" } } })));
    await waitFor(() => expect(mocks.toast.success).toHaveBeenCalledWith("File sent."));
  });

  it("sends a corrected file when a correction was asked", async () => {
    get({ "/vendor-portal/document-requests": ok(page([request({ status: "CORRECTION_NEEDED" })])) });
    mocks.api.POST.mockResolvedValue(ok({}));
    wrap(<MyDocumentRequests />);
    const user = userEvent.setup();
    await user.upload((await screen.findByLabelText("Send a corrected file")) as HTMLInputElement, new File(["%PDF"], "pan.pdf", { type: "application/pdf" }));
    await user.click(screen.getByRole("button", { name: "Send corrected file" }));
    await waitFor(() => expect(mocks.toast.success).toHaveBeenCalledWith("Corrected file sent."));
  });

  it("refuses a wrong type, an empty file and one over 2 MB, keeping Send off", async () => {
    get({ "/vendor-portal/document-requests": ok(page([request()])) });
    wrap(<MyDocumentRequests />);
    const lax = userEvent.setup({ applyAccept: false });
    const input = (await screen.findByLabelText("Send the file")) as HTMLInputElement;
    await lax.upload(input, new File(["x"], "pan.txt", { type: "text/plain" }));
    expect(screen.getByText("The document must be a PDF, JPG or PNG file.")).toBeTruthy();
    await lax.upload(input, new File([], "pan.pdf", { type: "application/pdf" }));
    expect(screen.getByText("The document is empty.")).toBeTruthy();
    await lax.upload(input, new File([new Uint8Array(3 * 1024 * 1024)], "pan.pdf", { type: "application/pdf" }));
    expect(screen.getByText("The document must be 2 MB or smaller.")).toBeTruthy();
    expect((screen.getByRole("button", { name: "Send file" }) as HTMLButtonElement).disabled).toBe(true);
    expect(mocks.api.POST).not.toHaveBeenCalled();
  });

  it("shows the API's sentence when the upload is refused", async () => {
    get({ "/vendor-portal/document-requests": ok(page([request()])) });
    mocks.api.POST.mockResolvedValue(fail(409, "This request is already accepted."));
    wrap(<MyDocumentRequests />);
    const user = userEvent.setup();
    await user.upload((await screen.findByLabelText("Send the file")) as HTMLInputElement, new File(["%PDF"], "pan.pdf", { type: "application/pdf" }));
    await user.click(screen.getByRole("button", { name: "Send file" }));
    expect(await screen.findByText("This request is already accepted.")).toBeTruthy();
  });

  it("downloads an earlier version and toasts when it fails", async () => {
    const files = [{ id: "f1", version: 1, fileName: "pan.pdf", sizeBytes: 1024, uploadedAt: "2026-11-11T10:00:00.000Z" }];
    mocks.api.GET.mockImplementation((path: string) => Promise.resolve(path === "/vendor-portal/document-requests" ? ok(page([request({ files })])) : ok(new Blob(["x"]))));
    wrap(<MyDocumentRequests />);
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "Download version 1, pan.pdf" }));
    await waitFor(() => expect(mocks.saveBlob).toHaveBeenCalledWith(expect.any(Blob), "pan.pdf"));
    mocks.api.GET.mockImplementation((path: string) => Promise.resolve(path === "/vendor-portal/document-requests" ? ok(page([request({ files })])) : fail(404, "No such file.")));
    await user.click(screen.getByRole("button", { name: "Download version 1, pan.pdf" }));
    await waitFor(() => expect(mocks.toast.error).toHaveBeenCalledWith("No such file."));
  });
});
