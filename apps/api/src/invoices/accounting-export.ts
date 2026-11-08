import {
  BILLING_DISPUTE_KIND_LABEL,
  BILLING_DISPUTE_REASON_LABEL,
  BILLING_DISPUTE_STATUS_LABEL,
  INVOICE_NOTE_KIND_LABEL,
  PAYMENT_METHOD_LABEL,
  SITE_TAX_TREATMENT_LABEL,
  type BillingDisputeKind,
  type BillingDisputeReason,
  type BillingDisputeStatus,
  type InvoiceNoteKind,
  type SiteTaxTreatment,
  type AccountingExportKind,
  type AccountingExportTarget,
  type PaymentMethod,
} from '@fa/shared';
import { csvField, rupeesText } from '../reports/report-csv.js';

/** Lets Excel read UTF-8 names correctly. */
const BOM = '﻿';

/** One invoice as a sales voucher (T-863, D-165). Money is integer paise. */
export type SalesRow = {
  number: string;
  code: number;
  /** `YYYY-MM-DD`. */
  invoiceDate: string;
  dueDate: string;
  clientName: string;
  clientGstin: string;
  placeOfSupply: string | null;
  sacCode: string | null;
  /** The cost centre of a site invoice (D-405), else null (T-1272, D-631). */
  costCentre: string | null;
  /** How the invoice was taxed (D-1115). */
  taxTreatment: SiteTaxTreatment;
  subtotalPaise: number;
  /** The part of the subtotal that is a pure-agent reimbursement, outside GST value (D-1135). */
  exemptPaise: number;
  cgstPaise: number;
  sgstPaise: number;
  igstPaise: number;
  totalPaise: number;
  void: boolean;
};

/** One payment that still counts, as a receipt voucher. */
export type ReceiptRow = {
  code: number;
  /** `YYYY-MM-DD`. */
  receivedOn: string;
  reference: string | null;
  method: PaymentMethod;
  amountPaise: number;
  tdsPaise: number;
  invoiceNumber: string;
  clientName: string;
};

/**
 * One billing dispute that was not withdrawn (T-1170, D-530), with the note it raised. The four amounts are taxable
 * paise and are the same figures `GET /billing-disputes` totals: credited and debited are the note's taxable value
 * under its own kind, upheld is the contested amount of an UPHELD dispute, so each column adds up to the list's total.
 */
export type DisputeRow = {
  /** `YYYY-MM-DD`, the India day the dispute was recorded. */
  recordedOn: string;
  clientName: string;
  invoiceNumber: string;
  kind: BillingDisputeKind;
  reason: BillingDisputeReason;
  status: BillingDisputeStatus;
  contestedPaise: number;
  note: {
    number: string;
    kind: InvoiceNoteKind;
    subtotalPaise: number;
    totalPaise: number;
  } | null;
};

/** One credit or debit note as a voucher (T-9858, D-960). Money is integer paise. */
export type NoteRow = {
  /** `CN/26-27/0001` or `DN/26-27/0001`. */
  number: string;
  kind: InvoiceNoteKind;
  /** `YYYY-MM-DD`. */
  noteDate: string;
  clientName: string;
  invoiceNumber: string;
  subtotalPaise: number;
  exemptPaise: number;
  cgstPaise: number;
  sgstPaise: number;
  igstPaise: number;
  totalPaise: number;
};

type Column<R> = readonly [header: string, cell: (row: R) => string];
type Layout<R> = Record<AccountingExportTarget, readonly Column<R>[]>;

/** `2026-04-05` as Tally reads it: `05-04-2026`. */
const dmy = (day: string) => day.split('-').reverse().join('-');
const iso = (day: string) => day;
const text = (value: string | null) => value ?? '';
const invoiceRef = (code: number) => `INV-${String(code).padStart(4, '0')}`;
const paymentRef = (code: number) => `PMT-${String(code).padStart(4, '0')}`;

