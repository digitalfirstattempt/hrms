import { describe, expect, it } from 'vitest';
import { invoiceNoteNumber } from './note-number.js';

describe('invoiceNoteNumber', () => {
  it('uses the kind prefix, the short year and four digits', () => {
    expect(invoiceNoteNumber('CREDIT', '2026-27', 1)).toBe('CN/26-27/0001');
    expect(invoiceNoteNumber('DEBIT', '2026-27', 42)).toBe('DN/26-27/0042');
  });

  it('keeps counting past 9999 and stays within 16 characters until then', () => {
    expect(invoiceNoteNumber('CREDIT', '2026-27', 12345)).toBe(
      'CN/26-27/12345',
    );
    expect(
      invoiceNoteNumber('CREDIT', '2026-27', 99999).length,
    ).toBeLessThanOrEqual(16);
  });
});
