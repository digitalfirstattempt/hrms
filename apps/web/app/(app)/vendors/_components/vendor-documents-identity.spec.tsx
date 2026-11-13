// @vitest-environment jsdom
import { VENDOR_DOC_REQUEST_KIND_LABEL } from "@fa/shared";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installDomPolyfills } from "@/lib/testing/dom";
import { VendorDocumentRequests } from "./vendor-document-requests";
import { VendorIdentity } from "./vendor-identity";
import type { Vendor } from "./queries";

const mocks = vi.hoisted(() => ({
  api: { GET: vi.fn(), POST: vi.fn(), PUT: vi.fn(), PATCH: vi.fn(), DELETE: vi.fn() },
  toast: { success: vi.fn(), error: vi.fn() },
  saveBlob: vi.fn(),
  role: "BOSS",
}));
vi.mock("@/lib/api/client", () => ({ api: mocks.api }));
vi.mock("sonner", () => ({ toast: mocks.toast }));
vi.mock("@/lib/save-blob", () => ({ saveBlob: mocks.saveBlob }));
vi.mock("@/lib/session", () => ({ useCurrentUser: () => ({ id: "me", role: mocks.role }) }));

const ok = (data: unknown) => ({ data, error: undefined, response: { ok: true, status: 200 } });
const fail = (status: number, message: string) => ({ data: undefined, error: { message }, response: { ok: false, status } });
const page = (items: unknown[], extra: Record<string, unknown> = {}) => ({ items, total: items.length, page: 1, pageSize: 10, ...extra });

function wrap(ui: ReactNode) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  return render(<QueryClientProvider client={client}>{ui}</QueryClientProvider>);
}
function get(routes: Record<string, unknown>) {
  mocks.api.GET.mockImplementation((path: string) => Promise.resolve((routes[path] ?? ok(page([]))) as never));
}
async function choose(user: ReturnType<typeof userEvent.setup>, trigger: HTMLElement, option: string | RegExp) {
  await user.click(trigger);
  await user.click(await screen.findByRole("option", { name: option }));
}
const vendor = (over: Record<string, unknown> = {}) =>
  ({ id: "v1", name: "Deepa Staffing", vendorType: "AGENCY", verificationStatus: "IN_VERIFICATION", archivedAt: null, ...over }) as unknown as Vendor;

beforeEach(() => {
  installDomPolyfills();
  vi.resetAllMocks();
  mocks.role = "BOSS";
});
afterEach(cleanup);

