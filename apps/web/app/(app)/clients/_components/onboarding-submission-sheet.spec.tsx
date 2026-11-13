// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/errors";
import { installDomPolyfills } from "@/lib/testing/dom";
import { OnboardingSubmissionSheet } from "./onboarding-submission-sheet";

type Mutation = { mutate: ReturnType<typeof vi.fn>; isPending: boolean; error: Error | null };
const mocks = vi.hoisted(() => ({
  role: "BOSS" as string,
  useOnboardingSubmission: vi.fn(),
  useApproveOnboarding: vi.fn(),
  useRejectOnboarding: vi.fn(),
  useDownloadOnboardingDocument: vi.fn(),
  useManagerOptions: vi.fn(),
}));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
const saver = vi.hoisted(() => ({ saveBlob: vi.fn() }));
vi.mock("sonner", () => ({ toast }));
vi.mock("@/lib/save-blob", () => saver);
vi.mock("@/lib/pipeline-config", () => ({ useStageName: () => (s: string) => s }));
vi.mock("@/lib/session", () => ({ useCurrentUser: () => ({ id: "me", role: mocks.role }) }));
vi.mock("./onboarding-queries", () => ({
  useOnboardingSubmission: mocks.useOnboardingSubmission,
  useApproveOnboarding: mocks.useApproveOnboarding,
  useRejectOnboarding: mocks.useRejectOnboarding,
  useDownloadOnboardingDocument: mocks.useDownloadOnboardingDocument,
}));
vi.mock("./queries", () => ({ useManagerOptions: mocks.useManagerOptions }));

let approve: Mutation;
let reject: Mutation;
let download: Mutation;
const onClose = vi.fn();

const data = (over: Record<string, unknown> = {}) => ({
  id: "s1",
  code: 12,
  companyName: "Deepa Textiles",
  // 19:00 UTC on 12 Nov is 00:30 on 13 Nov in India
  submittedAt: "2026-11-12T19:00:00.000Z",
  status: "PENDING",
  decidedBy: null,
  decidedAt: null,
  rejectionReason: null,
  clientId: null,
  industry: "Textiles",
  gstin: "24AAPFU0939F1ZV",
  address: "Ring road",
  city: "Surat",
  state: "Gujarat",
  contacts: [
    { id: "k1", name: "Deepa HR", isPrimary: true, designation: "HR manager", email: "hr@example.test", phone: "9876543210" },
    { id: "k2", name: "Deepa Fin", isPrimary: false, designation: null, email: null, phone: null },
  ],
  documents: [{ id: "d1", kind: "GST_CERTIFICATE", fileName: "gst.pdf", sizeBytes: 2048, mimeType: "application/pdf" }],
  matches: [],
  matchesTruncated: false,
  ...over,
});
const show = (id: string | null = "s1") => render(<OnboardingSubmissionSheet id={id} onClose={onClose} />);
const loaded = (over: Record<string, unknown> = {}) => mocks.useOnboardingSubmission.mockReturnValue({ data: data(over), isPending: false, error: null });

beforeEach(() => {
  installDomPolyfills();
  vi.clearAllMocks();
  mocks.role = "BOSS";
  approve = { mutate: vi.fn(), isPending: false, error: null };
  reject = { mutate: vi.fn(), isPending: false, error: null };
  download = { mutate: vi.fn(), isPending: false, error: null };
  mocks.useApproveOnboarding.mockReturnValue(approve);
  mocks.useRejectOnboarding.mockReturnValue(reject);
  mocks.useDownloadOnboardingDocument.mockReturnValue(download);
  mocks.useManagerOptions.mockReturnValue({ data: { items: [{ id: "m1", name: "Deepa Manager" }] } });
  loaded();
});
afterEach(cleanup);

