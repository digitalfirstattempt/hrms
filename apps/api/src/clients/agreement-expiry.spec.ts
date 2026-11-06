import { describe, expect, it } from 'vitest';
import { agreementExpiry, renewalOpenWhere } from './agreement-expiry.js';

const TODAY = '2026-11-03';
const on = (day: string) => new Date(`${day}T00:00:00.000Z`);

describe('agreementExpiry', () => {
  it('has no state without an expiry date', () => {
    expect(
      agreementExpiry({ status: 'ACTIVE', expiresOn: null }, TODAY, 7),
    ).toEqual({
      state: 'NONE',
      daysLeft: null,
    });
  });

  it('has no state once terminated', () => {
    expect(
      agreementExpiry(
        { status: 'TERMINATED', expiresOn: on('2026-01-01') },
        TODAY,
        7,
      ),
    ).toEqual({ state: 'NONE', daysLeft: null });
  });

  it.each([
    ['2026-11-02', 'EXPIRED', -1],
    ['2026-11-03', 'EXPIRING', 0],
    ['2026-11-10', 'EXPIRING', 7],
    ['2026-11-11', 'OK', 8],
  ])('%s is %s', (day, state, daysLeft) => {
    expect(
      agreementExpiry({ status: 'ACTIVE', expiresOn: on(day) }, TODAY, 7),
    ).toEqual({
      state,
      daysLeft,
    });
  });

  it('warns a draft too', () => {
    expect(
      agreementExpiry(
        { status: 'DRAFT', expiresOn: on('2026-11-05') },
        TODAY,
        7,
      ).state,
    ).toBe('EXPIRING');
  });
});

describe('renewalOpenWhere (T-908)', () => {
  it('reaches the end of the alert window, excludes terminated and decided agreements', () => {
    const where = renewalOpenWhere('2026-11-06', 7);
    expect(where.expiresOn).toEqual({ lte: new Date('2026-11-13T00:00:00Z') });
    expect(where.status).toEqual({ not: 'TERMINATED' });
    expect(where.archivedAt).toBeNull();
    expect(where.OR).toEqual([
      { renewalStatus: null },
      { renewalStatus: 'RENEWED' },
    ]);
  });
});