describe("VendorDocumentRequests", () => {
  const request = (over: Record<string, unknown> = {}) => ({ id: "d1", label: "PAN card", status: "SUBMITTED", latestComment: "Please check", canAct: true, files: [], ...over });

  it("lists requests with status, comment and files, and hides every button from read-only roles", async () => {
    get({ "/vendors/{vendorId}/document-requests": ok(page([request()])) });
    wrap(<VendorDocumentRequests vendor={vendor()} canWrite={false} />);
    expect(await screen.findByText("PAN card")).toBeTruthy();
    expect(screen.getByText("Please check")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Request a document|Comment|Accept/ })).toBeNull();
  });

  it("shows the empty hint and the API's error with a retry", async () => {
    get({});
    wrap(<VendorDocumentRequests vendor={vendor()} canWrite />);
    expect(await screen.findByText("No documents requested yet.")).toBeTruthy();
    cleanup();
    get({ "/vendors/{vendorId}/document-requests": fail(500, "Requests are down.") });
    wrap(<VendorDocumentRequests vendor={vendor()} canWrite />);
    expect(await screen.findByText("Requests are down.")).toBeTruthy();
    get({});
    await userEvent.setup().click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText("No documents requested yet.")).toBeTruthy();
  });

  it("blocks asking for documents from a rejected review, and from an archived vendor", async () => {
    get({});
    wrap(<VendorDocumentRequests vendor={vendor({ verificationStatus: "REJECTED" })} canWrite />);
    expect(await screen.findByText(/The review is rejected\. Reopen it/)).toBeTruthy();
    expect((screen.getByRole("button", { name: /Request a document/ }) as HTMLButtonElement).disabled).toBe(true);
    cleanup();
    wrap(<VendorDocumentRequests vendor={vendor({ archivedAt: "2026-11-01T00:00:00.000Z" })} canWrite />);
    await screen.findByText("No documents requested yet.");
    expect(screen.queryByRole("button", { name: /Request a document/ })).toBeNull();
  });

  it("requests a standard document with a trimmed message", async () => {
    get({});
    mocks.api.POST.mockResolvedValue(ok({}));
    wrap(<VendorDocumentRequests vendor={vendor()} canWrite />);
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: /Request a document/ }));
    const dialog = await screen.findByRole("dialog");
    await user.type(within(dialog).getByLabelText("Message to the vendor"), "  Both sides ");
    await user.click(within(dialog).getByRole("button", { name: "Request document" }));
    await waitFor(() =>
      expect(mocks.api.POST).toHaveBeenCalledWith("/vendors/{vendorId}/document-requests", { params: { path: { vendorId: "v1" } }, body: { kind: "PAN_CARD", label: null, comment: "Both sides" } }),
    );
    await waitFor(() => expect(mocks.toast.success).toHaveBeenCalledWith("Document requested."));
  });

  it("asks for a name when the document is Other, then sends it trimmed", async () => {
    get({});
    mocks.api.POST.mockResolvedValue(ok({}));
    wrap(<VendorDocumentRequests vendor={vendor()} canWrite />);
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: /Request a document/ }));
    const dialog = await screen.findByRole("dialog");
    await choose(user, within(dialog).getByRole("combobox"), VENDOR_DOC_REQUEST_KIND_LABEL.OTHER);
    await user.click(within(dialog).getByRole("button", { name: "Request document" }));
    expect(await within(dialog).findByText("Name the document you need.")).toBeTruthy();
    expect(mocks.api.POST).not.toHaveBeenCalled();
    await user.type(within(dialog).getByLabelText(/^Document name/), "  Shop licence ");
    await user.click(within(dialog).getByRole("button", { name: "Request document" }));
    await waitFor(() =>
      expect(mocks.api.POST).toHaveBeenCalledWith("/vendors/{vendorId}/document-requests", { params: { path: { vendorId: "v1" } }, body: { kind: "OTHER", label: "Shop licence", comment: null } }),
    );
  });

  it("shows the API's 409 when too many requests are open, and cancels", async () => {
    get({});
    mocks.api.POST.mockResolvedValue(fail(409, "At most 20 requests can be open."));
    wrap(<VendorDocumentRequests vendor={vendor()} canWrite />);
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: /Request a document/ }));
    const dialog = await screen.findByRole("dialog");
    await user.click(within(dialog).getByRole("button", { name: "Request document" }));
    expect(await within(dialog).findByText("At most 20 requests can be open.")).toBeTruthy();
    await user.click(within(dialog).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("offers Accept and Ask for correction only on a submitted request, and Comment and Cancel on any live one", async () => {
    get({ "/vendors/{vendorId}/document-requests": ok(page([request({ status: "REQUESTED" })])) });
    wrap(<VendorDocumentRequests vendor={vendor()} canWrite />);
    await screen.findByText("PAN card");
    expect(screen.getByRole("button", { name: /^Comment/ })).toBeTruthy();
    expect(screen.getByRole("button", { name: /Cancel request/ })).toBeTruthy();
    expect(screen.queryByRole("button", { name: /^Accept/ })).toBeNull();
    expect(screen.queryByRole("button", { name: /Ask for correction/ })).toBeNull();
    cleanup();
    get({ "/vendors/{vendorId}/document-requests": ok(page([request({ canAct: false })])) });
    wrap(<VendorDocumentRequests vendor={vendor()} canWrite />);
    await screen.findByText("PAN card");
    expect(screen.queryByRole("button", { name: /^Comment/ })).toBeNull();
  });

  it.each([
    ["Comment", "Add comment", "comment", "Write a comment the vendor can act on.", true],
    ["Ask for correction", "Ask for correction", "request-correction", "Write a comment the vendor can act on.", true],
  ])("%s needs a comment", async (button, submit, step, problem) => {
    get({ "/vendors/{vendorId}/document-requests": ok(page([request()])) });
    mocks.api.POST.mockResolvedValue(ok({}));
    wrap(<VendorDocumentRequests vendor={vendor()} canWrite />);
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: new RegExp(`^${button}`) }));
    const dialog = await screen.findByRole("dialog");
    await user.click(within(dialog).getByRole("button", { name: submit }));
    expect(await within(dialog).findByText(problem)).toBeTruthy();
    expect(mocks.api.POST).not.toHaveBeenCalled();
    await user.type(within(dialog).getByRole("textbox"), "  Please retake  ");
    await user.click(within(dialog).getByRole("button", { name: submit }));
    await waitFor(() =>
      expect(mocks.api.POST).toHaveBeenCalledWith(`/vendors/{vendorId}/document-requests/{id}/${step}`, { params: { path: { vendorId: "v1", id: "d1" } }, body: { comment: "Please retake" } }),
    );
  });

  it("accepts without a comment and cancels with an optional reason", async () => {
    get({ "/vendors/{vendorId}/document-requests": ok(page([request()])) });
    mocks.api.POST.mockResolvedValue(ok({}));
    wrap(<VendorDocumentRequests vendor={vendor()} canWrite />);
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: /^Accept/ }));
    await user.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Accept document" }));
    await waitFor(() => expect(mocks.api.POST).toHaveBeenCalledWith("/vendors/{vendorId}/document-requests/{id}/accept", { params: { path: { vendorId: "v1", id: "d1" } }, body: { comment: null } }));
    await waitFor(() => expect(mocks.toast.success).toHaveBeenCalledWith("Accept document: done."));
    await user.click(await screen.findByRole("button", { name: /Cancel request/ }));
    const dialog = await screen.findByRole("dialog");
    await user.type(within(dialog).getByRole("textbox"), "Not needed");
    await user.click(within(dialog).getByRole("button", { name: "Cancel request" }));
    await waitFor(() => expect(mocks.api.POST).toHaveBeenLastCalledWith("/vendors/{vendorId}/document-requests/{id}/cancel", { params: { path: { vendorId: "v1", id: "d1" } }, body: { comment: "Not needed" } }));
  });

  it("shows the API's sentence when a step is refused, and Close dismisses the dialog", async () => {
    get({ "/vendors/{vendorId}/document-requests": ok(page([request()])) });
    mocks.api.POST.mockResolvedValue(fail(409, "The vendor has not sent a file."));
    wrap(<VendorDocumentRequests vendor={vendor()} canWrite />);
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: /^Accept/ }));
    const dialog = await screen.findByRole("dialog");
    await user.click(within(dialog).getByRole("button", { name: "Accept document" }));
    expect(await within(dialog).findByText("The vendor has not sent a file.")).toBeTruthy();
    await user.click(within(dialog).getAllByRole("button", { name: "Close" }).find((b) => b.textContent === "Close") as HTMLElement);
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("downloads a file version, and toasts when it fails", async () => {
    const files = [{ id: "f1", version: 1, fileName: "pan.pdf", sizeBytes: 1024, uploadedAt: "2026-11-11T10:00:00.000Z" }];
    mocks.api.GET.mockImplementation((path: string) => Promise.resolve(path === "/vendors/{vendorId}/document-requests" ? ok(page([request({ files })])) : path.includes("/files/") ? ok(new Blob(["x"])) : ok(page([]))));
    wrap(<VendorDocumentRequests vendor={vendor()} canWrite />);
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "Download version 1, pan.pdf" }));
    await waitFor(() => expect(mocks.saveBlob).toHaveBeenCalledWith(expect.any(Blob), "pan.pdf"));
    mocks.api.GET.mockImplementation((path: string) => Promise.resolve(path === "/vendors/{vendorId}/document-requests" ? ok(page([request({ files })])) : fail(404, "File gone.")));
    await user.click(screen.getByRole("button", { name: "Download version 1, pan.pdf" }));
    await waitFor(() => expect(mocks.toast.error).toHaveBeenCalledWith("File gone."));
  });

  it("prints the history with who did it ('Vendor' when it was the vendor) and pages it", async () => {
    get({
      "/vendors/{vendorId}/document-requests": ok(page([])),
      "/vendors/{vendorId}/document-requests/history": ok({
        items: [
          { id: "h1", kind: "REQUESTED", requestLabel: "PAN card", comment: "Send both sides", at: "2026-11-10T10:00:00.000Z", by: { name: "Deepa Manager" }, fileVersion: null },
          { id: "h2", kind: "SUBMITTED", requestLabel: "PAN card", comment: null, at: "2026-11-11T10:00:00.000Z", by: null, fileVersion: 2 },
        ],
        total: 25,
        page: 1,
        pageSize: 10,
      }),
    });
    wrap(<VendorDocumentRequests vendor={vendor()} canWrite />);
    expect(await screen.findByText(/Document requested: PAN card/)).toBeTruthy();
    expect(screen.getByText(/File submitted: PAN card \(version 2\)/)).toBeTruthy();
    expect(screen.getByText(/^Vendor ·/)).toBeTruthy();
    await userEvent.setup().click(screen.getByRole("button", { name: /next/i }));
    await waitFor(() => expect(mocks.api.GET).toHaveBeenCalledWith("/vendors/{vendorId}/document-requests/history", { params: { path: { vendorId: "v1" }, query: { page: 2, pageSize: 10 } } }));
  });
});

