// @vitest-environment jsdom
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/errors";
import { installDomPolyfills } from "@/lib/testing/dom";
import { InvoiceDetailSheet } from "./invoice-detail-sheet";

const mocks = vi.hoisted(() => ({
  invoice: vi.fn(),
  payments: vi.fn(),
  emails: vi.fn(),
  download: { mutate: vi.fn(), isPending: false },
  toast: { success: vi.fn(), error: vi.fn() },
}));
vi.mock("@/lib/pipeline-config", () => ({ useStageName: () => (s: string) => s }));
vi.mock("./queries", () => ({
  EMAILS_SHOWN: 5,
  useInvoice: mocks.invoice,
  useInvoicePayments: mocks.payments,
  useInvoiceEmails: mocks.emails,
  useDownloadInvoice: () => mocks.download,
}));
vi.mock("sonner", () => ({ toast: mocks.toast }));
vi.mock("./invoice-reconciliation", () => ({ InvoiceReconciliation: ({ invoiceId }: { invoiceId: string }) => <p>reconciliation {invoiceId}</p> }));
vi.mock("@/components/patterns/invoice-email-dialog", () => ({
  InvoiceEmailDialog: ({ invoice, kind, onOpenChange }: { invoice: { number: string } | null; kind: string; onOpenChange: (o: boolean) => void }) =>
    invoice ? (
      <div>
        <p>
          email dialog {kind} {invoice.number}
        </p>
        <button type="button" onClick={() => onOpenChange(false)}>
          close email
        </button>
        <button type="button" onClick={() => onOpenChange(true)}>
          keep email
        </button>
      </div>
    ) : null,
}));

const full = (over: Record<string, unknown> = {}) => ({
  id: "i1",
  number: "INV/26-27/0004",
  kind: "PLACEMENT",
  billingMonth: null,
  site: null,
  costCentre: null,
  client: { name: "Deepa Foods" },
  invoiceDate: "2026-10-01",
  dueDate: "2026-10-31",
  status: "ISSUED",
  standing: "OPEN",
  gstRatePercent: 18,
  interState: false,
  subtotalPaise: 10000000,
  exemptPaise: 0,
  cgstPaise: 900000,
  sgstPaise: 900000,
  igstPaise: 0,
  totalPaise: 11800000,
  taxStatement: null,
  settledPaise: 0,
  receivedPaise: 0,
  tdsPaise: 0,
  outstandingPaise: 11800000,
  debitOwedPaise: 0,
  clientGstin: "27AAPFU0939F1ZV",
  companyGstin: "29AAAAA0000A1Z5",
  createdBy: { name: "Deepa Accounts" },
  notes: null,
  eligibilityOverride: null,
  voided: null,
  lines: [{ id: "l1", candidateName: "Deepa Candidate", requirementTitle: "Cook", feePaise: 10000000, lineKind: null, submissionId: null, selectedOn: null, joiningDate: "2026-09-01" }],
  ...over,
});
const loaded = (data: unknown) => ({ data, isPending: false, error: null });
const open = (id: string | null = "i1", canWrite = true, onVoid = vi.fn(), onOpenChange = vi.fn()) =>
  render(<InvoiceDetailSheet id={id} canWrite={canWrite} onOpenChange={onOpenChange} onVoid={onVoid} />);

beforeEach(() => {
  installDomPolyfills();
  vi.clearAllMocks();
  mocks.download.isPending = false;
  mocks.invoice.mockReturnValue(loaded(full()));
  mocks.payments.mockReturnValue(loaded({ items: [], total: 0 }));
  mocks.emails.mockReturnValue(loaded({ items: [], total: 0 }));
});
afterEach(cleanup);

describe("InvoiceDetailSheet states", () => {
  it("renders nothing without an id", () => {
    open(null);
    expect(screen.queryByText("Amounts")).toBeNull();
  });

  it("shows a loading skeleton and a load error", () => {
    mocks.invoice.mockReturnValue({ data: undefined, isPending: true, error: null });
    const view = open();
    expect(document.querySelectorAll('[data-slot="skeleton"]').length).toBe(4);
    view.unmount();
    mocks.invoice.mockReturnValue({ data: undefined, isPending: false, error: new ApiError(403, ["No access."]) });
    open();
    expect(screen.getByRole("heading", { name: "Invoice" })).toBeTruthy();
    expect(screen.getByText(/No access/)).toBeTruthy();
  });
});

