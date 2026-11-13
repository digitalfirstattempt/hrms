// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/errors";
import { installDomPolyfills } from "@/lib/testing/dom";
import { ClientAgreements } from "./client-agreements";

type Mutation = { mutate: ReturnType<typeof vi.fn>; isPending: boolean; error: Error | null };
const mut = (): Mutation => ({ mutate: vi.fn(), isPending: false, error: null });
const q = vi.hoisted(() => ({
  useClientAgreements: vi.fn(),
  useAgreementVersions: vi.fn(),
  useArchiveAgreement: vi.fn(),
  useUploadAgreementVersion: vi.fn(),
  useDownloadAgreementVersion: vi.fn(),
}));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
const saver = vi.hoisted(() => ({ saveBlob: vi.fn() }));
vi.mock("./agreement-queries", () => q);
vi.mock("sonner", () => ({ toast }));
vi.mock("@/lib/save-blob", () => saver);
vi.mock("@/lib/pagination", () => ({ useClampPage: vi.fn() }));
vi.mock("@/lib/pipeline-config", () => ({ useStageName: () => (s: string) => s }));
vi.mock("./agreement-form", () => ({
  AgreementForm: (p: { agreement: { id: string } | null; onDone: () => void }) => (
    <div>
      agreement form {p.agreement?.id ?? "new"}
      <button type="button" onClick={p.onDone}>close agreement form</button>
    </div>
  ),
}));
vi.mock("./agreement-renewal-actions", () => ({ AgreementRenewalActions: () => <p>renewal actions</p> }));

let archive: Mutation;
let upload: Mutation;
let download: Mutation;

const version = (over: Record<string, unknown> = {}) => ({ version: 2, fileName: "msa-v2.pdf", sizeBytes: 2048, uploadedAt: "2026-11-12T19:00:00.000Z", ...over });
const agreement = (over: Record<string, unknown> = {}) => ({
  id: "a1",
  title: "MSA 2026",
  kind: "MSA",
  status: "ACTIVE",
  effectiveOn: "2026-04-01",
  expiresOn: "2027-03-31",
  committedHeadcount: null,
  deployedHeadcount: 0,
  underCommitmentBy: null,
  renewalStatus: null,
  expiry: { state: "OK", daysLeft: 200 },
  currentVersion: version(),
  versionCount: 1,
  ...over,
});
const page = (items: unknown[], extra: Record<string, unknown> = {}) => ({ data: { items, total: items.length, page: 1, pageSize: 10, ...extra }, isPending: false, error: null });
const file = (name: string, size = 1000) => new window.File([new Uint8Array(size)], name, { type: "application/pdf" });

beforeEach(() => {
  installDomPolyfills();
  vi.clearAllMocks();
  archive = mut();
  upload = mut();
  download = mut();
  q.useArchiveAgreement.mockReturnValue(archive);
  q.useUploadAgreementVersion.mockReturnValue(upload);
  q.useDownloadAgreementVersion.mockReturnValue(download);
  q.useAgreementVersions.mockReturnValue({ data: undefined, error: null });
  q.useClientAgreements.mockReturnValue(page([agreement()]));
});
afterEach(cleanup);

