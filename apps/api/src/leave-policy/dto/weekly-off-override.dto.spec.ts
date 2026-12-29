import { PAYROLL_CYCLE_REASON_MAX } from '@fa/shared';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import {
  CreateWeeklyOffOverrideDto,
  ListWeeklyOffOverridesQuery,
} from './weekly-off-override.dto.js';

async function wrong<T extends object>(
  cls: new () => T,
  body: Record<string, unknown>,
) {
  const errors = await validate(plainToInstance(cls, body), {
    whitelist: true,
    forbidNonWhitelisted: true,
  });
  return errors.map((e) => e.property);
}

const base = {
  scopeKind: 'DEPARTMENT',
  department: 'Sales',
  days: [5, 6],
  reason: 'Gulf desk',
};

describe('CreateWeeklyOffOverrideDto (T-2331a)', () => {
  it('accepts one to six days, and none for no weekly off', async () => {
    for (const days of [[], [0], [0, 1, 2, 3, 4, 5]]) {
      expect(
        await wrong(CreateWeeklyOffOverrideDto, { ...base, days }),
      ).toEqual([]);
    }
  });

  it.each([
    ['a whole week', [0, 1, 2, 3, 4, 5, 6]],
    ['a day twice', [5, 5]],
    ['a day past Saturday', [7]],
    ['a day before Sunday', [-1]],
    ['a part of a day', [1.5]],
    ['no list', 5],
    ['nothing', undefined],
  ])('refuses %s', async (_name, days) => {
    expect(await wrong(CreateWeeklyOffOverrideDto, { ...base, days })).toEqual([
      'days',
    ]);
  });

  it('needs a reason within its limit', async () => {
    const max = 'x'.repeat(PAYROLL_CYCLE_REASON_MAX);
    expect(
      await wrong(CreateWeeklyOffOverrideDto, { ...base, reason: max }),
    ).toEqual([]);
    for (const reason of [undefined, '   ', `${max}x`]) {
      expect(
        await wrong(CreateWeeklyOffOverrideDto, { ...base, reason }),
      ).toEqual(['reason']);
    }
  });

  it('refuses an unknown scope and an agency sent by the client', async () => {
    expect(
      await wrong(CreateWeeklyOffOverrideDto, {
        ...base,
        scopeKind: 'BRANCH',
        agencyId: 'x',
      }),
    ).toEqual(expect.arrayContaining(['scopeKind', 'agencyId']));
  });
});

describe('ListWeeklyOffOverridesQuery (T-2331a)', () => {
  it('reads archived from the query string and refuses anything else', async () => {
    const at = (archived: unknown) =>
      plainToInstance(ListWeeklyOffOverridesQuery, { archived }).archived;
    expect(at('true')).toBe(true);
    expect(at('false')).toBe(false);
    expect(at(undefined)).toBeUndefined();
    expect(
      await wrong(ListWeeklyOffOverridesQuery, { archived: 'yes' }),
    ).toEqual(['archived']);
  });
});
