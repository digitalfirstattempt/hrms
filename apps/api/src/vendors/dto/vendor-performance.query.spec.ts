import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import {
  VENDOR_PERFORMANCE_SORTS,
  VendorPerformanceQuery,
} from './vendor-performance.query.js';

async function check(query: Record<string, unknown>) {
  const dto = plainToInstance(VendorPerformanceQuery, query);
  const errors = await validate(dto);
  return { dto, errors };
}

describe('VendorPerformanceQuery', () => {
  it('defaults the sort to name and leaves the supply window out', async () => {
    const { dto, errors } = await check({});
    expect(errors).toEqual([]);
    expect(dto.sort).toBe('name');
    expect(dto.from).toBeUndefined();
    expect(dto.to).toBeUndefined();
  });

  it('accepts every performance sort, the vendor sorts and the page numbers', async () => {
    expect(VENDOR_PERFORMANCE_SORTS).toEqual(
      expect.arrayContaining([
        'name',
        '-createdAt',
        'supplied',
        '-supplied',
        'placed',
        '-placed',
        'successPercent',
        '-successPercent',
      ]),
    );
    for (const sort of ['-supplied', 'placed', '-successPercent']) {
      const { dto, errors } = await check({ sort, page: '2' });
      expect(errors).toEqual([]);
      expect(dto.sort).toBe(sort);
      expect(dto.page).toBe(2);
    }
  });

  it('rejects a sort outside the performance list', async () => {
    const { errors } = await check({ sort: 'salary' });
    expect(errors[0].constraints).toHaveProperty(
      'isIn',
      'Choose a valid sort order.',
    );
  });

  it('accepts a supply window where from is on or before to, and from equal to', async () => {
    const window = await check({ from: '2026-10-01', to: '2026-10-31' });
    expect(window.errors).toEqual([]);
    expect(window.dto.from).toBe('2026-10-01');
    expect(window.dto.to).toBe('2026-10-31');

    expect(
      (await check({ from: '2026-10-05', to: '2026-10-05' })).errors,
    ).toEqual([]);
  });

  it('accepts a from date alone or a to date alone', async () => {
    expect((await check({ from: '2026-10-01' })).errors).toEqual([]);
    expect((await check({ to: '2026-10-01' })).errors).toEqual([]);
  });

  it('rejects a from date after the to date', async () => {
    const { errors } = await check({ from: '2026-11-02', to: '2026-11-01' });
    expect(errors.map((e) => e.property)).toEqual(['from']);
    expect(errors[0].constraints).toHaveProperty(
      'fromNotAfterTo',
      'The from date must be on or before the to date.',
    );
  });

  it('does not compare the dates when one of them is not a valid day', async () => {
    const badTo = await check({ from: '2026-11-02', to: '11/01/2026' });
    expect(badTo.errors.map((e) => e.property)).toEqual(['to']);
    expect(badTo.errors[0].constraints).not.toHaveProperty('fromNotAfterTo');
    expect(badTo.errors[0].constraints).toHaveProperty('matches');

    const badFrom = await check({ from: '2026-11-02T10:00', to: '2026-11-01' });
    expect(badFrom.errors.map((e) => e.property)).toEqual(['from']);
    expect(badFrom.errors[0].constraints).not.toHaveProperty('fromNotAfterTo');
  });

  it('does not compare when from is not text', async () => {
    const { errors } = await check({ from: 20261101, to: '2026-11-01' });
    expect(errors.map((e) => e.property)).toEqual(['from']);
    expect(errors[0].constraints).not.toHaveProperty('fromNotAfterTo');
  });

  it('rejects a from or to that is not a YYYY-MM-DD day', async () => {
    const from = await check({ from: '01-10-2026' });
    expect(from.errors[0].constraints).toHaveProperty(
      'matches',
      'Enter the from date as YYYY-MM-DD.',
    );

    const to = await check({ to: 'tomorrow' });
    expect(to.errors[0].constraints).toHaveProperty(
      'matches',
      'Enter the to date as YYYY-MM-DD.',
    );
  });

  it('rejects a date that matches the shape but is not a real day', async () => {
    const from = await check({ from: '2026-13-01' });
    expect(from.errors[0].constraints).toHaveProperty(
      'isIso8601',
      'Enter a real from date.',
    );

    const to = await check({ to: '2026-13-01' });
    expect(to.errors[0].constraints).toHaveProperty(
      'isIso8601',
      'Enter a real to date.',
    );
  });

  it('still checks the inherited vendor-list filters', async () => {
    const { errors } = await check({ status: 'NOPE', ownerId: 'not-a-uuid' });
    expect(errors.map((e) => e.property).sort()).toEqual(['ownerId', 'status']);
  });
});