const SALES: Layout<SalesRow> = {
  TALLY: [
    ['Voucher Date', (r) => dmy(r.invoiceDate)],
    ['Voucher Type Name', () => 'Sales'],
    ['Voucher Number', (r) => r.number],
    ['Reference No', (r) => invoiceRef(r.code)],
    ['Party Ledger Name', (r) => r.clientName],
    ['Party GSTIN', (r) => r.clientGstin],
    ['Place of Supply', (r) => text(r.placeOfSupply)],
    ['Sales Ledger', () => 'Placement Fees'],
    ['SAC', (r) => text(r.sacCode)],
    ['Taxable Value', (r) => rupeesText(r.subtotalPaise - r.exemptPaise)],
    ['CGST', (r) => rupeesText(r.cgstPaise)],
    ['SGST', (r) => rupeesText(r.sgstPaise)],
    ['IGST', (r) => rupeesText(r.igstPaise)],
    ['Invoice Amount', (r) => rupeesText(r.totalPaise)],
    ['Due Date', (r) => dmy(r.dueDate)],
    ['Voucher Status', (r) => (r.void ? 'Cancelled' : 'Active')],
    ['Cost Centre', (r) => text(r.costCentre)],
    ['Tax Treatment', (r) => SITE_TAX_TREATMENT_LABEL[r.taxTreatment]],
    ['Non-GST Value', (r) => rupeesText(r.exemptPaise)],
  ],
  ZOHO: [
    ['Invoice Date', (r) => iso(r.invoiceDate)],
    ['Invoice Number', (r) => r.number],
    ['Reference Number', (r) => invoiceRef(r.code)],
    ['Customer Name', (r) => r.clientName],
    ['GST Identification Number (GSTIN)', (r) => r.clientGstin],
    ['Place of Supply', (r) => text(r.placeOfSupply)],
    ['Item Name', () => 'Placement Fees'],
    ['HSN/SAC', (r) => text(r.sacCode)],
    ['Item Price', (r) => rupeesText(r.subtotalPaise - r.exemptPaise)],
    ['CGST', (r) => rupeesText(r.cgstPaise)],
    ['SGST', (r) => rupeesText(r.sgstPaise)],
    ['IGST', (r) => rupeesText(r.igstPaise)],
    ['Total', (r) => rupeesText(r.totalPaise)],
    ['Due Date', (r) => iso(r.dueDate)],
    ['Invoice Status', (r) => (r.void ? 'Void' : 'Sent')],
    ['Cost Centre', (r) => text(r.costCentre)],
    ['Tax Treatment', (r) => SITE_TAX_TREATMENT_LABEL[r.taxTreatment]],
    ['Non-GST Item Price', (r) => rupeesText(r.exemptPaise)],
  ],
};

const RECEIPTS: Layout<ReceiptRow> = {
  TALLY: [
    ['Voucher Date', (r) => dmy(r.receivedOn)],
    ['Voucher Type Name', () => 'Receipt'],
    ['Voucher Number', (r) => paymentRef(r.code)],
    ['Reference No', (r) => text(r.reference)],
    ['Party Ledger Name', (r) => r.clientName],
    ['Against Invoice', (r) => r.invoiceNumber],
    ['Bank/Cash Ledger', (r) => (r.method === 'CASH' ? 'Cash' : 'Bank')],
    ['Mode', (r) => PAYMENT_METHOD_LABEL[r.method]],
    ['Amount', (r) => rupeesText(r.amountPaise)],
    ['TDS Deducted', (r) => rupeesText(r.tdsPaise)],
  ],
  ZOHO: [
    ['Payment Date', (r) => iso(r.receivedOn)],
    ['Payment Number', (r) => paymentRef(r.code)],
    ['Reference Number', (r) => text(r.reference)],
    ['Customer Name', (r) => r.clientName],
    ['Invoice Number', (r) => r.invoiceNumber],
    ['Payment Mode', (r) => PAYMENT_METHOD_LABEL[r.method]],
    ['Amount', (r) => rupeesText(r.amountPaise)],
    ['TDS Amount', (r) => rupeesText(r.tdsPaise)],
  ],
};

const creditedOf = (r: DisputeRow) =>
  r.note?.kind === 'CREDIT' ? r.note.subtotalPaise : 0;
const debitedOf = (r: DisputeRow) =>
  r.note?.kind === 'DEBIT' ? r.note.subtotalPaise : 0;
const upheldOf = (r: DisputeRow) =>
  r.status === 'UPHELD' ? r.contestedPaise : 0;
const noteType = (r: DisputeRow) =>
  r.note ? INVOICE_NOTE_KIND_LABEL[r.note.kind] : '';
const noteNumber = (r: DisputeRow) => r.note?.number ?? '';
const noteAmount = (r: DisputeRow) =>
  r.note ? rupeesText(r.note.totalPaise) : '';

