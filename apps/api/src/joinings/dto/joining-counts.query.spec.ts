import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { JoiningCountsQuery } from './joining-counts.query.js';

async function parse(query: Record<string, string>) {
  const dto = plainToInstance(JoiningCountsQuery, query);
  const errors = await validate(dto, {
    whitelist: true,
    forbidNonWhitelisted: true,
  });
  return { dto, errors };
}

describe('JoiningCountsQuery (T-2463)', () => {
  it('accepts a YYYY-MM month', async () => {
    const { dto, errors } = await parse({ month: '2027-01' });
    expect(errors).toEqual([]);
    expect(dto.month).toBe('2027-01');
  });

  it('leaves the month out when not sent', async () => {
    const { dto, errors } = await parse({});
    expect(errors).toEqual([]);
    expect(dto.month).toBeUndefined();
  });

  it.each(['2026-13', '2026-1', '2026-11-01', 'nov', ''])(
    'refuses the month %j with one sentence',
    async (month) => {
      const { errors } = await parse({ month });
      expect(errors).toHaveLength(1);
      expect(Object.values(errors[0]?.constraints ?? {})).toEqual([
        'Enter the month as YYYY-MM.',
      ]);
    },
  );

  it('refuses an unknown field', async () => {
    const { errors } = await parse({ status: 'SCHEDULED' });
    expect(errors).toHaveLength(1);
  });
});