describe("InvoiceDetailSheet amounts", () => {
  it("shows the number, client, India-style dates and the CGST and SGST halves of the rate", () => {
    open();
    expect(screen.getByText("INV/26-27/0004")).toBeTruthy();
    expect(screen.getByText("Deepa Foods")).toBeTruthy();
    expect(screen.getByText("Invoiced 1 Oct 2026 · due 31 Oct 2026")).toBeTruthy();
    const amounts = screen.getByRole("region", { name: "Amounts" });
    expect(within(amounts).getByText("Subtotal")).toBeTruthy();
    expect(within(amounts).getByText("₹1,00,000")).toBeTruthy();
    expect(within(amounts).getByText("CGST 9%")).toBeTruthy();
    expect(within(amounts).getByText("SGST 9%")).toBeTruthy();
    expect(within(amounts).getAllByText("₹9,000")).toHaveLength(2);
    expect(within(amounts).getAllByText("₹1,18,000", { selector: "dd" })).toHaveLength(2);
    expect(within(amounts).queryByText(/IGST/)).toBeNull();
  });

  it("shows IGST for an inter-state invoice, at the full rate", () => {
    mocks.invoice.mockReturnValue(loaded(full({ interState: true, igstPaise: 1800000, cgstPaise: 0, sgstPaise: 0 })));
    open();
    expect(screen.getByText("IGST 18%")).toBeTruthy();
    expect(screen.getByText("₹18,000")).toBeTruthy();
    expect(screen.queryByText(/CGST/)).toBeNull();
  });

  it("shows odd half rates exactly, like 2.5 for a 5% invoice", () => {
    mocks.invoice.mockReturnValue(loaded(full({ gstRatePercent: 5 })));
    open();
    expect(screen.getByText("CGST 2.5%")).toBeTruthy();
  });

  it("separates pure-agent reimbursement from the taxable value, and prints the tax statement", () => {
    mocks.invoice.mockReturnValue(loaded(full({ exemptPaise: 2000000, taxStatement: "Reimbursement as pure agent." })));
    open();
    expect(screen.getByText("Pure-agent reimbursement, no GST")).toBeTruthy();
    expect(screen.getByText("₹20,000")).toBeTruthy();
    expect(screen.getByText("Taxable value")).toBeTruthy();
    expect(screen.getByText("₹80,000")).toBeTruthy();
    expect(screen.getByText("Reimbursement as pure agent.")).toBeTruthy();
  });

  it("shows received, TDS withheld and an unpaid debit note when they exist", () => {
    mocks.invoice.mockReturnValue(loaded(full({ settledPaise: 5000000, receivedPaise: 4500000, tdsPaise: 500000, outstandingPaise: 6800000, debitOwedPaise: 118000 })));
    open();
    expect(screen.getByText("Received")).toBeTruthy();
    expect(screen.getByText("₹45,000")).toBeTruthy();
    expect(screen.getByText("TDS withheld")).toBeTruthy();
    expect(screen.getByText("₹68,000")).toBeTruthy();
    expect(screen.getByText("Unpaid debit note")).toBeTruthy();
  });

  it("leaves TDS out when nothing was withheld", () => {
    mocks.invoice.mockReturnValue(loaded(full({ settledPaise: 100000, receivedPaise: 100000 })));
    open();
    expect(screen.getByText("Received")).toBeTruthy();
    expect(screen.queryByText("TDS withheld")).toBeNull();
  });

  it("shows the staffing month, site and cost centre badges", () => {
    mocks.invoice.mockReturnValue(loaded(full({ kind: "STAFFING", billingMonth: "2026-09-01", site: "Pune plant", costCentre: "CC-7" })));
    open();
    expect(screen.getByText("Staffing · September 2026")).toBeTruthy();
    expect(screen.getByText("Pune plant")).toBeTruthy();
    expect(screen.getByText("Cost centre CC-7")).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Billed staffing" })).toBeTruthy();
  });

  it("words the billed lines: joined, selected, and a staffing line kind", () => {
    mocks.invoice.mockReturnValue(
      loaded(
        full({
          lines: [
            { id: "l1", candidateName: "Deepa One", requirementTitle: "Cook", feePaise: 100000, lineKind: null, submissionId: null, selectedOn: null, joiningDate: "2026-09-01" },
            { id: "l2", candidateName: "Deepa Two", requirementTitle: "Driver", feePaise: 200000, lineKind: null, submissionId: "s1", selectedOn: "2026-09-05", joiningDate: "2026-09-01" },
            { id: "l3", candidateName: "Deepa Three", requirementTitle: "Overtime", feePaise: 300000, lineKind: "EXTRA", submissionId: null, selectedOn: null, joiningDate: "2026-09-01" },
          ],
        }),
      ),
    );
    open();
    expect(screen.getByRole("heading", { name: "Billed candidates" })).toBeTruthy();
    expect(screen.getByText(/Cook · joined 1 Sep\w* 2026/)).toBeTruthy();
    expect(screen.getByText(/Driver · selected 5 Sep\w* 2026/)).toBeTruthy();
    expect(screen.getByText("Overtime")).toBeTruthy();
    expect(screen.getByText("₹3,000")).toBeTruthy();
  });

  it("shows GSTINs, who raised it and the notes when there are some", () => {
    mocks.invoice.mockReturnValue(loaded(full({ notes: "Pay within 30 days" })));
    open();
    expect(screen.getByText("27AAPFU0939F1ZV")).toBeTruthy();
    expect(screen.getByText("29AAAAA0000A1Z5")).toBeTruthy();
    expect(screen.getByText("Deepa Accounts")).toBeTruthy();
    expect(screen.getByText("Pay within 30 days")).toBeTruthy();
  });

  it("shows the eligibility override with who, when and the failures", () => {
    mocks.invoice.mockReturnValue(
      loaded(full({ eligibilityOverride: { overriddenBy: { name: "Deepa Owner" }, overriddenAt: "2026-10-05T19:00:00.000Z", reason: "Client pressed", failures: [{ message: "Joins on 1 Nov." }] } })),
    );
    open();
    const section = screen.getByRole("region", { name: "Eligibility override" });
    expect(within(section).getByText("Raised past eligibility checks by Deepa Owner")).toBeTruthy();
    expect(within(section).getByText(/6 Oct/)).toBeTruthy();
    expect(within(section).getByText("“Client pressed”")).toBeTruthy();
    expect(within(section).getByText("Joins on 1 Nov.")).toBeTruthy();
  });

  it("shows who voided it and why", () => {
    mocks.invoice.mockReturnValue(loaded(full({ voided: { voidedBy: { name: "Deepa Owner" }, voidedAt: "2026-10-05T19:00:00.000Z", reason: "Wrong GSTIN" } })));
    open();
    const section = screen.getByRole("region", { name: "Void" });
    expect(within(section).getByText("Voided by Deepa Owner")).toBeTruthy();
    expect(within(section).getByText("“Wrong GSTIN”")).toBeTruthy();
  });

  it("renders the reconciliation for this invoice", () => {
    open();
    expect(screen.getByText("reconciliation i1")).toBeTruthy();
  });
});

