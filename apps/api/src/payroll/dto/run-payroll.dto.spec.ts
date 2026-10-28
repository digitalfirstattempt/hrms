import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { RunPayrollDto } from './run-payroll.dto.js';

async function check(body: Record<string, unknown>) {
  const dto = plainToInstance(RunPayrollDto, body);
  const errors = await validate(dto);
  return { dto, errors };
}

describe('RunPayrollDto (T-506)', () => {
  it('accepts a month', async () => {
    const { dto, errors } = await check({ month: '2026-10' });
    expect(errors).toEqual([]);
    expect(dto.month).toBe('2026-10');
    expect(dto.week).toBeUndefined();
  });

  it('accepts a week as a date and trims it', async () => {
    const { dto, errors } = await check({ week: ' 2026-10-05 ' });
    expect(errors).toEqual([]);
    expect(dto.week).toBe('2026-10-05');
  });

  it('accepts neither and both: the controller decides that, the DTO only checks shape', async () => {
    expect((await check({})).errors).toEqual([]);
    expect(
      (await check({ month: '2026-10', week: '2026-10-05' })).errors,
    ).toEqual([]);
  });

  it.each(['2026-13', '2026-1', 'October', '2026-10-05', '', '2026-00'])(
    'rejects the month %j',
    async (month) => {
      const { errors } = await check({ month });
      expect(errors.map((e) => e.property)).toEqual(['month']);
      expect(Object.values(errors[0].constraints ?? {})).toContain(
        'Choose the month as YYYY-MM.',
      );
    },
  );

  it.each([
    '2026-10',
    '2026-10-05T00:00:00Z',
    '20261005',
    'next week',
    '2026-02-30',
    '2026-13-01',
  ])('rejects the week %j', async (week) => {
    const { errors } = await check({ week });
    expect(errors.map((e) => e.property)).toEqual(['week']);
  });

  it.each(['month', 'week'])(
    'rejects %s: null (it must never reach the service)',
    async (field) => {
      const { errors } = await check({ [field]: null });
      expect(errors.map((e) => e.property)).toEqual([field]);
    },
  );

  it('rejects a null beside a valid other field, so the controller never sees null', async () => {
    expect(
      (await check({ month: '2026-10', week: null })).errors.map(
        (e) => e.property,
      ),
    ).toEqual(['week']);
    expect(
      (await check({ month: null, week: '2026-10-05' })).errors.map(
        (e) => e.property,
      ),
    ).toEqual(['month']);
  });

  it.each(['0000-01-03', '0000-12-28'])(
    'rejects the week %j: the database has no year 0000',
    async (week) => {
      const { errors } = await check({ week });
      expect(errors.map((e) => e.property)).toEqual(['week']);
      expect(errors[0].constraints).toHaveProperty('matches');
    },
  );

  it.each(['1999-01-04', '9999-12-27'])(
    'still accepts the real date %j',
    async (week) => {
      expect((await check({ week })).errors).toEqual([]);
    },
  );

  it('rejects a week that is not a string', async () => {
    const { errors } = await check({ week: 20261005 });
    expect(errors.map((e) => e.property)).toEqual(['week']);
  });
});
