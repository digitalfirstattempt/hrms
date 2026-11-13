// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/errors";
import { installDomPolyfills } from "@/lib/testing/dom";
import { EmployeeDocuments } from "./employee-documents";

const q = vi.hoisted(() => ({
  useEmployeeDocuments: vi.fn(),
  useUploadEmployeeDocument: vi.fn(),
  useDownloadEmployeeDocument: vi.fn(),
  useArchiveEmployeeDocument: vi.fn(),
}));
const session = vi.hoisted(() => ({ useCurrentUser: vi.fn() }));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
const saveBlob = vi.hoisted(() => vi.fn());
vi.mock("./queries", () => q);
vi.mock("@/lib/session", () => session);
vi.mock("sonner", () => ({ toast }));
vi.mock("@/lib/save-blob", () => ({ saveBlob }));

type Mutation = { mutate: ReturnType<typeof vi.fn>; reset: ReturnType<typeof vi.fn>; isPending: boolean; error: Error | null };
const mut = (): Mutation => ({ mutate: vi.fn(), reset: vi.fn(), isPending: false, error: null });
let upload: Mutation;
let download: Mutation;
let archive: Mutation;

const doc = (over: Record<string, unknown> = {}) => ({
  id: "d1",
  fileName: "offer-letter.pdf",
  sizeBytes: 2048,
  uploadedAt: "2026-04-10T19:00:00.000Z",
  uploadedBy: { id: "u1", name: "Deepa" },
  ...over,
});
const page = (items: unknown[], over: Record<string, unknown> = {}) => ({
  data: { items, page: 1, pageSize: 10, total: items.length, ...over },
  error: null,
  isPending: false,
});

beforeEach(() => {
  installDomPolyfills();
  vi.clearAllMocks();
  upload = mut();
  download = mut();
  archive = mut();
  q.useUploadEmployeeDocument.mockReturnValue(upload);
  q.useDownloadEmployeeDocument.mockReturnValue(download);
  q.useArchiveEmployeeDocument.mockReturnValue(archive);
  q.useEmployeeDocuments.mockReturnValue(page([doc()]));
  session.useCurrentUser.mockReturnValue({ id: "owner", role: "BOSS" });
});
afterEach(cleanup);

const show = () => render(<EmployeeDocuments employeeId="emp-1" employeeName="Deepa" />);
const file = (name: string, size: number, type = "application/pdf") => {
  const f = new File(["x"], name, { type });
  Object.defineProperty(f, "size", { value: size });
  return f;
};
const pick = (f: File) => fireEvent.change(screen.getByLabelText("Add a document"), { target: { files: [f] } });

describe("EmployeeDocuments list", () => {
  it("lists a document with size, uploader and the upload time in India time", () => {
    show();
    expect(screen.getByText("offer-letter.pdf")).toBeTruthy();
    // 19:00 UTC on 10 Apr is 00:30 on 11 Apr in India.
    expect(screen.getByText(/2 KB · added by Deepa on .*11 Apr/)).toBeTruthy();
    expect(screen.getByText(/Only the Owner and Accounts add or archive them/)).toBeTruthy();
  });

  it("gives a Recruiter read-only access to their own documents", () => {
    session.useCurrentUser.mockReturnValue({ id: "emp-1", role: "RECRUITER" });
    show();
    expect(screen.getByText(/Your documents/)).toBeTruthy();
    expect(screen.getByRole("button", { name: /Download/ })).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Archive offer-letter/ })).toBeNull();
    expect(screen.queryByLabelText("Add a document")).toBeNull();
  });

  it("shows skeletons while loading", () => {
    q.useEmployeeDocuments.mockReturnValue({ data: undefined, error: null, isPending: true });
    show();
    expect(screen.queryByText("offer-letter.pdf")).toBeNull();
    expect(screen.queryByText(/No documents yet/)).toBeNull();
  });

  it("shows the API sentence on a load failure and No access on a 403", () => {
    q.useEmployeeDocuments.mockReturnValue({ data: undefined, error: new ApiError(500, ["Could not load."]), isPending: false });
    const { unmount } = show();
    expect(screen.getByText("Could not load.")).toBeTruthy();
    unmount();
    q.useEmployeeDocuments.mockReturnValue({ data: undefined, error: new ApiError(403, ["Nope"]), isPending: false });
    show();
    expect(screen.getByText("No access")).toBeTruthy();
  });

  it("invites the Owner to add the first document, and tells others there are none", () => {
    q.useEmployeeDocuments.mockReturnValue(page([]));
    const { unmount } = show();
    expect(screen.getByText("No documents yet. Add the first one below.")).toBeTruthy();
    unmount();
    session.useCurrentUser.mockReturnValue({ id: "emp-1", role: "RECRUITER" });
    show();
    expect(screen.getByText("No documents yet.")).toBeTruthy();
  });

  it("pages through more than ten documents", async () => {
    const user = userEvent.setup();
    q.useEmployeeDocuments.mockReturnValue(page([doc()], { total: 25 }));
    show();
    expect(screen.getByText("Showing 1–10 of 25")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: /Next/ }));
    expect(q.useEmployeeDocuments).toHaveBeenLastCalledWith("emp-1", 2, 10);
  });
});

