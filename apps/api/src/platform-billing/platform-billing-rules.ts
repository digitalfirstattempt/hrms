import {
  PLATFORM_GST_RATE_PERCENT,
  PLATFORM_INVOICE_PREFIX,
  gstStateName,
} from '@fa/shared';
import { gstSplit, type GstSplit } from '../invoices/gst.js';

/**
 * The statutory number, `SUB/26-27/0001` (T-825, D-740): the platform prefix, the short financial year, the sequence
 * zero-padded to four digits. At most 16 characters (GST Rule 46) until the sequence passes 99,999.
 */
export function platformInvoiceNumber(
  financialYear: string,
  seq: number,
): string {
  return `${PLATFORM_INVOICE_PREFIX}/${financialYear.slice(2)}/${String(seq).padStart(4, '0')}`;
}

/** The tax on a subscription price (the amount before tax) at the platform rate: CGST + SGST within a state, IGST across. */
export function platformTax(
  subtotalPaise: number,
  interState: boolean,
): GstSplit {
  return gstSplit(subtotalPaise, PLATFORM_GST_RATE_PERCENT, interState);
}

/** The state of a GSTIN as "Karnataka (29)", or null when its first two digits are not a state code. */
export function placeOfSupplyName(gstin: string): string | null {
  const code = gstin.slice(0, 2);
  const name = gstStateName(code);
  return name ? `${name} (${code})` : null;
}

/**
 * Where the supply happens and which tax applies. A GSTIN-registered agency is supplied in its own state, so a different
 * state from the platform's is IGST. An agency with no GSTIN (D-740) is treated as in the platform's state: CGST + SGST.
 */
export function supplyOf(
  sellerGstin: string,
  buyerGstin: string | null,
): { placeOfSupply: string; interState: boolean } | null {
  const seller = placeOfSupplyName(sellerGstin);
  if (!seller) return null;
  if (!buyerGstin) return { placeOfSupply: seller, interState: false };
  const buyer = placeOfSupplyName(buyerGstin);
  if (!buyer) return null;
  return {
    placeOfSupply: buyer,
    interState: sellerGstin.slice(0, 2) !== buyerGstin.slice(0, 2),
  };
}

const DAY_MS = 86_400_000;

/** The statutory number of a credit note, `SCN/26-27/0001`. */
export function platformCreditNoteNumber(
  financialYear: string,
  seq: number,
): string {
  return `SCN/${financialYear.slice(2)}/${String(seq).padStart(4, '0')}`;
}

/**
 * The part of a billed period still unused when the plan changes (T-1580, D-862). The period is counted in whole days
 * (rounded), the unused days are whole days left (a part day stays with the old plan). The credit is the price before
 * tax times unused over total days, rounded down in paise; nothing for a period already over or one with no days.
 */
export function prorate(
  subtotalPaise: number,
  periodStart: Date,
  periodEnd: Date,
  now: Date,
): { totalDays: number; unusedDays: number; creditPaise: number } {
  const totalDays = Math.round(
    (periodEnd.getTime() - periodStart.getTime()) / DAY_MS,
  );
  if (totalDays <= 0) return { totalDays: 0, unusedDays: 0, creditPaise: 0 };
  const left = Math.floor((periodEnd.getTime() - now.getTime()) / DAY_MS);
  const unusedDays = Math.min(totalDays, Math.max(0, left));
  const creditPaise = Math.floor((subtotalPaise * unusedDays) / totalDays);
  return { totalDays, unusedDays, creditPaise };
}
