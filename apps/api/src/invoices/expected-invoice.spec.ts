import { describe, expect, it } from 'vitest';
import { expectedInvoice } from './expected-invoice.js';

const base = {
  flatFeePaise: 5_000_000,
  jdFeeIsOwn: false,
  feePercentBp: null,
  annualCtcPaise: null,
  joiningDate: '2026-11-01',
  maturesOn: '2026-12-01',
  creditDays: 30,
  replacementDays: null,
  today: '2026-12-05',
};

describe('expectedInvoice', () => {
  it('uses the client fee and credit days', () => {
    expect(expectedInvoice(base)).toMatchObject({
      amountPaise: 5_000_000,
      basis: 'CLIENT',
      invoiceOn: '2026-12-01',
      dueOn: '2026-12-31',
      daysToDue: 26,
      replacementEndsOn: null,
      replacementOpen: false,
    });
  });
  it('uses the JD percent of the offered CTC when both are known', () => {
    const r = expectedInvoice({
      ...base,
      feePercentBp: 833,
      annualCtcPaise: 60_000_000,
    });
    expect(r.amountPaise).toBe(4_998_000);
    expect(r.basis).toBe('JD_PERCENT');
  });
  it('falls back to the flat fee when the CTC is not known', () => {
    const r = expectedInvoice({
      ...base,
      feePercentBp: 1200,
      jdFeeIsOwn: true,
    });
    expect(r.amountPaise).toBe(5_000_000);
    expect(r.basis).toBe('JD_FLAT');
  });
  it('has no amount and no basis when no fee is agreed', () => {
    const r = expectedInvoice({ ...base, flatFeePaise: null });
    expect(r.amountPaise).toBeNull();
    expect(r.basis).toBeNull();
  });
  it('shows an overdue due day as negative days', () => {
    expect(expectedInvoice({ ...base, today: '2027-01-10' }).daysToDue).toBe(
      -10,
    );
  });
  it('works out the replacement period and whether it is still open', () => {
    const open = expectedInvoice({ ...base, replacementDays: 60 });
    expect(open.replacementEndsOn).toBe('2026-12-31');
    expect(open.replacementOpen).toBe(true);
    expect(
      expectedInvoice({ ...base, replacementDays: 30, today: '2026-12-02' })
        .replacementOpen,
    ).toBe(false);
  });
});
