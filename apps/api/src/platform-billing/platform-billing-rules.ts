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
