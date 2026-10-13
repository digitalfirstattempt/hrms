import { dateFilter } from './joinings.service.js';

describe('dateFilter', () => {
  it('a month covers its first day to the first of the next', () => {
    const where = dateFilter({ month: '2026-12' });
    expect(where?.gte).toEqual(new Date('2026-12-01T00:00:00Z'));
    expect(where?.lt).toEqual(new Date('2027-01-01T00:00:00Z'));
  });

  it('from and to include both days', () => {
    const where = dateFilter({ from: '2026-11-03', to: '2026-11-05' });
    expect(where?.gte).toEqual(new Date('2026-11-03T00:00:00Z'));
    expect(where?.lt).toEqual(new Date('2026-11-06T00:00:00Z'));
  });

  it('a `to` on the last day of the year ends at the next year start', () => {
    expect(dateFilter({ to: '2026-12-31' })?.lt).toEqual(
      new Date('2027-01-01T00:00:00Z'),
    );
  });

  it('has no filter without a month, from or to', () => {
    expect(dateFilter({})).toBeUndefined();
  });
});