const DISPUTES: Layout<DisputeRow> = {
  TALLY: [
    ['Voucher Date', (r) => dmy(r.recordedOn)],
    ['Party Ledger Name', (r) => r.clientName],
    ['Against Invoice', (r) => r.invoiceNumber],
    ['Dispute Type', (r) => BILLING_DISPUTE_KIND_LABEL[r.kind]],
    ['Reason', (r) => BILLING_DISPUTE_REASON_LABEL[r.reason]],
    ['Status', (r) => BILLING_DISPUTE_STATUS_LABEL[r.status]],
    ['Contested Taxable Value', (r) => rupeesText(r.contestedPaise)],
    ['Credited Taxable Value', (r) => rupeesText(creditedOf(r))],
    ['Debited Taxable Value', (r) => rupeesText(debitedOf(r))],
    ['Upheld Taxable Value', (r) => rupeesText(upheldOf(r))],
    ['Note Voucher Type', noteType],
    ['Note Voucher Number', noteNumber],
    ['Note Amount', noteAmount],
  ],
  ZOHO: [
    ['Dispute Date', (r) => iso(r.recordedOn)],
    ['Customer Name', (r) => r.clientName],
    ['Invoice Number', (r) => r.invoiceNumber],
    ['Dispute Type', (r) => BILLING_DISPUTE_KIND_LABEL[r.kind]],
    ['Reason', (r) => BILLING_DISPUTE_REASON_LABEL[r.reason]],
    ['Status', (r) => BILLING_DISPUTE_STATUS_LABEL[r.status]],
    ['Contested Amount', (r) => rupeesText(r.contestedPaise)],
    ['Credited Amount', (r) => rupeesText(creditedOf(r))],
    ['Debited Amount', (r) => rupeesText(debitedOf(r))],
    ['Upheld Amount', (r) => rupeesText(upheldOf(r))],
    ['Note Type', noteType],
    ['Note Number', noteNumber],
    ['Note Total', noteAmount],
  ],
};

const NOTES: Layout<NoteRow> = {
  TALLY: [
    ['Voucher Date', (r) => dmy(r.noteDate)],
    [
      'Voucher Type Name',
      (r) => (r.kind === 'CREDIT' ? 'Credit Note' : 'Debit Note'),
    ],
    ['Voucher Number', (r) => r.number],
    ['Party Ledger Name', (r) => r.clientName],
    ['Against Invoice', (r) => r.invoiceNumber],
    ['Sales Ledger', () => 'Placement Fees'],
    ['Taxable Value', (r) => rupeesText(r.subtotalPaise - r.exemptPaise)],
    ['CGST', (r) => rupeesText(r.cgstPaise)],
    ['SGST', (r) => rupeesText(r.sgstPaise)],
    ['IGST', (r) => rupeesText(r.igstPaise)],
    ['Note Amount', (r) => rupeesText(r.totalPaise)],
    ['Non-GST Value', (r) => rupeesText(r.exemptPaise)],
  ],
  ZOHO: [
    ['Note Date', (r) => iso(r.noteDate)],
    ['Note Type', (r) => INVOICE_NOTE_KIND_LABEL[r.kind]],
    ['Note Number', (r) => r.number],
    ['Customer Name', (r) => r.clientName],
    ['Invoice Number', (r) => r.invoiceNumber],
    ['Item Name', () => 'Placement Fees'],
    ['Item Price', (r) => rupeesText(r.subtotalPaise - r.exemptPaise)],
    ['CGST', (r) => rupeesText(r.cgstPaise)],
    ['SGST', (r) => rupeesText(r.sgstPaise)],
    ['IGST', (r) => rupeesText(r.igstPaise)],
    ['Total', (r) => rupeesText(r.totalPaise)],
    ['Non-GST Item Price', (r) => rupeesText(r.exemptPaise)],
  ],
};

function build<R>(columns: readonly Column<R>[], rows: R[]): string {
  const lines = [
    columns.map(([header]) => csvField(header)),
    ...rows.map((row) => columns.map(([, cell]) => csvField(cell(row)))),
  ];
  return BOM + lines.map((line) => line.join(',')).join('\r\n') + '\r\n';
}

/** A void invoice is a cancelled voucher: its money is written as 0.00, so an importer that ignores the status column books nothing. */
const cancelled = (row: SalesRow): SalesRow =>
  row.void
    ? {
        ...row,
        subtotalPaise: 0,
        exemptPaise: 0,
        cgstPaise: 0,
        sgstPaise: 0,
        igstPaise: 0,
        totalPaise: 0,
      }
    : row;

/** The CSV for the books: the package's column names and dates, money in rupees by integer maths, CRLF, UTF-8 with a BOM. */
export function accountingCsv(
  kind: 'SALES',
  target: AccountingExportTarget,
  rows: SalesRow[],
): string;
export function accountingCsv(
  kind: 'RECEIPTS',
  target: AccountingExportTarget,
  rows: ReceiptRow[],
): string;
export function accountingCsv(
  kind: 'DISPUTES',
  target: AccountingExportTarget,
  rows: DisputeRow[],
): string;
export function accountingCsv(
  kind: 'NOTES',
  target: AccountingExportTarget,
  rows: NoteRow[],
): string;
export function accountingCsv(
  kind: AccountingExportKind,
  target: AccountingExportTarget,
  rows: SalesRow[] | ReceiptRow[] | DisputeRow[] | NoteRow[],
): string {
  if (kind === 'SALES')
    return build(SALES[target], (rows as SalesRow[]).map(cancelled));
  if (kind === 'RECEIPTS') return build(RECEIPTS[target], rows as ReceiptRow[]);
  if (kind === 'NOTES') return build(NOTES[target], rows as NoteRow[]);
  return build(DISPUTES[target], rows as DisputeRow[]);
}