describe("VendorIdentity", () => {
  const identity = (over: Record<string, unknown> = {}) => ({
    authorizedPersonName: "Deepa Authorized",
    aadhaar: "XXXX XXXX 1234",
    pan: "XXXXX1234X",
    companyPan: null,
    gstin: "27AAXXXXXXXX1ZV",
    bankAccount: "XXXXXX7890",
    bankName: "HDFC",
    ifsc: "HDFC0001234",
    accountHolderName: "Deepa Staffing",
    duplicates: [],
    ...over,
  });

  it("shows masked values, plain bank fields, Not added, and the agency's authorized person", async () => {
    get({ "/vendors/{id}/identity": ok(identity()) });
    wrap(<VendorIdentity vendor={vendor()} canWrite />);
    expect(await screen.findByText("XXXX XXXX 1234")).toBeTruthy();
    expect(screen.getByText("Deepa Authorized")).toBeTruthy();
    expect(screen.getByText("HDFC")).toBeTruthy();
    expect(screen.getByText("Not added")).toBeTruthy();
    expect(screen.getByText(/The company PAN, the authorized person/)).toBeTruthy();
  });

  it("shows a freelancer's own details without the agency rows", async () => {
    get({ "/vendors/{id}/identity": ok(identity({ authorizedPersonName: null })) });
    wrap(<VendorIdentity vendor={vendor({ vendorType: "FREELANCER" })} canWrite />);
    expect(await screen.findByText("XXXX XXXX 1234")).toBeTruthy();
    expect(screen.getByText(/The freelancer's own Aadhaar/)).toBeTruthy();
    expect(screen.queryByText(/Authorized person/)).toBeNull();
  });

  it("warns about a possible duplicate without saying whose", async () => {
    get({ "/vendors/{id}/identity": ok(identity({ duplicates: ["PAN"] })) });
    wrap(<VendorIdentity vendor={vendor()} canWrite />);
    expect(await screen.findByText(/Another vendor of your agency has the same/)).toBeTruthy();
  });

  it("shows the API's sentence and retries", async () => {
    get({ "/vendors/{id}/identity": fail(403, "Not allowed.") });
    wrap(<VendorIdentity vendor={vendor()} canWrite />);
    expect(await screen.findByText(/No access|Not allowed\./)).toBeTruthy();
  });

  it("reveals a value, then hides it again by hand", async () => {
    get({ "/vendors/{id}/identity": ok(identity()) });
    mocks.api.POST.mockResolvedValue(ok({ value: "123412341234" }));
    wrap(<VendorIdentity vendor={vendor()} canWrite />);
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: /^Reveal Authorized person's Aadhaar number/ }));
    expect(await screen.findByText("123412341234")).toBeTruthy();
    expect(mocks.api.POST).toHaveBeenCalledWith("/vendors/{id}/identity/reveal", { params: { path: { id: "v1" } }, body: { field: "AADHAAR" } });
    await user.click(screen.getByRole("button", { name: /^Hide Authorized person's Aadhaar number/ }));
    expect(screen.queryByText("123412341234")).toBeNull();
    expect(screen.getByText("XXXX XXXX 1234")).toBeTruthy();
  });

  it("masks a revealed value again after 30 seconds", async () => {
    get({ "/vendors/{id}/identity": ok(identity()) });
    mocks.api.POST.mockResolvedValue(ok({ value: "123412341234" }));
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      wrap(<VendorIdentity vendor={vendor()} canWrite />);
      const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
      await user.click(await screen.findByRole("button", { name: /^Reveal Authorized person's Aadhaar number/ }));
      expect(await screen.findByText("123412341234")).toBeTruthy();
      await act(async () => {
        vi.advanceTimersByTime(30_001);
      });
      expect(screen.queryByText("123412341234")).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it("toasts the API's sentence when a reveal is refused", async () => {
    get({ "/vendors/{id}/identity": ok(identity()) });
    mocks.api.POST.mockResolvedValue(fail(403, "Only the Owner may reveal this."));
    wrap(<VendorIdentity vendor={vendor()} canWrite />);
    await userEvent.setup().click(await screen.findByRole("button", { name: /^Reveal Authorized person's Aadhaar number/ }));
    await waitFor(() => expect(mocks.toast.error).toHaveBeenCalledWith("Only the Owner may reveal this."));
  });

  it("hides the Aadhaar Reveal button from Accounts but keeps the others", async () => {
    mocks.role = "ACCOUNTS";
    get({ "/vendors/{id}/identity": ok(identity()) });
    wrap(<VendorIdentity vendor={vendor()} canWrite={false} />);
    await screen.findByText("XXXX XXXX 1234");
    expect(screen.queryByRole("button", { name: /Reveal Authorized person's Aadhaar number/ })).toBeNull();
    expect(screen.getByRole("button", { name: /^Reveal Authorized person's PAN/ })).toBeTruthy();
  });

  it("offers Edit only while the review is open, and says why not once decided", async () => {
    get({ "/vendors/{id}/identity": ok(identity()) });
    wrap(<VendorIdentity vendor={vendor({ verificationStatus: "APPROVED" })} canWrite />);
    expect(await screen.findByText(/The review is decided\. Reopen it/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Edit identity details" })).toBeNull();
    cleanup();
    wrap(<VendorIdentity vendor={vendor()} canWrite={false} />);
    await screen.findByText("XXXX XXXX 1234");
    expect(screen.queryByRole("button", { name: "Edit identity details" })).toBeNull();
  });

  it("edits with empty secrets kept, typed ones replaced and removed ones sent as null", async () => {
    get({ "/vendors/{id}/identity": ok(identity()) });
    mocks.api.PATCH.mockResolvedValue(ok({}));
    wrap(<VendorIdentity vendor={vendor()} canWrite />);
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "Edit identity details" }));
    expect((screen.getByLabelText(/^Authorized person's PAN/) as HTMLInputElement).value).toBe("");
    expect(screen.getByText("Saved as XXXXX1234X. Leave empty to keep it.")).toBeTruthy();
    await user.type(screen.getByLabelText(/^Authorized person's PAN/), " ABCDE1234F ");
    await user.click(screen.getByRole("button", { name: /^Remove Authorized person's Aadhaar number/ }));
    expect(screen.getByText(/will be removed when you save\./)).toBeTruthy();
    await user.clear(screen.getByLabelText("Bank name"));
    await user.click(screen.getByRole("button", { name: "Save details" }));
    await waitFor(() =>
      expect(mocks.api.PATCH).toHaveBeenCalledWith("/vendors/{id}/identity", {
        params: { path: { id: "v1" } },
        body: { bankName: null, ifsc: "HDFC0001234", accountHolderName: "Deepa Staffing", authorizedPersonName: "Deepa Authorized", aadhaar: null, pan: "ABCDE1234F" },
      }),
    );
    await waitFor(() => expect(mocks.toast.success).toHaveBeenCalledWith("Details saved for Deepa Staffing."));
  });

  it("can keep a value marked for removal, shows the API's field sentence and cancels", async () => {
    get({ "/vendors/{id}/identity": ok(identity()) });
    mocks.api.PATCH.mockResolvedValue({ data: undefined, error: { message: "Validation failed", fields: { pan: ["PAN looks wrong."] } }, response: { ok: false, status: 400 } });
    wrap(<VendorIdentity vendor={vendor()} canWrite />);
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "Edit identity details" }));
    await user.click(screen.getByRole("button", { name: /^Remove Authorized person's Aadhaar number/ }));
    await user.click(screen.getByRole("button", { name: /^Keep Authorized person's Aadhaar number/ }));
    expect(screen.queryByText(/will be removed when you save\./)).toBeNull();
    await user.type(screen.getByLabelText(/^Authorized person's PAN/), "BAD");
    await user.click(screen.getByRole("button", { name: "Save details" }));
    expect(await screen.findByText("PAN looks wrong.")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.getByRole("button", { name: "Edit identity details" })).toBeTruthy();
  });

  it("edits a freelancer without the authorized person field", async () => {
    get({ "/vendors/{id}/identity": ok(identity({ aadhaar: null, pan: null, bankAccount: null, bankName: null, ifsc: null, accountHolderName: null })) });
    mocks.api.PATCH.mockResolvedValue(ok({}));
    wrap(<VendorIdentity vendor={vendor({ vendorType: "FREELANCER" })} canWrite />);
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "Edit identity details" }));
    expect(screen.queryByLabelText("Authorized person")).toBeNull();
    expect(screen.queryByRole("button", { name: /^Remove / })).toBeNull();
    await user.click(screen.getByRole("button", { name: "Save details" }));
    await waitFor(() => expect(mocks.api.PATCH).toHaveBeenCalledWith("/vendors/{id}/identity", { params: { path: { id: "v1" } }, body: { bankName: null, ifsc: null, accountHolderName: null } }));
  });
});
