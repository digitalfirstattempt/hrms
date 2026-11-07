import { describe, expect, it } from 'vitest';
import {
  platformInvoiceNumber,
  platformTax,
  supplyOf,
} from './platform-billing-rules.js';

describe('platformInvoiceNumber', () => {
  it('writes prefix, short year and four-digit sequence', () => {
    expect(platformInvoiceNumber('2026-27', 1)).toBe('SUB/26-27/0001');
    expect(platformInvoiceNumber('2026-27', 12345)).toBe('SUB/26-27/12345');
  });
  it('stays within 16 characters for five-digit sequences', () => {
    expect(platformInvoiceNumber('2026-27', 99999).length).toBeLessThanOrEqual(
      16,
    );
  });
});

describe('platformTax', () => {
  it('splits 18% into equal CGST and SGST within a state', () => {
    expect(platformTax(100000, false)).toEqual({
      cgstPaise: 9000,
      sgstPaise: 9000,
      igstPaise: 0,
      totalPaise: 118000,
    });
  });
  it('is all IGST between states, same total', () => {
    expect(platformTax(100000, true)).toEqual({
      cgstPaise: 0,
      sgstPaise: 0,
      igstPaise: 18000,
      totalPaise: 118000,
    });
  });
  it('keeps the tax in whole paise for an odd price', () => {
    const split = platformTax(99999, false);
    expect(split.cgstPaise).toBe(split.sgstPaise);
    expect(split.totalPaise).toBe(99999 + 2 * split.cgstPaise);
  });
});

describe('supplyOf', () => {
  const seller = '27AAPFU0939F1ZV';
  it('treats an agency with no GSTIN as in the seller state', () => {
    expect(supplyOf(seller, null)).toEqual({
      placeOfSupply: 'Maharashtra (27)',
      interState: false,
    });
  });
  it('is inter-state when the agency GSTIN starts with another state code', () => {
    expect(supplyOf(seller, '29AAAAA0000A1Z5')).toEqual({
      placeOfSupply: 'Karnataka (29)',
      interState: true,
    });
  });
  it('is intra-state in the same state', () => {
    expect(supplyOf(seller, '27AAAAA0000A1Z5')?.interState).toBe(false);
  });
  it('refuses a GSTIN that does not start with a state code', () => {
    expect(supplyOf(seller, '00AAAAA0000A1Z5')).toBeNull();
    expect(supplyOf('00AAPFU0939F1ZV', null)).toBeNull();
  });
});
