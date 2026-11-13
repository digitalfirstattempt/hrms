// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/errors";
import { installDomPolyfills } from "@/lib/testing/dom";
import { InvoiceEmailDialog } from "./invoice-email-dialog";

installDomPolyfills();

const mocks = vi.hoisted(() => ({
  mutate: vi.fn(),
  pending: false,
  toast: { success: vi.fn(), error: vi.fn() },
}));
vi.mock("sonner", () => ({ toast: mocks.toast }));
vi.mock("@/lib/invoice-emails", () => ({ useEmailInvoice: () => ({ mutate: mocks.mutate, isPending: mocks.pending }) }));

const INVOICE = { id: "inv-1", number: "INV-0007", client: { name: "Deepa Textiles" } };

beforeEach(() => {
  mocks.mutate.mockReset();
  mocks.toast.success.mockReset();
  mocks.toast.error.mockReset();
  mocks.pending = false;
});
afterEach(cleanup);

describe("InvoiceEmailDialog", () => {
  it("renders nothing without an invoice", () => {
    render(<InvoiceEmailDialog invoice={null} kind="INVOICE" onOpenChange={vi.fn()} />);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("asks to email the invoice, naming the number and the client", () => {
    render(<InvoiceEmailDialog invoice={INVOICE} kind="INVOICE" onOpenChange={vi.fn()} />);
    expect(screen.getByText("Email invoice INV-0007?")).toBeTruthy();
    expect(screen.getByText(/primary contact of Deepa Textiles/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Send email" })).toBeTruthy();
  });

  it("asks to send a reminder with the reminder wording", () => {
    render(<InvoiceEmailDialog invoice={INVOICE} kind="REMINDER" onOpenChange={vi.fn()} />);
    expect(screen.getByText("Send a reminder for INV-0007?")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Send reminder" })).toBeTruthy();
  });

  it("sends, toasts the address and closes on success", async () => {
    const onOpenChange = vi.fn();
    mocks.mutate.mockImplementation((_v: unknown, options: { onSuccess: (row: { toEmail: string }) => void }) => options.onSuccess({ toEmail: "accounts@example.com" }));
    render(<InvoiceEmailDialog invoice={INVOICE} kind="INVOICE" onOpenChange={onOpenChange} />);
    await userEvent.setup().click(screen.getByRole("button", { name: "Send email" }));
    expect(mocks.mutate).toHaveBeenCalledWith({ invoiceId: "inv-1", kind: "INVOICE" }, expect.any(Object));
    expect(mocks.toast.success).toHaveBeenCalledWith("INV-0007 emailed to accounts@example.com.");
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it("words the reminder's success toast differently", async () => {
    mocks.mutate.mockImplementation((_v: unknown, options: { onSuccess: (row: { toEmail: string }) => void }) => options.onSuccess({ toEmail: "a@example.com" }));
    render(<InvoiceEmailDialog invoice={INVOICE} kind="REMINDER" onOpenChange={vi.fn()} />);
    await userEvent.setup().click(screen.getByRole("button", { name: "Send reminder" }));
    expect(mocks.toast.success).toHaveBeenCalledWith("Reminder for INV-0007 sent to a@example.com.");
  });

  it("toasts the API's sentence and closes when the send is refused", async () => {
    const onOpenChange = vi.fn();
    mocks.mutate.mockImplementation((_v: unknown, options: { onError: (e: unknown) => void }) => options.onError(new ApiError(409, ["Email is not set up."])));
    render(<InvoiceEmailDialog invoice={INVOICE} kind="INVOICE" onOpenChange={onOpenChange} />);
    await userEvent.setup().click(screen.getByRole("button", { name: "Send email" }));
    expect(mocks.toast.error).toHaveBeenCalledWith("Email is not set up.");
    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));
  });

  it("closes on Cancel without sending", async () => {
    const onOpenChange = vi.fn();
    render(<InvoiceEmailDialog invoice={INVOICE} kind="INVOICE" onOpenChange={onOpenChange} />);
    await userEvent.setup().click(screen.getByRole("button", { name: "Cancel" }));
    expect(onOpenChange).toHaveBeenCalledWith(false);
    expect(mocks.mutate).not.toHaveBeenCalled();
  });

  it("disables the button and says Sending while the request runs", () => {
    mocks.pending = true;
    render(<InvoiceEmailDialog invoice={INVOICE} kind="INVOICE" onOpenChange={vi.fn()} />);
    expect((screen.getByRole("button", { name: "Sending…" }) as HTMLButtonElement).disabled).toBe(true);
  });
});
