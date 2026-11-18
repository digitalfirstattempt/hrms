import { describe, expect, it } from 'vitest';
import {
  clientSourcing,
  expectedAmount,
  expectedInvoice,
  sourcingAmount,
} from './expected-invoice.js';

const base = {
  jdFeePaise: null as number | null,
  clientFeePaise: 5_000_000 as number | null,
  jdApproved: true,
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
      jdFeePaise: 5_000_000,
    });
    expect(r.amountPaise).toBe(5_000_000);
    expect(r.basis).toBe('JD_FLAT');
  });
  it('has no amount and no basis when no fee is agreed', () => {
    const r = expectedInvoice({
      ...base,
      jdFeePaise: null,
      clientFeePaise: null,
    });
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

  it('ignores the JD commercial until the JD is approved', () => {
    const r = expectedInvoice({
      ...base,
      jdApproved: false,
      jdFeePaise: 9_000_000,
      feePercentBp: 1000,
      annualCtcPaise: 60_000_000,
      replacementDays: 60,
    });
    expect(r.amountPaise).toBe(5_000_000);
    expect(r.basis).toBe('CLIENT');
    expect(r.replacementEndsOn).toBeNull();
  });
  it('uses the approved JD flat fee over the client fee', () => {
    const r = expectedInvoice({ ...base, jdFeePaise: 9_000_000 });
    expect(r.amountPaise).toBe(9_000_000);
    expect(r.basis).toBe('JD_FLAT');
  });

  it('ignores the JD commercial until the JD is approved', () => {
    const r = expectedInvoice({
      ...base,
      jdApproved: false,
      jdFeePaise: 9_000_000,
      feePercentBp: 1000,
      annualCtcPaise: 60_000_000,
      replacementDays: 60,
    });
    expect(r.amountPaise).toBe(5_000_000);
    expect(r.basis).toBe('CLIENT');
    expect(r.replacementEndsOn).toBeNull();
  });
  it('uses the approved JD flat fee over the client fee', () => {
    const r = expectedInvoice({ ...base, jdFeePaise: 9_000_000 });
    expect(r.amountPaise).toBe(9_000_000);
    expect(r.basis).toBe('JD_FLAT');
  });
});

describe('expectedAmount (the amount the raise bills, T-1796)', () => {
  const fee = {
    jdFeePaise: 4_200_000 as number | null,
    clientFeePaise: 3_600_000 as number | null,
    jdApproved: true,
    feePercentBp: 1000 as number | null,
    annualCtcPaise: 50_000_000 as number | null,
  };

  it('is the JD percent of CTC when both are known', () => {
    expect(expectedAmount(fee)).toEqual({
      amountPaise: 5_000_000,
      basis: 'JD_PERCENT',
    });
  });

  it('rounds the percent to a whole paisa', () => {
    expect(
      expectedAmount({ ...fee, feePercentBp: 833, annualCtcPaise: 1_000_001 }),
    ).toEqual({ amountPaise: 83_300, basis: 'JD_PERCENT' });
  });

  it('falls back to the JD flat fee when the CTC is not known or the percent is zero', () => {
    expect(expectedAmount({ ...fee, annualCtcPaise: null })).toEqual({
      amountPaise: 4_200_000,
      basis: 'JD_FLAT',
    });
    expect(expectedAmount({ ...fee, feePercentBp: 0 }).basis).toBe('JD_FLAT');
  });

  it('ignores an unapproved JD and uses the client fee', () => {
    expect(expectedAmount({ ...fee, jdApproved: false })).toEqual({
      amountPaise: 3_600_000,
      basis: 'CLIENT',
    });
  });

  it('has no amount when nothing is agreed', () => {
    expect(
      expectedAmount({
        ...fee,
        jdFeePaise: null,
        clientFeePaise: null,
        feePercentBp: null,
      }),
    ).toEqual({ amountPaise: null, basis: null });
  });
});

describe('the sourcing fee (T-2053, D-2132)', () => {
  const staffing = {
    serviceType: 'PAYROLL_STAFFING',
    sourcingFeePaise: null as number | null,
    sourcingFeeBasisPoints: null as number | null,
  };

  it('applies only to a Payroll Staffing client', () => {
    expect(
      clientSourcing({ ...staffing, serviceType: 'RECRUITMENT' }),
    ).toBeNull();
    expect(clientSourcing({ ...staffing, serviceType: 'BOTH' })).toBeNull();
    expect(clientSourcing({ ...staffing, sourcingFeePaise: 100 })).toEqual({
      paise: 100,
      basisPoints: null,
    });
  });

  it('takes the place of the client fee: flat, or a share of the annual CTC', () => {
    const flat = expectedAmount({
      ...base,
      sourcing: { paise: 1_500_000, basisPoints: null },
    });
    expect(flat).toEqual({ amountPaise: 1_500_000, basis: 'SOURCING' });
    const percent = expectedAmount({
      ...base,
      annualCtcPaise: 36_000_000,
      sourcing: { paise: null, basisPoints: 500 },
    });
    expect(percent).toEqual({ amountPaise: 1_800_000, basis: 'SOURCING' });
  });

  it('has no amount while a percent fee has no CTC, and yields to the JD commercial', () => {
    expect(
      expectedAmount({
        ...base,
        sourcing: { paise: null, basisPoints: 500 },
      }),
    ).toEqual({ amountPaise: null, basis: 'SOURCING' });
    expect(
      expectedAmount({
        ...base,
        jdFeePaise: 2_000_000,
        sourcing: { paise: 1_500_000, basisPoints: null },
      }).basis,
    ).toBe('JD_FLAT');
    // A client with no sourcing fee set keeps its own fee.
    expect(
      expectedAmount({
        ...base,
        sourcing: { paise: null, basisPoints: null },
      }).basis,
    ).toBe('CLIENT');
  });

  it('works out the share to the nearest paisa', () => {
    expect(sourcingAmount({ paise: null, basisPoints: 833 }, 1_234_567)).toBe(
      102_839,
    );
  });
});
