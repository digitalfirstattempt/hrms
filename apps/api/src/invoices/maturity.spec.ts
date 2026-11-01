import { daysToMaturity, maturesOn, maturityStatus } from './maturity.js';

describe('maturesOn', () => {
  it('adds the billing days to the joining date', () => {
    expect(maturesOn(new Date('2026-11-03T00:00:00.000Z'), 30)).toBe(
      '2026-12-03',
    );
  });

  it('is the joining date itself when there are no billing days', () => {
    expect(maturesOn(new Date('2026-11-03T00:00:00.000Z'), 0)).toBe(
      '2026-11-03',
    );
  });

  it('crosses a year end', () => {
    expect(maturesOn(new Date('2026-12-20T00:00:00.000Z'), 15)).toBe(
      '2027-01-04',
    );
  });
});

describe('maturityStatus', () => {
  it('is upcoming before the maturity day and due from it', () => {
    expect(maturityStatus('2026-12-03', '2026-12-02')).toBe('UPCOMING');
    expect(maturityStatus('2026-12-03', '2026-12-03')).toBe('DUE');
    expect(maturityStatus('2026-12-03', '2026-12-20')).toBe('DUE');
  });
});

describe('daysToMaturity', () => {
  it('counts days left, zero today and negative once past', () => {
    expect(daysToMaturity('2026-12-03', '2026-11-30')).toBe(3);
    expect(daysToMaturity('2026-12-03', '2026-12-03')).toBe(0);
    expect(daysToMaturity('2026-12-03', '2026-12-05')).toBe(-2);
  });
});
