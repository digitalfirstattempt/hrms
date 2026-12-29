import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import { VendorTrendsQuery } from './vendor-trends.dto.js';

const check = (plain: Record<string, unknown>) => {
  const query = plainToInstance(VendorTrendsQuery, plain);
  const errors = validateSync(query, {
    whitelist: true,
    forbidNonWhitelisted: true,
  });
  return { query, errors: errors.map((e) => e.constraints) };
};

describe('VendorTrendsQuery (T-2375d)', () => {
  it('covers 6 months when none is asked', () => {
    const { query, errors } = check({});
    expect(errors).toEqual([]);
    expect(query.months).toBe(6);
  });

  it.each([
    ['3', 3],
    ['6', 6],
    ['12', 12],
  ])('takes %s', (text, months) => {
    const { query, errors } = check({ months: text });
    expect(errors).toEqual([]);
    expect(query.months).toBe(months);
  });

  it.each(['0', '-3', '4', '13', '120', '6.5', 'all', ''])(
    'refuses "%s", so the read stays bounded',
    (months) => {
      expect(check({ months }).errors).toEqual([
        { isIn: 'Choose 3, 6 or 12 months.' },
      ]);
    },
  );

  it('refuses a vendor id: the scope comes from the session', () => {
    expect(check({ vendorId: 'v' }).errors).toHaveLength(1);
  });
});