describe("InvoiceDetailSheet payments and emails", () => {
  it("lists payments with code, method, India date, reference and TDS; a reversed one is marked", () => {
    mocks.payments.mockReturnValue(
      loaded({
        items: [
          { id: "p1", code: 3, method: "UPI", receivedOn: "2026-10-05", reference: "UTR1", tdsPaise: 10000, amountPaise: 400000, reversed: null },
          { id: "p2", code: 4, method: "CHEQUE", receivedOn: "2026-10-06", reference: null, tdsPaise: 0, amountPaise: 100000, reversed: { reason: "Bounced" } },
        ],
        total: 5,
      }),
    );
    open();
    expect(screen.getByText("PMT-0003")).toBeTruthy();
    expect(screen.getByText(/5 Oct 2026 · UTR1 · TDS ₹100/)).toBeTruthy();
    expect(screen.getByText("Reversed: Bounced")).toBeTruthy();
    expect(screen.getByText("₹1,000").className).toContain("line-through");
    expect(screen.getByText("Showing the latest 2 of 5. The Payments page lists them all.")).toBeTruthy();
  });

  it("shows nothing for no payments, while loading, and an error for a failed list", () => {
    open();
    expect(screen.queryByRole("heading", { name: "Payments" })).toBeNull();
    cleanup();
    mocks.payments.mockReturnValue({ data: undefined, isPending: true, error: null });
    open();
    expect(screen.queryByRole("heading", { name: "Payments" })).toBeNull();
    cleanup();
    mocks.payments.mockReturnValue({ data: undefined, isPending: false, error: new ApiError(500, ["Payments failed."]) });
    open();
    expect(screen.getByText(/Payments failed/)).toBeTruthy();
  });

  it("shows the email log to writers with Sent and Failed attempts, the reason and the cap note", () => {
    mocks.emails.mockReturnValue(
      loaded({
        items: [
          { id: "m1", toEmail: "deepa@example.com", kind: "INVOICE", sentBy: { name: "Deepa Accounts" }, createdAt: "2026-10-05T19:00:00.000Z", status: "SENT", error: null },
          { id: "m2", toEmail: "deepa@example.com", kind: "REMINDER", sentBy: { name: "Deepa Accounts" }, createdAt: "2026-10-06T19:00:00.000Z", status: "FAILED", error: "Mailbox full" },
        ],
        total: 9,
      }),
    );
    open();
    expect(mocks.emails).toHaveBeenCalledWith("i1", true);
    expect(screen.getAllByText("deepa@example.com")).toHaveLength(2);
    expect(screen.getByText("Mailbox full")).toBeTruthy();
    expect(screen.getByText("Showing the latest 5 of 9.")).toBeTruthy();
  });

  it("hides the email log from a reader but still asks the hook only for writers", () => {
    open("i1", false);
    expect(screen.queryByRole("heading", { name: "Emails" })).toBeNull();
    expect(mocks.emails).not.toHaveBeenCalled();
  });

  it("shows an error for a failed email log, and nothing when empty or loading", () => {
    mocks.emails.mockReturnValue({ data: undefined, isPending: false, error: new ApiError(500, ["Emails failed."]) });
    open();
    expect(screen.getByText(/Emails failed/)).toBeTruthy();
    cleanup();
    mocks.emails.mockReturnValue({ data: undefined, isPending: true, error: null });
    open();
    expect(screen.queryByRole("heading", { name: "Emails" })).toBeNull();
  });
});