describe("ClientAgreements reading", () => {
  it("prints the title, kind, status, dates with weekday and the current file with size and India time", () => {
    render(<ClientAgreements clientId="c1" canWrite={false} />);
    expect(screen.getByText("MSA 2026")).toBeTruthy();
    expect(screen.getByText("Active")).toBeTruthy();
    expect(screen.getByText(/From Wed, 1 Apr, 2026 · to Wed, 31 Mar, 2027/)).toBeTruthy();
    expect(screen.getByText("msa-v2.pdf")).toBeTruthy();
    expect(screen.getByText(/Version 2 · 2 KB · 13 Nov/)).toBeTruthy();
    expect(screen.queryByText("renewal actions")).toBeNull();
    expect(screen.queryByRole("button", { name: /Add agreement|Edit|Archive|New version/ })).toBeNull();
  });

  it("says when there is no expiry date or file; a writer is told how to add the PDF", () => {
    q.useClientAgreements.mockReturnValue(page([agreement({ expiresOn: null, currentVersion: null })]));
    const reader = render(<ClientAgreements clientId="c1" canWrite={false} />);
    expect(screen.getByText(/no expiry date/)).toBeTruthy();
    expect(screen.getByText("No file yet.")).toBeTruthy();
    reader.unmount();
    render(<ClientAgreements clientId="c1" canWrite />);
    expect(screen.getByText(/Add the PDF with New version/)).toBeTruthy();
  });

  it.each([
    [5, "EXPIRING", "Expires in 5 days"],
    [1, "EXPIRING", "Expires tomorrow"],
    [0, "EXPIRING", "Expires today"],
    [-1, "EXPIRED", "Expired yesterday"],
    [-3, "EXPIRED", "Expired 3 days ago"],
  ])("labels %s days left as %s", (daysLeft, state, label) => {
    q.useClientAgreements.mockReturnValue(page([agreement({ expiry: { state, daysLeft } })]));
    render(<ClientAgreements clientId="c1" canWrite={false} />);
    expect(screen.getByText(label)).toBeTruthy();
  });

  it("shows no warning when the agreement has no day count", () => {
    q.useClientAgreements.mockReturnValue(page([agreement({ expiry: { state: "EXPIRING", daysLeft: null } })]));
    render(<ClientAgreements clientId="c1" canWrite />);
    expect(screen.queryByText(/Expire/)).toBeNull();
    expect(screen.queryByText("renewal actions")).toBeNull();
  });

  it("a writer sees renewal actions on an expiring agreement", () => {
    q.useClientAgreements.mockReturnValue(page([agreement({ expiry: { state: "EXPIRING", daysLeft: 5 } })]));
    render(<ClientAgreements clientId="c1" canWrite />);
    expect(screen.getByText("renewal actions")).toBeTruthy();
  });

  it("prints the renewal status badge and committed headcount with an under-commitment warning", () => {
    q.useClientAgreements.mockReturnValue(page([agreement({ renewalStatus: "RENEWED", committedHeadcount: 25, deployedHeadcount: 20, underCommitmentBy: 5 })]));
    render(<ClientAgreements clientId="c1" canWrite={false} />);
    expect(screen.getByText("Renewed")).toBeTruthy();
    expect(screen.getByText(/Committed headcount 25 · 20 deployed/)).toBeTruthy();
    expect(screen.getByText("Under commitment by 5")).toBeTruthy();
  });

  it("shows committed headcount without a warning when it is met", () => {
    q.useClientAgreements.mockReturnValue(page([agreement({ committedHeadcount: 10, deployedHeadcount: 10 })]));
    render(<ClientAgreements clientId="c1" canWrite={false} />);
    expect(screen.queryByText(/Under commitment/)).toBeNull();
  });

  it("has empty text by role, a loading skeleton, an error, and paging", async () => {
    q.useClientAgreements.mockReturnValue(page([]));
    const writer = render(<ClientAgreements clientId="c1" canWrite />);
    expect(screen.getByText(/Add the MSA, then its addenda/)).toBeTruthy();
    writer.unmount();
    const reader = render(<ClientAgreements clientId="c1" canWrite={false} />);
    expect(screen.getByText("No agreements yet.")).toBeTruthy();
    reader.unmount();
    q.useClientAgreements.mockReturnValue({ data: undefined, isPending: true, error: null });
    const loading = render(<ClientAgreements clientId="c1" canWrite />);
    expect(screen.queryByText(/No agreements yet/)).toBeNull();
    loading.unmount();
    q.useClientAgreements.mockReturnValue({ data: undefined, isPending: false, error: new ApiError(500, ["Agreements failed."]) });
    const failed = render(<ClientAgreements clientId="c1" canWrite />);
    expect(screen.getByText(/Agreements failed\./)).toBeTruthy();
    failed.unmount();
    q.useClientAgreements.mockReturnValue(page([agreement()], { total: 25 }));
    render(<ClientAgreements clientId="c1" canWrite />);
    await userEvent.setup().click(screen.getByRole("button", { name: /Next/ }));
    expect(q.useClientAgreements).toHaveBeenLastCalledWith("c1", 2);
  });
});

