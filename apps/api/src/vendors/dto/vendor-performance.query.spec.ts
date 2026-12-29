import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import { VENDOR_PERFORMANCE_SORTS } from './vendor-performance.query.js';
import { VendorPerformanceQuery } from './vendor-performance.query.js';

function check(plain: Record<string, unknown>) {
  const query = plainToInstance(VendorPerformanceQuery, plain);
  const errors = validateSync(query, {
    whitelist: true,
    forbidNonWhitelisted: true,
  });
  const byField: Record<string, string[]> = {};
  for (const e of errors) {
    byField[e.property] = Object.values(e.constraints ?? {});
  }
  return { query, byField };
}

describe('VendorPerformanceQuery', () => {
  it('defaults the sort to name with no window', () => {
    const { query, byField } = check({});
    expect(byField).toEqual({});
    expect(query.sort).toBe('name');
    expect(query.from).toBeUndefined();
    expect(query.to).toBeUndefined();
  });

  it('accepts the list sorts and the three performance numbers', () => {
    for (const sort of VENDOR_PERFORMANCE_SORTS) {
      expect(check({ sort }).byField).toEqual({});
    }
    for (const sort of ['-successPercent', 'supplied', '-placed', 'name']) {
      expect(check({ sort }).query.sort).toBe(sort);
    }
    expect(check({ sort: 'unknownField' }).byField).toEqual({
      sort: ['Choose a valid sort order.'],
    });
  });

  it('inherits the vendor list filters', () => {
    const { query, byField } = check({
      status: 'ACTIVE',
      reviewDue: 'true',
      sort: 'supplied',
    });
    expect(byField).toEqual({});
    expect(query.reviewDue).toBe(true);
    expect(check({ status: 'DELETED' }).byField).toEqual({
      status: ['Choose a valid status.'],
    });
  });

  it('rejects a from date of the wrong shape', () => {
    expect(check({ from: '2026/11/01' }).byField.from).toContain(
      'Enter the from date as YYYY-MM-DD.',
    );
  });

  it('rejects an impossible from date', () => {
    expect(check({ from: '2026-02-30' }).byField).toEqual({
      from: ['Enter a real from date.'],
    });
    expect(check({ from: '2026-13-01' }).byField).toEqual({
      from: ['Enter a real from date.'],
    });
  });

  it('rejects a to date of the wrong shape or an impossible day', () => {
    expect(check({ to: '11-30-2026' }).byField.to).toContain(
      'Enter the to date as YYYY-MM-DD.',
    );
    expect(check({ to: '2026-02-29' }).byField).toEqual({
      to: ['Enter a real to date.'],
    });
  });

  it('accepts from equal to to, and rejects from after to', () => {
    expect(check({ from: '2026-11-30', to: '2026-11-30' }).byField).toEqual({});
    expect(check({ from: '2026-12-01', to: '2026-11-30' }).byField).toEqual({
      from: ['The from date must be on or before the to date.'],
    });
  });

  it('checks no order when only one end is given', () => {
    expect(check({ from: '2026-11-30' }).byField).toEqual({});
    expect(check({ to: '2026-11-30' }).byField).toEqual({});
  });

  it('reports only the to error when from is fine and to is malformed', () => {
    const { byField } = check({ from: '2026-11-30', to: '2026-02-30' });
    expect(Object.keys(byField)).toEqual(['to']);
  });

  it('accepts a leap day only in a leap year', () => {
    expect(check({ from: '2028-02-29', to: '2028-02-29' }).byField).toEqual({});
    expect(check({ from: '2026-02-29' }).byField).toEqual({
      from: ['Enter a real from date.'],
    });
  });

  it('accepts a window across the year boundary', () => {
    expect(check({ from: '2026-12-31', to: '2027-01-01' }).byField).toEqual({});
    expect(
      check({ from: '2027-01-01', to: '2026-12-31' }).byField,
    ).toHaveProperty('from');
  });

  it('keeps the shared page rules and rejects unknown fields', () => {
    expect(check({ page: '0' }).byField).toHaveProperty('page');
    expect(check({ foo: 'x' }).byField).toHaveProperty('foo');
    // The vendor list's custom field filter is not on this page (T-2427).
    expect(check({ customField: 'x', customValue: 'y' }).byField).toEqual({
      customField: expect.any(Array),
      customValue: expect.any(Array),
    });
  });
});
