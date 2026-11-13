// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { formatPaise } from "@/lib/money";
import { PlatformInvoiceTable, PlatformPaymentTable, PlatformTransactionTable, type PlatformInvoice, type PlatformPayment, type PlatformTransaction } from "./platform-billing-tables";

vi.mock("@/lib/api/client", () => ({ api: {} }));

afterEach(cleanup);

const INVOICE = {
  id: "i1",
  number: "SUB/26-27/0001",
  code: 1,
  agencyName: "Deepa Staffing",
  planName: "Growth",
  interval: "MONTHLY",
  periodStart: "2026-09-30T18:30:00.000Z",
  periodEnd: "2026-10-30T18:30:00.000Z",
  totalPaise: 118000,
  cgstPaise: 9000,
  sgstPaise: 9000,
  igstPaise: 0,
  outstandingPaise: 50000,
  dueDate: "2026-10-15",
  standing: "OVERDUE",
} as unknown as PlatformInvoice;

const PAYMENT = {
  id: "p1",
  code: 3,
  agencyName: "Deepa Staffing",
  invoiceNumber: "SUB/26-27/0001",
  amountPaise: 70000,
  receivedOn: "2026-10-10",
  method: "UPI",
  reference: "UTR123",
  recordedByName: "Deepa",
  reversedAt: null,
} as unknown as PlatformPayment;

const TRANSACTION = {
  id: "t1",
  createdAt: "2026-10-09T10:00:00.000Z",
  agencyName: "Deepa Staffing",
  kind: "INVOICE_ISSUED",
  paymentCode: null,
  note: null,
  invoiceNumber: "SUB/26-27/0001",
  amountPaise: 118000,
  actorName: null,
} as unknown as PlatformTransaction;

describe("PlatformInvoiceTable", () => {
  it("prints the invoice as the API sent it, with tax added from its three parts", () => {
    render(<PlatformInvoiceTable items={[INVOICE]} showAgency actions={() => <button type="button">Pay</button>} />);
    expect(screen.getByText("SUB/26-27/0001")).toBeTruthy();
    expect(screen.getByText("Deepa Staffing")).toBeTruthy();
    expect(screen.getByText(formatPaise(118000))).toBeTruthy();
    expect(screen.getByText(formatPaise(18000))).toBeTruthy();
    expect(screen.getByText(formatPaise(50000))).toBeTruthy();
    expect(screen.getByRole("button", { name: "Pay" })).toBeTruthy();
  });

  it("leaves the agency column out for an agency's own list", () => {
    render(<PlatformInvoiceTable items={[INVOICE]} showAgency={false} actions={() => null} />);
    expect(screen.queryByRole("columnheader", { name: "Agency" })).toBeNull();
    expect(screen.queryByText("Deepa Staffing")).toBeNull();
  });
});

describe("PlatformPaymentTable", () => {
  it("prints the payment with how it was paid and its reference", () => {
    render(<PlatformPaymentTable items={[PAYMENT]} showAgency />);
    expect(screen.getByText(formatPaise(70000))).toBeTruthy();
    expect(screen.getByText("UTR123")).toBeTruthy();
    expect(screen.getByText("Deepa")).toBeTruthy();
    expect(screen.queryByText("Reversed")).toBeNull();
    expect(screen.queryByRole("columnheader", { name: "Actions" })).toBeNull();
  });

  it("marks a reversed payment, omits an empty reference and the agency column when asked, and shows row actions", () => {
    render(<PlatformPaymentTable items={[{ ...PAYMENT, reversedAt: "2026-10-11T00:00:00.000Z", reference: null }]} showAgency={false} actions={() => <button type="button">Reverse</button>} />);
    expect(screen.getByText("Reversed")).toBeTruthy();
    expect(screen.queryByText("UTR123")).toBeNull();
    expect(screen.queryByText("Deepa Staffing")).toBeNull();
    expect(screen.getByRole("button", { name: "Reverse" })).toBeTruthy();
    expect(screen.getByRole("columnheader", { name: "Actions" })).toBeTruthy();
  });
});

describe("PlatformTransactionTable", () => {
  it("shows what raises the owed amount with a plus and who did it (Automatic for the system)", () => {
    render(<PlatformTransactionTable items={[TRANSACTION]} showAgency />);
    expect(screen.getByText(`+${formatPaise(118000)}`)).toBeTruthy();
    expect(screen.getByText("Automatic")).toBeTruthy();
    expect(screen.getByText("Deepa Staffing")).toBeTruthy();
  });

  it("shows what takes from it with a minus, the payment code, the note and the actor", () => {
    render(
      <PlatformTransactionTable
        items={[{ ...TRANSACTION, kind: "PAYMENT_RECORDED", paymentCode: 3, note: "Part payment", actorName: "Deepa", amountPaise: 70000 } as unknown as PlatformTransaction]}
        showAgency={false}
      />,
    );
    expect(screen.getByText(`−${formatPaise(70000)}`)).toBeTruthy();
    expect(screen.getByText("Part payment")).toBeTruthy();
    expect(screen.getByText("Deepa")).toBeTruthy();
    expect(screen.queryByText("Deepa Staffing")).toBeNull();
  });
});
