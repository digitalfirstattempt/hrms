import {
  PAYMENT_DAYS_VERSIONS_MAX,
  paymentDaysOn,
  paymentDaysVersions,
} from './vendor-payment-days.js';

const version = (day: string, payoutDays: number | null) => ({
  effectiveFrom: new Date(`${day}T00:00:00Z`),
  payoutDays,
});

describe('vendor payment days (T-2561, D-22561)', () => {
  it('takes the newest version in force on the day, from its first day on', () => {
    const versions = [version('2026-12-05', 15), version('2026-11-01', 30)];
    expect(paymentDaysOn(versions, 60, '2026-12-04')).toBe(30);
    expect(paymentDaysOn(versions, 60, '2026-12-05')).toBe(15);
  });

  it('ignores a future version and falls back to the standard days', () => {
    expect(paymentDaysOn([version('2027-01-01', 15)], 60, '2026-12-31')).toBe(
      60,
    );
    expect(paymentDaysOn([], 60, '2026-12-31')).toBe(60);
  });

  it('is null when none are agreed, and keeps 0', () => {
    expect(paymentDaysOn([], null, '2026-12-31')).toBeNull();
    expect(paymentDaysOn([], undefined, '2026-12-31')).toBeNull();
    expect(paymentDaysOn([], 0, '2026-12-31')).toBe(0);
    expect(paymentDaysOn([version('2026-12-01', 0)], 60, '2026-12-31')).toBe(0);
  });

  it('uses the standard days when the version in force names none', () => {
    expect(paymentDaysOn([version('2026-12-01', null)], 60, '2026-12-31')).toBe(
      60,
    );
  });

  it('reads only this vendor’s versions not voided, bounded, with no rate', async () => {
    const findMany = vi.fn().mockResolvedValue([]);
    await paymentDaysVersions(
      { vendorCommercialAgreement: { findMany } } as never,
      'vendor-1',
    );
    expect(findMany).toHaveBeenCalledWith({
      where: { vendorId: 'vendor-1', voidedAt: null },
      select: { effectiveFrom: true, payoutDays: true },
      take: PAYMENT_DAYS_VERSIONS_MAX,
    });
  });
});
