// @vitest-environment jsdom
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installDomPolyfills } from "@/lib/testing/dom";
import type { Vendor, VendorDocumentRow } from "./queries";
import { VendorAllDocuments } from "./vendor-all-documents";

const row = (over: Partial<VendorDocumentRow>): VendorDocumentRow => ({
  source: "FILE",
  id: "f1",
  requestId: null,
  agreementId: null,
  kind: "GST_CERTIFICATE",
  title: "GST certificate",
  fileName: "gst.pdf",
  sizeBytes: 2048,
  uploadedAt: "2026-12-01T10:00:00.000Z",
  uploadedBy: "Deepa",
  expiresOn: null,
  archivedAt: null,
  downloadUrl: "/vendors/v1/files/f1/download",
  ...over,
});

const mocks = vi.hoisted(() => ({
  upload: vi.fn(),
  archive: vi.fn(),
  download: vi.fn(),
  data: undefined as unknown,
  error: null as unknown,
  page: vi.fn(),
}));

vi.mock("@/lib/permissions", () => ({ useCan: () => true }));
vi.mock("@/lib/pipeline-config", () => ({ useStageName: () => (s: string) => s }));
vi.mock("./queries", () => ({
  useVendorAllDocuments: (...args: unknown[]) => {
    mocks.page(...args);
    return { data: mocks.data, isPending: mocks.data === undefined && !mocks.error, error: mocks.error };
  },
  useUploadVendorFile: () => ({ mutate: mocks.upload, isPending: false, error: null, reset: vi.fn() }),
  useArchiveVendorFile: () => ({ mutate: mocks.archive, isPending: false }),
  useDownloadVendorDocument: () => ({ mutate: mocks.download, isPending: false }),
}));

const vendor = { id: "v1", name: "Deepa Sourcing" } as Vendor;

function withRows(files: VendorDocumentRow[], others: VendorDocumentRow[] = [], over: Record<string, unknown> = {}) {
  mocks.data = { files: { items: files, total: files.length, page: 1, pageSize: 10 }, others, othersTruncated: false, ...over };
}