describe("ClientAgreements writing", () => {
  it("adds inline and edits a row in place", async () => {
    const user = userEvent.setup();
    render(<ClientAgreements clientId="c1" canWrite />);
    await user.click(screen.getByRole("button", { name: /Add agreement/ }));
    expect(screen.getByText("agreement form new")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /^Add agreement$/ })).toBeNull();
    await user.click(screen.getByRole("button", { name: "close agreement form" }));
    await user.click(screen.getByRole("button", { name: "Edit MSA 2026" }));
    expect(screen.getByText("agreement form a1")).toBeTruthy();
    expect(screen.queryByText("msa-v2.pdf")).toBeNull();
  });

  it("archives after a confirm with toasts for success and the API error", async () => {
    const user = userEvent.setup();
    render(<ClientAgreements clientId="c1" canWrite />);
    await user.click(screen.getByRole("button", { name: "Archive MSA 2026" }));
    expect(screen.getByText("Archive MSA 2026?")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Archive agreement" }));
    expect(archive.mutate).toHaveBeenCalledWith("a1", expect.any(Object));
    const opts = archive.mutate.mock.calls[0]![1] as { onSuccess: (a: unknown) => void; onError: (e: unknown) => void };
    opts.onError(new ApiError(409, ["Has live deployments."]));
    expect(toast.error).toHaveBeenCalledWith("Has live deployments.");
    opts.onSuccess({ title: "MSA 2026" });
    expect(toast.success).toHaveBeenCalledWith("MSA 2026 archived.");
  });

  it("uploads a new version of a valid PDF and toasts; a failure shows the API sentence", async () => {
    render(<ClientAgreements clientId="c1" canWrite />);
    const chosen = file("msa-v3.pdf");
    fireEvent.change(screen.getByLabelText("New version file for MSA 2026"), { target: { files: [chosen] } });
    expect(upload.mutate).toHaveBeenCalledWith({ id: "a1", file: chosen }, expect.any(Object));
    const opts = upload.mutate.mock.calls[0]![1] as { onSuccess: (s: unknown) => void; onError: (e: unknown) => void };
    opts.onSuccess({ version: 3 });
    expect(toast.success).toHaveBeenCalledWith("Version 3 of MSA 2026 saved.");
    opts.onError(new ApiError(400, ["Not a PDF."]));
    expect(await screen.findByText("Not a PDF.")).toBeTruthy();
  });

  it("refuses a file that is not a PDF or is too large before sending anything", () => {
    render(<ClientAgreements clientId="c1" canWrite />);
    const input = screen.getByLabelText("New version file for MSA 2026");
    fireEvent.change(input, { target: { files: [file("scan.docx")] } });
    expect(screen.getByText("The agreement must be a PDF file.")).toBeTruthy();
    fireEvent.change(input, { target: { files: [file("big.pdf", 3 * 1024 * 1024)] } });
    expect(screen.getByText("The agreement must be 2 MB or smaller.")).toBeTruthy();
    expect(upload.mutate).not.toHaveBeenCalled();
  });

  it("does nothing when the file picker is cancelled", () => {
    render(<ClientAgreements clientId="c1" canWrite />);
    fireEvent.change(screen.getByLabelText("New version file for MSA 2026"), { target: { files: [] } });
    expect(upload.mutate).not.toHaveBeenCalled();
  });

  it("New version opens the file picker and shows Uploading while a file goes up", async () => {
    const user = userEvent.setup();
    const view = render(<ClientAgreements clientId="c1" canWrite />);
    const input = screen.getByLabelText("New version file for MSA 2026") as HTMLInputElement;
    const click = vi.spyOn(input, "click");
    await user.click(screen.getByRole("button", { name: /New version/ }));
    expect(click).toHaveBeenCalled();
    view.unmount();
    upload.isPending = true;
    render(<ClientAgreements clientId="c1" canWrite />);
    expect(screen.getByRole("button", { name: /Uploading…/ }).hasAttribute("disabled")).toBe(true);
  });
});