describe("OnboardingSubmissionSheet reading", () => {
  it("renders nothing without an id", () => {
    show(null);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("shows a loading state and the API error", () => {
    mocks.useOnboardingSubmission.mockReturnValue({ data: undefined, isPending: true, error: null });
    const loading = show();
    expect(screen.queryByText("Deepa Textiles")).toBeNull();
    loading.unmount();
    mocks.useOnboardingSubmission.mockReturnValue({ data: undefined, isPending: false, error: new ApiError(500, ["Submission failed."]) });
    show();
    expect(screen.getByText(/Submission failed\./)).toBeTruthy();
  });

  it("prints the company, code, India time, fields, contacts and documents", () => {
    show();
    expect(screen.getByText("Deepa Textiles")).toBeTruthy();
    expect(screen.getByText("ONB-0012")).toBeTruthy();
    expect(screen.getByText(/sent 13 Nov 2026/)).toBeTruthy();
    expect(screen.getByText("Waiting for review")).toBeTruthy();
    expect(screen.getByText("24AAPFU0939F1ZV")).toBeTruthy();
    expect(screen.getByText("Surat")).toBeTruthy();
    expect(screen.getByText("Main contact")).toBeTruthy();
    expect(screen.getByText("HR manager")).toBeTruthy();
    expect(screen.getByText("hr@example.test")).toBeTruthy();
    expect(screen.getByText("gst.pdf")).toBeTruthy();
    expect(screen.getByText(/2 KB/)).toBeTruthy();
  });

  it("shows dashes for missing company details and says when there are no documents", () => {
    loaded({ industry: null, gstin: null, address: null, city: null, state: null, documents: [] });
    show();
    expect(screen.getAllByText("—")).toHaveLength(5);
    expect(screen.getByText("No documents yet.")).toBeTruthy();
  });

  it("downloads a document and toasts a failure", async () => {
    const user = userEvent.setup();
    show();
    await user.click(screen.getByRole("button", { name: "Download gst.pdf" }));
    expect(download.mutate).toHaveBeenCalledWith({ submissionId: "s1", documentId: "d1" }, expect.any(Object));
    const opts = download.mutate.mock.calls[0]![1] as { onSuccess: (b: Blob) => void; onError: (e: unknown) => void };
    const blob = new Blob(["x"]);
    opts.onSuccess(blob);
    expect(saver.saveBlob).toHaveBeenCalledWith(blob, "gst.pdf");
    opts.onError(new ApiError(404, ["File not found."]));
    expect(toast.error).toHaveBeenCalledWith("File not found.");
  });

  it("an approved submission links to the new client and has no decision", () => {
    loaded({ status: "APPROVED", clientId: "c5", decidedBy: { name: "Deepa Owner" }, decidedAt: "2026-11-13T04:30:00.000Z" });
    show();
    expect(screen.getByRole("link", { name: "Open the client" }).getAttribute("href")).toBe("/clients?open=c5");
    expect(screen.getByText(/Deepa Owner · 13 Nov 2026/)).toBeTruthy();
    expect(screen.queryByText("Decision")).toBeNull();
  });

  it("an approved submission with no client id still links to the list", () => {
    loaded({ status: "APPROVED", clientId: null });
    show();
    expect(screen.getByRole("link", { name: "Open the client" }).getAttribute("href")).toBe("/clients?open=");
  });

  it("a rejected submission shows the reason and no decision", () => {
    loaded({ status: "REJECTED", rejectionReason: "Not a real company" });
    show();
    expect(screen.getByText("Not a real company")).toBeTruthy();
    expect(screen.queryByText("Decision")).toBeNull();
  });
});

describe("OnboardingSubmissionSheet duplicate warning", () => {
  const match = (over: Record<string, unknown> = {}) => ({ id: "c3", name: "Deepa Textiles Pvt", code: 3, archived: false, matchedOn: ["GSTIN", "NAME"], gstin: "24AAPFU0939F1ZV", ...over });

  it("lists matching clients with a link, code, what matched, Archived and the truncation note; Approve stays", () => {
    loaded({ matches: [match(), match({ id: "c4", name: "Old Deepa", code: 4, archived: true, matchedOn: ["NAME"], gstin: null })], matchesTruncated: true });
    show();
    expect(screen.getByText("May already be a client")).toBeTruthy();
    expect(screen.getByText(/These clients have the same GSTIN or company name/)).toBeTruthy();
    expect(screen.getByRole("link", { name: "Deepa Textiles Pvt" }).getAttribute("href")).toBe("/clients?open=c3");
    expect(screen.getByText("CLI-0003")).toBeTruthy();
    expect(screen.getByText(/same GSTIN and same company name/)).toBeTruthy();
    expect(screen.getByText("Archived")).toBeTruthy();
    expect(screen.getByText("and possibly more clients with the same details.")).toBeTruthy();
    expect(screen.getByRole("button", { name: /Approve and add client/ })).toBeTruthy();
  });

  it("says This client has for a single match and has no truncation note", () => {
    loaded({ matches: [match()] });
    show();
    expect(screen.getByText(/This client has the same GSTIN/)).toBeTruthy();
    expect(screen.queryByText(/and possibly more/)).toBeNull();
  });

  it("shows no warning once the submission is decided", () => {
    loaded({ status: "APPROVED", matches: [match()] });
    show();
    expect(screen.queryByText("May already be a client")).toBeNull();
  });
});

describe("OnboardingSubmissionSheet decision", () => {
  it("the Owner approves onto themselves by default", async () => {
    const user = userEvent.setup();
    show();
    await user.click(screen.getByRole("button", { name: /Approve and add client/ }));
    expect(approve.mutate).toHaveBeenCalledWith({ managerId: undefined, copyAgreement: undefined });
  });

  it("the Owner can hand the new client to a manager", async () => {
    const user = userEvent.setup();
    show();
    await user.click(screen.getByRole("combobox"));
    await user.click(screen.getByRole("option", { name: "Deepa Manager" }));
    await user.click(screen.getByRole("button", { name: /Approve and add client/ }));
    expect(approve.mutate).toHaveBeenCalledWith({ managerId: "m1", copyAgreement: undefined });
    await user.click(screen.getByRole("combobox"));
    await user.click(screen.getByRole("option", { name: "Me" }));
    await user.click(screen.getByRole("button", { name: /Approve and add client/ }));
    expect(approve.mutate).toHaveBeenLastCalledWith({ managerId: undefined, copyAgreement: undefined });
  });

  it("works while the manager list has not loaded", () => {
    mocks.useManagerOptions.mockReturnValue({ data: undefined });
    show();
    expect(screen.getByRole("combobox")).toBeTruthy();
  });

  it("a Manager has no manager picker and the manager list is not requested", async () => {
    const user = userEvent.setup();
    mocks.role = "MANAGER";
    show();
    expect(screen.queryByRole("combobox")).toBeNull();
    expect(mocks.useManagerOptions).toHaveBeenCalledWith(false);
    await user.click(screen.getByRole("button", { name: /Approve and add client/ }));
    expect(approve.mutate).toHaveBeenCalledWith({ managerId: undefined, copyAgreement: undefined });
  });

  it("offers to copy an agreement PDF only when one was sent, and sends the choice", async () => {
    const user = userEvent.setup();
    show();
    expect(screen.queryByRole("checkbox")).toBeNull();
    cleanup();
    loaded({ documents: [{ id: "d2", kind: "AGREEMENT", fileName: "msa.pdf", sizeBytes: 4096, mimeType: "application/pdf" }] });
    show();
    await user.click(screen.getByRole("checkbox", { name: /Copy the agreement PDF/ }));
    await user.click(screen.getByRole("button", { name: /Approve and add client/ }));
    expect(approve.mutate).toHaveBeenCalledWith({ managerId: undefined, copyAgreement: true });
  });

  it("does not offer the copy for an agreement that is not a PDF", () => {
    loaded({ documents: [{ id: "d2", kind: "AGREEMENT", fileName: "msa.docx", sizeBytes: 4096, mimeType: "application/msword" }] });
    show();
    expect(screen.queryByRole("checkbox")).toBeNull();
  });

  it("shows the approve error and the approving state", () => {
    approve.error = new ApiError(409, ["A client with this GSTIN exists."]);
    approve.isPending = true;
    show();
    expect(screen.getByText("A client with this GSTIN exists.")).toBeTruthy();
    expect(screen.getByRole("button", { name: /Approving…/ }).hasAttribute("disabled")).toBe(true);
  });

  it("rejecting needs a reason, sends it trimmed, and Cancel returns to the buttons", async () => {
    const user = userEvent.setup();
    show();
    await user.click(screen.getByRole("button", { name: /Reject/ }));
    expect(screen.getByRole("form", { name: "Reject submission" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Approve and add client/ })).toBeNull();
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.getByRole("button", { name: /Approve and add client/ })).toBeTruthy();
    await user.click(screen.getByRole("button", { name: /Reject/ }));
    await user.type(screen.getByLabelText(/^Reason for rejection/), "  Duplicate of an existing client ");
    await user.click(screen.getByRole("button", { name: "Reject" }));
    expect(reject.mutate).toHaveBeenCalledWith("Duplicate of an existing client");
  });

  it("shows the reject error and the saving state", async () => {
    const user = userEvent.setup();
    const view = show();
    await user.click(screen.getByRole("button", { name: /Reject/ }));
    view.unmount();
    reject.error = new ApiError(400, ["A reason is required."]);
    reject.isPending = true;
    show();
    await user.click(screen.getByRole("button", { name: /Reject/ }));
    expect(screen.getByText("A reason is required.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Saving…" }).hasAttribute("disabled")).toBe(true);
  });
});
