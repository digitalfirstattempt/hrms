// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/errors";
import { installDomPolyfills } from "@/lib/testing/dom";
import { BankFileDialog } from "./bank-file-dialog";

const q = vi.hoisted(() => ({ useBankFilePreview: vi.fn(), useDownloadBankFile: vi.fn() }));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock("./disbursement-queries", () => q);
vi.mock("sonner", () => ({ toast }));

let download: { mutate: ReturnType<typeof vi.fn>; isPending: boolean };
const preview = (data: unknown, error: unknown = null) => ({ data, error });
const data = (over: Record<string, unknown> = {}) => ({ count: 3, totalPaise: 12345000, notApprovedCount: 0, missingBankDetails: [], ...over });
const onOpenChange = vi.fn();
const show = () => render(<BankFileDialog month="2026-10" open onOpenChange={onOpenChange} />);

beforeEach(() => {
  installDomPolyfills();
  vi.clearAllMocks();
  download = { mutate: vi.fn(), isPending: false };
  q.useDownloadBankFile.mockReturnValue(download);
  q.useBankFilePreview.mockReturnValue(preview(data()));
});
afterEach(cleanup);

describe("BankFileDialog", () => {
  it("only loads the preview while open", () => {
    render(<BankFileDialog month="2026-10" open={false} onOpenChange={onOpenChange} />);
    expect(q.useBankFilePreview).toHaveBeenCalledWith("2026-10", false);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("shows the count and total in INR from paise", () => {
    show();
    expect(screen.getByText("Bank file for 2026-10")).toBeTruthy();
    expect(screen.getByText("₹1,23,450")).toBeTruthy();
    expect(screen.getByText((_, el) => el?.tagName === "P" && el.textContent === "3 payslips, ₹1,23,450 in all.")).toBeTruthy();
  });

  it("shows a skeleton until the preview arrives and keeps Download off", () => {
    q.useBankFilePreview.mockReturnValue(preview(undefined));
    show();
    expect(screen.queryByText(/in all\./)).toBeNull();
    expect(screen.getByRole("button", { name: /Download CSV/ })).toHaveProperty("disabled", true);
  });

  it("shows the API error when the preview is refused", () => {
    q.useBankFilePreview.mockReturnValue(preview(undefined, new ApiError(500, ["The bank file service is down."])));
    show();
    expect(screen.getByText("The bank file service is down.")).toBeTruthy();
  });

  it("names unapproved payslips and those missing bank details", () => {
    q.useBankFilePreview.mockReturnValue(preview(data({ notApprovedCount: 2, missingBankDetails: [{ code: 7, employee: "Deepa" }] })));
    show();
    expect(screen.getByText("2 payslips are not approved for payment yet and are left out.")).toBeTruthy();
    expect(screen.getByText("No account number or IFSC on file, left out:")).toBeTruthy();
    expect(screen.getByText("PAY-0007")).toBeTruthy();
  });

  it("downloads the generic layout by default and toasts success", async () => {
    const user = userEvent.setup();
    show();
    expect(screen.queryByText(/Bank templates have no totals row/)).toBeNull();
    await user.click(screen.getByRole("button", { name: /Download CSV/ }));
    const [vars, opts] = download.mutate.mock.calls[0];
    expect(vars).toEqual({ month: "2026-10", layout: "GENERIC" });
    opts.onSuccess();
    expect(toast.success).toHaveBeenCalledWith("Bank file downloaded.");
    opts.onError(new ApiError(409, ["Nothing to pay."]));
    expect(toast.error).toHaveBeenCalledWith("Nothing to pay.");
  });

  it("downloads a bank template after choosing it, with its warning", async () => {
    const user = userEvent.setup();
    show();
    await user.click(screen.getByRole("combobox", { name: "Bank layout" }));
    await user.click(screen.getByRole("option", { name: "HDFC Bank NEFT/RTGS upload" }));
    expect(screen.getByText(/Bank templates have no totals row/)).toBeTruthy();
    await user.click(screen.getByRole("button", { name: /Download CSV/ }));
    expect(download.mutate.mock.calls[0][0]).toEqual({ month: "2026-10", layout: "HDFC" });
  });

  it("disables Download when nothing is payable and while preparing", () => {
    q.useBankFilePreview.mockReturnValue(preview(data({ count: 0 })));
    const { unmount } = show();
    expect(screen.getByRole("button", { name: /Download CSV/ })).toHaveProperty("disabled", true);
    unmount();
    download.isPending = true;
    show();
    expect(screen.getByRole("button", { name: /Preparing…/ })).toHaveProperty("disabled", true);
  });

  it("Close closes the dialog", async () => {
    const user = userEvent.setup();
    show();
    await user.click(screen.getAllByRole("button", { name: "Close" })[0]!);
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });
});
