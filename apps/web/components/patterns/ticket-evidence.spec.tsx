// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/errors";
import { TicketEvidence } from "./ticket-evidence";

afterEach(cleanup);

const ITEMS = [
  { id: "e1", fileName: "statement.pdf", sizeBytes: 2048, uploadedAt: "2026-10-09T10:00:00.000Z", byVendor: true },
  { id: "e2", fileName: "reply.png", sizeBytes: 1024, uploadedAt: "2026-10-10T10:00:00.000Z", byVendor: false },
];

function setup(props: Partial<React.ComponentProps<typeof TicketEvidence>> = {}) {
  const upload = { mutate: vi.fn(), isPending: false, error: null, reset: vi.fn() };
  const onDownload = vi.fn();
  render(<TicketEvidence evidence={ITEMS} canAdd onDownload={onDownload} downloading={false} upload={upload} {...props} />);
  return { upload, onDownload, user: userEvent.setup() };
}

const fileInput = () => screen.getByLabelText("Add evidence") as HTMLInputElement;

describe("TicketEvidence", () => {
  it("shows the empty text when there is no evidence", () => {
    setup({ evidence: [], emptyText: "Nothing here." });
    expect(screen.getByText("Nothing here.")).toBeTruthy();
  });

  it("lists files with the side that added them, and downloads one", async () => {
    const { onDownload, user } = setup();
    expect(screen.getByText(/vendor ·/)).toBeTruthy();
    expect(screen.getByText(/First Attempt ·/)).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Download reply.png" }));
    expect(onDownload).toHaveBeenCalledWith(ITEMS[1]);
  });

  it("uses custom labels for the two sides", () => {
    setup({ labels: { own: "agency", other: "platform" } });
    expect(screen.getByText(/agency ·/)).toBeTruthy();
    expect(screen.getByText(/platform ·/)).toBeTruthy();
  });

  it("disables downloads while one runs", () => {
    setup({ downloading: true });
    expect((screen.getByRole("button", { name: "Download reply.png" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("hides the upload form when files cannot be added", () => {
    setup({ canAdd: false });
    expect(screen.queryByLabelText("Add evidence")).toBeNull();
  });

  it("says the limit is reached instead of offering an upload", () => {
    setup({ max: 2, noun: "request" });
    expect(screen.getByText("A request holds at most 2 files.")).toBeTruthy();
    expect(screen.queryByLabelText("Add evidence")).toBeNull();
  });

  it("keeps Upload off until a file is chosen, and uploads a good one", async () => {
    const { upload, user } = setup({ addLabel: "Add evidence" });
    const button = screen.getByRole("button", { name: /Upload/ }) as HTMLButtonElement;
    expect(button.disabled).toBe(true);
    await user.upload(fileInput(), new File(["x"], "scan.pdf", { type: "application/pdf" }));
    expect(upload.reset).toHaveBeenCalled();
    expect(button.disabled).toBe(false);
    await user.click(button);
    expect(upload.mutate).toHaveBeenCalledWith(expect.objectContaining({ name: "scan.pdf" }), expect.any(Object));
  });

  it("clears the file after a successful upload", async () => {
    const { upload, user } = setup();
    upload.mutate.mockImplementation((_f: File, options: { onSuccess: () => void }) => options.onSuccess());
    await user.upload(fileInput(), new File(["x"], "scan.pdf", { type: "application/pdf" }));
    await user.click(screen.getByRole("button", { name: /Upload/ }));
    expect((screen.getByRole("button", { name: /Upload/ }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("explains a file of the wrong type and does not upload it", async () => {
    const { upload } = setup();
    const user = userEvent.setup({ applyAccept: false });
    await user.upload(fileInput(), new File(["x"], "scan.exe", { type: "application/octet-stream" }));
    expect(screen.getByText("The document must be a PDF, JPG or PNG file.")).toBeTruthy();
    expect((screen.getByRole("button", { name: /Upload/ }) as HTMLButtonElement).disabled).toBe(true);
    expect(upload.mutate).not.toHaveBeenCalled();
  });

  it("shows the API's sentence when an upload fails, and Uploading while it runs", () => {
    setup({ upload: { mutate: vi.fn(), isPending: true, error: new ApiError(400, ["Too many files."]), reset: vi.fn() } });
    expect(screen.getByText("Too many files.")).toBeTruthy();
    expect(screen.getByRole("button", { name: /Uploading…/ })).toBeTruthy();
  });
});
