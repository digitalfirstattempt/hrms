import { BadRequestException } from '@nestjs/common';
import type { InvoiceStanding, InvoiceStatus } from '@fa/shared';
import { addDays } from '../common/date-only.js';

/** GST on an invoice, in integer paise (D-038). */
export type GstSplit = {
  cgstPaise: number;
  sgstPaise: number;
  igstPaise: number;
  totalPaise: number;
};

/**
 * The tax on `subtotalPaise` at `ratePercent`, as CGST + SGST within a state or IGST between states.
 *
 * Each half of the rate is applied to the whole subtotal and rounded half up to a paisa:
 * `floor((subtotal * rate + 100) / 200)`. CGST and SGST are always equal. IGST is the two halves
 * together, so the tax is the same either way, and it is always an even number of paise. That can
 * differ from rounding the full 18% once by at most 1 paisa, which is the price of keeping CGST and
 * SGST equal (D-038). Integer maths only: no float ever touches money.
 *
 * `exemptPaise` is the part of the subtotal outside GST value, a pure-agent reimbursement (T-1200, D-1135): tax is worked out
 * on the rest, and the total still adds the whole subtotal to the tax.
 */
export function gstSplit(
  subtotalPaise: number,
  ratePercent: number,
  interState: boolean,
  exemptPaise = 0,
): GstSplit {
  if (exemptPaise > subtotalPaise) {
    throw new BadRequestException(
      'The pure-agent reimbursement is more than the invoice subtotal.',
    );
  }
  const taxablePaise = subtotalPaise - exemptPaise;
  const half = Math.floor((taxablePaise * ratePercent + 100) / 200);
  return {
    cgstPaise: interState ? 0 : half,
    sgstPaise: interState ? 0 : half,
    igstPaise: interState ? 2 * half : 0,
    totalPaise: subtotalPaise + 2 * half,
  };
}

/**
 * The Owner's GST rate setting as a number: finite and 0 to 100. A blank, non-numeric or out-of-range
 * value would otherwise reach the tax maths as NaN and fail in the database as a 500.
 */
export function gstRateFromSetting(raw: string | number): number {
  const rate = typeof raw === 'string' && raw.trim() === '' ? NaN : Number(raw);
  if (!Number.isFinite(rate) || rate < 0 || rate > 100) {
    throw new BadRequestException(
      'The GST rate in Settings must be a number from 0 to 100. Fix it before raising an invoice.',
    );
  }
  return rate;
}

/** The two-digit state code a GSTIN starts with. */
export function gstinStateCode(gstin: string): string {
  return gstin.slice(0, 2);
}

/** Whether supplying from `companyGstin` to `clientGstin` crosses a state border (IGST applies). */
export function isInterState(
  companyGstin: string,
  clientGstin: string,
): boolean {
  return gstinStateCode(companyGstin) !== gstinStateCode(clientGstin);
}

/** The default due date: `dueDays` (the Owner's setting `invoices.defaultDueDays`) after the invoice date. */
export function defaultDueDate(invoiceDate: string, dueDays: number): string {
  return addDays(invoiceDate, dueDays);
}

/**
 * What the client still owes: the total less what payments and TDS settled (D-039); nothing for a
 * void invoice. Computed here and returned by the API, never worked out in the web app.
 */
export function outstandingOf(invoice: {
  status: InvoiceStatus;
  totalPaise: number;
  settledPaise: number;
}): number {
  return invoice.status === 'VOID'
    ? 0
    : invoice.totalPaise - invoice.settledPaise;
}

/**
 * Where an invoice stands (D-038, D-039), in this order: void; paid (settled in full); overdue
 * (something is still owed and the due date is before today); part paid (something settled);
 * otherwise open. `settledPaise` is the payments received plus the TDS the client withheld.
 */
export function standingOf(
  invoice: {
    status: InvoiceStatus;
    dueDate: string;
    totalPaise: number;
    settledPaise: number;
  },
  today: string,
): InvoiceStanding {
  if (invoice.status === 'VOID') return 'VOID';
  if (invoice.settledPaise >= invoice.totalPaise) return 'PAID';
  if (invoice.dueDate < today) return 'OVERDUE';
  return invoice.settledPaise > 0 ? 'PART_PAID' : 'OPEN';
}