describe("EmployeeDocuments download and archive", () => {
  it("downloads and hands the file to the browser under its name", async () => {
    const user = userEvent.setup();
    show();
    await user.click(screen.getByRole("button", { name: /Download/ }));
    const [args, opts] = download.mutate.mock.calls[0];
    expect(args).toEqual({ employeeId: "emp-1", documentId: "d1" });
    const blob = new Blob(["x"]);
    opts.onSuccess(blob);
    expect(saveBlob).toHaveBeenCalledWith(blob, "offer-letter.pdf");
    opts.onError(new ApiError(404, ["Document not found."]));
    expect(toast.error).toHaveBeenCalledWith("Document not found.");
  });

  it("disables Download while one is running", () => {
    download.isPending = true;
    show();
    expect((screen.getByRole("button", { name: /Download/ }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("confirms before archiving, then toasts and closes the dialog", async () => {
    const user = userEvent.setup();
    show();
    await user.click(screen.getByRole("button", { name: "Archive offer-letter.pdf" }));
    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getByText("Archive offer-letter.pdf?")).toBeTruthy();
    expect(within(dialog).getByText(/leaves Deepa's documents list/)).toBeTruthy();
    expect(archive.mutate).not.toHaveBeenCalled();
    await user.click(within(dialog).getByRole("button", { name: "Archive document" }));
    const [args, opts] = archive.mutate.mock.calls[0];
    expect(args).toEqual({ employeeId: "emp-1", documentId: "d1" });
    act(() => opts.onSuccess());
    expect(toast.success).toHaveBeenCalledWith("offer-letter.pdf archived.");
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("toasts the API sentence when archiving fails and keeps the dialog", async () => {
    const user = userEvent.setup();
    show();
    await user.click(screen.getByRole("button", { name: "Archive offer-letter.pdf" }));
    await user.click(screen.getByRole("button", { name: "Archive document" }));
    act(() => archive.mutate.mock.calls[0][1].onError(new ApiError(409, ["Already archived."])));
    expect(toast.error).toHaveBeenCalledWith("Already archived.");
    expect(screen.getByRole("dialog")).toBeTruthy();
  });

  it("closes the archive dialog on Cancel without archiving", async () => {
    const user = userEvent.setup();
    show();
    await user.click(screen.getByRole("button", { name: "Archive offer-letter.pdf" }));
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(archive.mutate).not.toHaveBeenCalled();
  });
});

describe("EmployeeDocuments upload", () => {
  it("keeps Upload off until a file is chosen", () => {
    show();
    expect((screen.getByRole("button", { name: /Upload/ }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("uploads a valid PDF, toasts, clears the input and returns to page 1", async () => {
    const user = userEvent.setup();
    q.useEmployeeDocuments.mockReturnValue(page([doc()], { total: 25, page: 2 }));
    show();
    const pdf = file("pan-card.pdf", 5000);
    pick(pdf);
    await user.click(screen.getByRole("button", { name: /Upload/ }));
    const [args, opts] = upload.mutate.mock.calls[0];
    expect(args).toEqual({ employeeId: "emp-1", file: pdf });
    act(() => opts.onSuccess({ fileName: "pan-card.pdf" }));
    expect(toast.success).toHaveBeenCalledWith("pan-card.pdf added.");
    expect((screen.getByRole("button", { name: /Upload/ }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("refuses a wrong type, an empty file and a file over 2 MB before sending", () => {
    show();
    pick(file("notes.txt", 100, "text/plain"));
    expect(screen.getByText("The document must be a PDF, JPG or PNG file.")).toBeTruthy();
    expect((screen.getByRole("button", { name: /Upload/ }) as HTMLButtonElement).disabled).toBe(true);
    pick(file("a.png", 0, "image/png"));
    expect(screen.getByText("The document is empty.")).toBeTruthy();
    pick(file("big.jpg", 3 * 1024 * 1024, "image/jpeg"));
    expect(screen.getByText("The document must be 2 MB or smaller.")).toBeTruthy();
    expect(upload.mutate).not.toHaveBeenCalled();
  });

  it("does not submit when the form is sent with no file (Enter)", () => {
    show();
    fireEvent.submit(screen.getByLabelText("Add a document").closest("form") as HTMLFormElement);
    expect(upload.mutate).not.toHaveBeenCalled();
  });

  it("does not submit an invalid file even if the form is submitted directly", () => {
    show();
    pick(file("notes.txt", 100, "text/plain"));
    fireEvent.submit(screen.getByLabelText("Add a document").closest("form") as HTMLFormElement);
    expect(upload.mutate).not.toHaveBeenCalled();
  });

  it("shows the API's sentence when the server refuses the upload", () => {
    upload.error = new ApiError(422, ["The file content is not a PDF."]);
    show();
    expect(screen.getByText("The file content is not a PDF.")).toBeTruthy();
  });

  it("shows Uploading… and resets a stale error when the choice changes", () => {
    upload.isPending = true;
    show();
    expect(screen.getByRole("button", { name: /Uploading…/ })).toBeTruthy();
    pick(file("a.pdf", 10));
    expect(upload.reset).toHaveBeenCalled();
  });

  it("treats clearing the file picker as no file", () => {
    show();
    pick(file("a.pdf", 10));
    fireEvent.change(screen.getByLabelText("Add a document"), { target: { files: [] } });
    expect((screen.getByRole("button", { name: /Upload/ }) as HTMLButtonElement).disabled).toBe(true);
  });
});