describe("ClientAgreements downloads and versions", () => {
  it("downloads the current file by version and name, and toasts a failure", async () => {
    const user = userEvent.setup();
    render(<ClientAgreements clientId="c1" canWrite={false} />);
    await user.click(screen.getByRole("button", { name: /Download/ }));
    expect(download.mutate).toHaveBeenCalledWith({ id: "a1", version: 2 }, expect.any(Object));
    const opts = download.mutate.mock.calls[0]![1] as { onSuccess: (b: Blob) => void; onError: (e: unknown) => void };
    const blob = new Blob(["x"]);
    opts.onSuccess(blob);
    expect(saver.saveBlob).toHaveBeenCalledWith(blob, "msa-v2.pdf");
    opts.onError(new ApiError(404, ["File not found."]));
    expect(toast.error).toHaveBeenCalledWith("File not found.");
  });

  it("lists all versions only when asked and the agreement has more than one", async () => {
    const user = userEvent.setup();
    const single = render(<ClientAgreements clientId="c1" canWrite={false} />);
    expect(screen.queryByRole("button", { name: /All versions/ })).toBeNull();
    single.unmount();
    q.useClientAgreements.mockReturnValue(page([agreement({ versionCount: 2 })]));
    q.useAgreementVersions.mockReturnValue({
      data: {
        items: [
          { id: "v1", version: 1, fileName: "msa-v1.pdf", sizeBytes: 3 * 1024 * 1024, uploadedAt: "2026-04-01T04:30:00.000Z", uploadedBy: { name: "Deepa Owner" } },
          { id: "v2", version: 2, fileName: "msa-v2.pdf", sizeBytes: 2048, uploadedAt: "2026-11-12T19:00:00.000Z", uploadedBy: { name: "Deepa Owner" } },
        ],
        total: 25,
        page: 1,
        pageSize: 10,
      },
      error: null,
    });
    render(<ClientAgreements clientId="c1" canWrite={false} />);
    expect(q.useAgreementVersions).toHaveBeenLastCalledWith("c1", "a1", 1, false);
    await user.click(screen.getByRole("button", { name: /All versions \(2\)/ }));
    expect(q.useAgreementVersions).toHaveBeenLastCalledWith("c1", "a1", 1, true);
    const row = screen.getByText(/v1 · msa-v1.pdf · 3.0 MB/);
    expect(row.textContent).toContain("Deepa Owner");
    await user.click(screen.getByRole("button", { name: "Download version 1" }));
    expect(download.mutate).toHaveBeenCalledWith({ id: "a1", version: 1 }, expect.any(Object));
    await user.click(screen.getByRole("button", { name: /Next/ }));
    expect(q.useAgreementVersions).toHaveBeenLastCalledWith("c1", "a1", 2, true);
    await user.click(screen.getByRole("button", { name: /All versions \(2\)/ }));
    expect(screen.queryByText(/msa-v1.pdf/)).toBeNull();
  });

  it("shows a skeleton and the error for the versions list", async () => {
    const user = userEvent.setup();
    q.useClientAgreements.mockReturnValue(page([agreement({ versionCount: 3 })]));
    q.useAgreementVersions.mockReturnValue({ data: undefined, error: null });
    const loading = render(<ClientAgreements clientId="c1" canWrite={false} />);
    await user.click(screen.getByRole("button", { name: /All versions/ }));
    expect(screen.queryByText(/v1 ·/)).toBeNull();
    loading.unmount();
    q.useAgreementVersions.mockReturnValue({ data: undefined, error: new ApiError(500, ["Versions failed."]) });
    render(<ClientAgreements clientId="c1" canWrite={false} />);
    await user.click(screen.getByRole("button", { name: /All versions/ }));
    expect(screen.getByText(/Versions failed\./)).toBeTruthy();
  });
});
