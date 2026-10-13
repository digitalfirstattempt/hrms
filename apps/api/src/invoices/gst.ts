import {
  INVOICE_DUE_DAYS,
  type InvoiceStanding,
  type InvoiceStatus,
} from '@fa/shared';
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
 */
export function gstSplit(
  subtotalPaise: number,
  ratePercent: number,
  interState: boolean,
): GstSplit {
  const half = Math.floor((subtotalPaise * ratePercent + 100) / 200);
  return {
    cgstPaise: interState ? 0 : half,
    sgstPaise: interState ? 0 : half,
    igstPaise: interState ? 2 * half : 0,
    totalPaise: subtotalPaise + 2 * half,
  };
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

/** The default due date: `INVOICE_DUE_DAYS` after the invoice date. */
export function defaultDueDate(invoiceDate: string): string {
  return addDays(invoiceDate, INVOICE_DUE_DAYS);
}

/**
 * Where an invoice stands (D-038): void wins, then overdue (still owed and past its due date).
 * Paid and part paid come with payments (T-502).
 */
export function standingOf(
  invoice: { status: InvoiceStatus; dueDate: string },
  today: string,
): InvoiceStanding {
  if (invoice.status === 'VOID') return 'VOID';
  return invoice.dueDate < today ? 'OVERDUE' : 'OPEN';
}
