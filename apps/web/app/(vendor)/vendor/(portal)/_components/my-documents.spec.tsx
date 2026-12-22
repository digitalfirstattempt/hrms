// @vitest-environment jsdom
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installDomPolyfills } from "@/lib/testing/dom";
import type { PortalDocumentRow } from "./queries";

const row = (over: Partial<PortalDocumentRow>): PortalDocumentRow => ({
  source: "FILE",
  id: "f1",
  requestId: null,
  agreementId: null,
  kind: "PAN_CARD",
  title: "PAN card",
  fileName: "pan.pdf",
  sizeBytes: 1024,
  uploadedAt: "2026-12-01T10:00:00.000Z",
  uploadedBy: "You",
  expiresOn: null,
  archivedAt: null,
  downloadUrl: "/vendor-portal/files/f1/download",
  ...over,
});

const mocks = vi.hoisted(() => ({ upload: vi.fn(), download: vi.fn(), data: undefined as unknown }));

vi.mock("@/lib/vendor-session", () => ({ useCurrentVendor: () => ({ agencyName: "Kumar Staffing", isMain: true }) }));
vi.mock("@/lib/pipeline-config", () => ({ useStageName: () => (s: string) => s }));
vi.mock("./queries", () => ({
  usePortalAllDocuments: () => ({ data: mocks.data, error: null, isPending: mocks.data === undefined, refetch: vi.fn() }),
  useUploadPortalFile: () => ({ mutate: mocks.upload, isPending: false, error: null, reset: vi.fn() }),
  useDownloadPortalDocument: () => ({ mutate: mocks.download, isPending: false }),
}));

import { MyDocuments } from "./my-documents";

beforeEach(() => {
  installDomPolyfills();
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-13T19:00:00Z"));
  mocks.upload.mockReset();
  mocks.download.mockReset();
  mocks.data = { files: { items: [], total: 0, page: 1, pageSize: 10 }, others: [], othersTruncated: false };
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("MyDocuments (T-2461, D-22461)", () => {
  it("lists the vendor's files, staff uploads and request files, with expiry badges and no archive", () => {
    mocks.data = {
      files: {
        items: [row({ id: "f1", title: "My PAN", expiresOn: "2026-12-01" }), row({ id: "f2", title: "Agreement copy", kind: "AGREEMENT", uploadedBy: "Staff", expiresOn: "2026-12-20" })],
        total: 2,
        page: 1,
        pageSize: 10,
      },
      others: [row({ source: "REQUEST", id: "rf1", requestId: "r1", title: "Bank proof", kind: "BANK_PROOF" })],
      othersTruncated: false,
    };
    render(<MyDocuments />);
    const items = screen.getAllByRole("listitem");
    expect(items).toHaveLength(3);
    expect(within(items[0]).getByText("Expired")).toBeTruthy();
    expect(within(items[1]).getByText("Expiring soon")).toBeTruthy();
    expect(within(items[1]).getByText(/Staff/)).toBeTruthy();
    expect(within(items[2]).getByText("Document request")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /^Archive/ })).toBeNull();
  });

  it("downloads the row it is on", async () => {
    const user = userEvent.setup();
    const other = row({ source: "REQUEST", id: "rf1", requestId: "r1", title: "Bank proof" });
    mocks.data = { files: { items: [], total: 0, page: 1, pageSize: 10 }, others: [other], othersTruncated: false };
    render(<MyDocuments />);
    await user.click(screen.getByRole("button", { name: "Download Bank proof" }));
    expect(mocks.download).toHaveBeenCalledWith(other, expect.anything());
  });

  it("shows the empty note", () => {
    render(<MyDocuments />);
    expect(screen.getByText(/No documents yet/)).toBeTruthy();
  });

  it("uploads a document unasked through the dialog form", async () => {
    const user = userEvent.setup();
    render(<MyDocuments />);
    await user.click(screen.getByRole("button", { name: /Upload document/ }));
    await user.type(screen.getByLabelText(/^Title/), "GST certificate");
    const input = screen.getByLabelText(/^Expiry date/);
    await user.type(input, "2027-03-31");
    const file = new File(["%PDF-1.4"], "gst.pdf", { type: "application/pdf" });
    await user.upload(screen.getByLabelText(/^File/), file);
    await user.click(screen.getByRole("button", { name: "Upload" }));
    expect(mocks.upload).toHaveBeenCalledWith(expect.objectContaining({ file, title: "GST certificate", expiresOn: "2027-03-31" }), expect.anything());
  });

  it("refuses a Word file before sending", async () => {
    const user = userEvent.setup({ applyAccept: false });
    render(<MyDocuments />);
    await user.click(screen.getByRole("button", { name: /Upload document/ }));
    await user.type(screen.getByLabelText(/^Title/), "Letter");
    await user.upload(screen.getByLabelText(/^File/), new File(["x"], "letter.docx"));
    await user.click(screen.getByRole("button", { name: "Upload" }));
    expect(screen.getByText("The document must be a PDF, JPG or PNG file.")).toBeTruthy();
    expect(mocks.upload).not.toHaveBeenCalled();
  });

  it("closes the form on Cancel", async () => {
    const user = userEvent.setup();
    render(<MyDocuments />);
    await user.click(screen.getByRole("button", { name: /Upload document/ }));
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("form", { name: "Upload document" })).toBeNull();
  });
});
