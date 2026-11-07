import { describe, expect, it } from 'vitest';
import {
  platformCreditNoteNumber,
  platformInvoiceNumber,
  prorate,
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

describe('prorate', () => {
  const start = new Date('2026-11-01T00:00:00Z');
  const end = new Date('2026-12-01T00:00:00Z');
  it('credits whole unused days, rounded down in paise', () => {
    const r = prorate(300_00, start, end, new Date('2026-11-11T00:00:00Z'));
    expect(r).toEqual({ totalDays: 30, unusedDays: 20, creditPaise: 200_00 });
    expect(
      prorate(100_01, start, end, new Date('2026-11-11T00:00:00Z')).creditPaise,
    ).toBe(6667);
  });
  it('keeps a part day with the old plan', () => {
    expect(
      prorate(300_00, start, end, new Date('2026-11-11T06:00:00Z')).unusedDays,
    ).toBe(19);
  });
  it('gives nothing at or after the end, and all of it before the start', () => {
    expect(prorate(300_00, start, end, end).creditPaise).toBe(0);
    expect(
      prorate(300_00, start, end, new Date('2027-01-01T00:00:00Z')).creditPaise,
    ).toBe(0);
    expect(
      prorate(300_00, start, end, new Date('2026-10-01T00:00:00Z')).creditPaise,
    ).toBe(300_00);
  });
  it('gives nothing for a period with no days', () => {
    expect(prorate(300_00, start, start, start).creditPaise).toBe(0);
  });
});

describe('platformCreditNoteNumber', () => {
  it('writes SCN, short year and four digits', () => {
    expect(platformCreditNoteNumber('2026-27', 7)).toBe('SCN/26-27/0007');
  });
});