beforeEach(() => {
  installDomPolyfills();
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-13T19:00:00Z")); // 14 Dec in India
  mocks.upload.mockReset();
  mocks.archive.mockReset();
  mocks.download.mockReset();
  mocks.page.mockReset();
  mocks.error = null;
  withRows([]);
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("VendorAllDocuments", () => {
  it("lists uploaded files and the other sources with kind, uploader and expiry badges", () => {
    withRows(
      [row({ id: "f1", title: "Old GST", expiresOn: "2026-12-13" }), row({ id: "f2", title: "PAN copy", kind: "PAN_CARD", expiresOn: "2027-01-10" }), row({ id: "f3", title: "Bank letter", expiresOn: "2027-06-01" })],
      [row({ source: "REQUEST", id: "rf1", requestId: "r1", title: "Identity proof", kind: "IDENTITY_PROOF", uploadedBy: "Vendor" })],
    );
    render(<VendorAllDocuments vendor={vendor} canWrite={false} canSeeArchived={false} />);
    const items = screen.getAllByRole("listitem");
    expect(items).toHaveLength(4);
    expect(within(items[0]).getByText("Expired")).toBeTruthy();
    expect(within(items[1]).getByText("Expiring soon")).toBeTruthy();
    expect(within(items[1]).getByText("PAN card")).toBeTruthy();
    expect(within(items[2]).queryByText(/Expir(ed|ing)/)).toBeNull();
    expect(within(items[3]).getByText("Document request")).toBeTruthy();
    expect(within(items[3]).getByText(/Vendor/)).toBeTruthy();
  });

  it("shows no upload, archive or archived switch to a reader", () => {
    withRows([row({})]);
    render(<VendorAllDocuments vendor={vendor} canWrite={false} canSeeArchived={false} />);
    expect(screen.queryByRole("button", { name: /Upload document/ })).toBeNull();
    expect(screen.queryByRole("button", { name: /^Archive/ })).toBeNull();
    expect(screen.queryByLabelText("Show archived")).toBeNull();
    expect(screen.getByRole("button", { name: "Download GST certificate" })).toBeTruthy();
  });

  it("offers Archive only on live uploaded files for a writer", () => {
    withRows([row({ id: "f1", title: "Live" }), row({ id: "f2", title: "Gone", archivedAt: "2026-12-02T10:00:00.000Z" })], [row({ source: "AGREEMENT", id: "v1", title: "Signed agreement", kind: "AGREEMENT" })]);
    render(<VendorAllDocuments vendor={vendor} canWrite canSeeArchived />);
    expect(screen.getByRole("button", { name: "Archive Live" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Archive Gone" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Archive Signed agreement" })).toBeNull();
  });

  it("archives after the confirm", async () => {
    const user = userEvent.setup();
    withRows([row({ id: "f1", title: "Live" })]);
    render(<VendorAllDocuments vendor={vendor} canWrite canSeeArchived />);
    await user.click(screen.getByRole("button", { name: "Archive Live" }));
    await user.click(screen.getByRole("button", { name: "Archive document" }));
    expect(mocks.archive).toHaveBeenCalledWith("f1", expect.anything());
  });

  it("downloads the row it is on", async () => {
    const user = userEvent.setup();
    const other = row({ source: "REQUEST", id: "rf1", requestId: "r1", title: "Identity proof" });
    withRows([], [other]);
    render(<VendorAllDocuments vendor={vendor} canWrite={false} canSeeArchived={false} />);
    await user.click(screen.getByRole("button", { name: "Download Identity proof" }));
    expect(mocks.download).toHaveBeenCalledWith(other, expect.anything());
  });

  it("uploads through the form with kind, title, note and expiry", async () => {
    const user = userEvent.setup();
    render(<VendorAllDocuments vendor={vendor} canWrite canSeeArchived />);
    await user.click(screen.getByRole("button", { name: /Upload document/ }));
    await user.type(screen.getByLabelText(/^Title/), "GST 2026");
    await user.type(screen.getByLabelText(/^Note/), "From Deepa");
    const file = new File(["%PDF-1.4"], "gst.pdf", { type: "application/pdf" });
    await user.upload(screen.getByLabelText(/^File/), file);
    await user.click(screen.getByRole("button", { name: "Upload" }));
    expect(mocks.upload).toHaveBeenCalledWith(expect.objectContaining({ file, kind: "IDENTITY_PROOF", title: "GST 2026", note: "From Deepa", expiresOn: "" }), expect.anything());
  });

  it("asks for a file when none is chosen", async () => {
    const user = userEvent.setup();
    render(<VendorAllDocuments vendor={vendor} canWrite canSeeArchived />);
    await user.click(screen.getByRole("button", { name: /Upload document/ }));
    await user.type(screen.getByLabelText(/^Title/), "GST 2026");
    await user.click(screen.getByRole("button", { name: "Upload" }));
    expect(screen.getByText("Choose the document file to upload.")).toBeTruthy();
    expect(mocks.upload).not.toHaveBeenCalled();
  });

  it("refuses a file over 2 MB before sending", async () => {
    const user = userEvent.setup();
    render(<VendorAllDocuments vendor={vendor} canWrite canSeeArchived />);
    await user.click(screen.getByRole("button", { name: /Upload document/ }));
    await user.type(screen.getByLabelText(/^Title/), "Big");
    const big = new File([new Uint8Array(2 * 1024 * 1024 + 1)], "big.pdf", { type: "application/pdf" });
    await user.upload(screen.getByLabelText(/^File/), big);
    await user.click(screen.getByRole("button", { name: "Upload" }));
    expect(screen.getByText("The document must be 2 MB or smaller.")).toBeTruthy();
    expect(mocks.upload).not.toHaveBeenCalled();
  });

  it("asks for archived files only when the switch is on", async () => {
    const user = userEvent.setup();
    render(<VendorAllDocuments vendor={vendor} canWrite canSeeArchived />);
    expect(mocks.page).toHaveBeenLastCalledWith("v1", 1, false);
    await user.click(screen.getByLabelText("Show archived"));
    expect(mocks.page).toHaveBeenLastCalledWith("v1", 1, true);
  });

  it("shows the empty note, the truncation note and the load error", () => {
    const { unmount } = render(<VendorAllDocuments vendor={vendor} canWrite={false} canSeeArchived={false} />);
    expect(screen.getByText("No documents yet.")).toBeTruthy();
    unmount();
    withRows([row({})], [], { othersTruncated: true });
    const second = render(<VendorAllDocuments vendor={vendor} canWrite={false} canSeeArchived={false} />);
    expect(screen.getByText(/Only the latest request files/)).toBeTruthy();
    second.unmount();
    mocks.data = undefined;
    mocks.error = new Error("Network down");
    render(<VendorAllDocuments vendor={vendor} canWrite={false} canSeeArchived={false} />);
    expect(screen.queryByRole("list")).toBeNull();
  });

  it("lists the other sources on page 1 only", () => {
    mocks.data = { files: { items: [row({ id: "f9", title: "Page two file" })], total: 11, page: 2, pageSize: 10 }, others: [row({ source: "REQUEST", id: "rf1", requestId: "r1", title: "Identity proof" })], othersTruncated: false };
    render(<VendorAllDocuments vendor={vendor} canWrite={false} canSeeArchived={false} />);
    expect(screen.getByText("Page two file")).toBeTruthy();
    expect(screen.queryByText("Identity proof")).toBeNull();
  });
});
