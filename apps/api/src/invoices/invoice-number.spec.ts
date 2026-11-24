import {
  financialYearAt,
  financialYearOf,
  invoiceNumber,
  invoiceNumberForFile,
  MAX_INVOICE_NUMBER_LENGTH,
} from './invoice-number.js';

describe('financialYearOf', () => {
  it('starts a new year on 1 April and ends it on 31 March', () => {
    expect(financialYearOf('2026-03-31')).toBe('2025-26');
    expect(financialYearOf('2026-04-01')).toBe('2026-27');
    expect(financialYearOf('2027-03-31')).toBe('2026-27');
    expect(financialYearOf('2027-04-01')).toBe('2027-28');
  });

  it('puts January to March in the year that began the April before', () => {
    expect(financialYearOf('2026-01-01')).toBe('2025-26');
    expect(financialYearOf('2026-12-31')).toBe('2026-27');
  });

  it('keeps two digits across the century and a leap day in its year', () => {
    expect(financialYearOf('2099-04-01')).toBe('2099-00');
    expect(financialYearOf('2000-02-29')).toBe('1999-00');
    expect(financialYearOf('2008-02-29')).toBe('2007-08');
  });
});

describe('financialYearAt', () => {
  it('reads the India day, not the UTC day', () => {
    // 18:29 UTC on 31 March is 23:59 in India: still the old year.
    expect(financialYearAt(new Date('2027-03-31T18:29:59Z'))).toBe('2026-27');
    // 18:30 UTC is midnight in India: 1 April, the new year.
    expect(financialYearAt(new Date('2027-03-31T18:30:00Z'))).toBe('2027-28');
    // 1 April in UTC is already 1 April in India.
    expect(financialYearAt(new Date('2027-04-01T00:00:00Z'))).toBe('2027-28');
  });

  it('is the old year for a UTC 1 April that is still 31 March nowhere in India', () => {
    expect(financialYearAt(new Date('2026-03-31T10:00:00Z'))).toBe('2025-26');
  });
});

describe('invoiceNumber', () => {
  it('writes FA, the short year and a four digit sequence', () => {
    expect(invoiceNumber('2026-27', 1, 'FA')).toBe('FA/26-27/0001');
    expect(invoiceNumber('2026-27', 42, 'FA')).toBe('FA/26-27/0042');
    expect(invoiceNumber('2026-27', 9999, 'FA')).toBe('FA/26-27/9999');
  });

  it('keeps growing past 9999 and stays within the 16 characters GST allows', () => {
    expect(invoiceNumber('2026-27', 10000, 'FA')).toBe('FA/26-27/10000');
    expect(invoiceNumber('2026-27', 1, 'FA').length).toBe(13);
    expect(invoiceNumber('2026-27', 9_999_999, 'FA').length).toBe(
      MAX_INVOICE_NUMBER_LENGTH,
    );
  });

  it('starts with the prefix the Owner set (D-202) and still fits 16 characters at 4 characters and 5 digits', () => {
    expect(invoiceNumber('2026-27', 1, 'FAH')).toBe('FAH/26-27/0001');
    expect(invoiceNumber('2026-27', 99_999, 'AB12')).toBe('AB12/26-27/99999');
    expect(invoiceNumber('2026-27', 99_999, 'AB12').length).toBe(
      MAX_INVOICE_NUMBER_LENGTH,
    );
  });

  it('uses the year the number belongs to', () => {
    expect(invoiceNumber('2025-26', 7, 'FA')).toBe('FA/25-26/0007');
    expect(invoiceNumber('2099-00', 3, 'FA')).toBe('FA/99-00/0003');
  });
});

describe('invoiceNumberForFile', () => {
  it('turns every slash into a dash', () => {
    expect(invoiceNumberForFile('FA/26-27/0001')).toBe('FA-26-27-0001');
  });
});

describe('staffing series (T-2336)', () => {
  it('a staffing prefix gives a number apart from the placement one with the same serial', () => {
    const placement = invoiceNumber('2026-27', 1, 'FA');
    const staffing = invoiceNumber('2026-27', 1, 'SI');
    expect(staffing).toBe('SI/26-27/0001');
    expect(staffing).not.toBe(placement);
    expect(staffing.length).toBeLessThanOrEqual(MAX_INVOICE_NUMBER_LENGTH);
  });
});