describe("InvoiceDetailSheet actions", () => {
  it("downloads the PDF, and toasts the API's message when it fails", async () => {
    const user = userEvent.setup();
    open();
    await user.click(screen.getByRole("button", { name: /Download PDF/ }));
    expect(mocks.download.mutate).toHaveBeenCalledWith(expect.objectContaining({ id: "i1" }), expect.any(Object));
    (mocks.download.mutate.mock.calls[0]?.[1] as { onError: (e: unknown) => void }).onError(new ApiError(500, ["PDF failed."]));
    expect(mocks.toast.error).toHaveBeenCalledWith("PDF failed.");
  });

  it("shows Preparing… and disables the download while it runs", () => {
    mocks.download.isPending = true;
    open();
    expect(screen.getByRole("button", { name: /Preparing/ }).hasAttribute("disabled")).toBe(true);
  });

  it("a reader only gets the download", () => {
    open("i1", false);
    expect(screen.getByRole("button", { name: /Download PDF/ })).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Send by email/ })).toBeNull();
    expect(screen.queryByRole("button", { name: /Void invoice/ })).toBeNull();
    expect(screen.queryByRole("link", { name: /Record payment/ })).toBeNull();
  });

  it("a writer on an issued, unpaid invoice can email, void and record a payment (a link carrying the invoice id)", () => {
    open();
    expect(screen.getByRole("button", { name: /Send by email/ })).toBeTruthy();
    expect(screen.getByRole("button", { name: /Void invoice/ }).hasAttribute("disabled")).toBe(false);
    expect(screen.getByRole("link", { name: /Record payment/ }).getAttribute("href")).toBe("/payments?record=i1");
    expect(screen.queryByRole("button", { name: /Send reminder/ })).toBeNull();
  });

  it("opens the invoice email dialog and closes it", async () => {
    const user = userEvent.setup();
    open();
    await user.click(screen.getByRole("button", { name: /Send by email/ }));
    expect(screen.getByText("email dialog INVOICE INV/26-27/0004")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "keep email" }));
    expect(screen.getByText(/email dialog/)).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "close email" }));
    expect(screen.queryByText(/email dialog/)).toBeNull();
  });

  it("an overdue invoice offers a reminder through the same dialog", async () => {
    const user = userEvent.setup();
    mocks.invoice.mockReturnValue(loaded(full({ standing: "OVERDUE" })));
    open();
    await user.click(screen.getByRole("button", { name: /Send reminder/ }));
    expect(screen.getByText("email dialog REMINDER INV/26-27/0004")).toBeTruthy();
  });

  it("void hands the invoice to the caller; with money received it is off and says to reverse the payments first", async () => {
    const user = userEvent.setup();
    const onVoid = vi.fn();
    open("i1", true, onVoid);
    await user.click(screen.getByRole("button", { name: /Void invoice/ }));
    expect(onVoid).toHaveBeenCalledWith(expect.objectContaining({ id: "i1" }));
    cleanup();
    mocks.invoice.mockReturnValue(loaded(full({ settledPaise: 100000, receivedPaise: 100000 })));
    open();
    const button = screen.getByRole("button", { name: /Void invoice/ });
    expect(button.hasAttribute("disabled")).toBe(true);
    expect(button.getAttribute("title")).toBe("Reverse its payments first");
  });

  it("offers no write action on a void invoice, and no Record payment once nothing is outstanding", () => {
    mocks.invoice.mockReturnValue(loaded(full({ status: "VOID" })));
    open();
    expect(screen.queryByRole("button", { name: /Send by email/ })).toBeNull();
    expect(screen.queryByRole("link", { name: /Record payment/ })).toBeNull();
    cleanup();
    mocks.invoice.mockReturnValue(loaded(full({ outstandingPaise: 0, settledPaise: 11800000, receivedPaise: 11800000 })));
    open();
    expect(screen.getByRole("button", { name: /Send by email/ })).toBeTruthy();
    expect(screen.queryByRole("link", { name: /Record payment/ })).toBeNull();
  });
});
