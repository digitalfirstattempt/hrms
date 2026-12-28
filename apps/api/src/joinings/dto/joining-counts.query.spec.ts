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

  it('accepts a client id, alone or with a month (T-2562)', async () => {
    const clientId = '3f2b8c1e-5d4a-4c6b-9e7f-1a2b3c4d5e6f';
    const { dto, errors } = await parse({ clientId, month: '2027-01' });
    expect(errors).toEqual([]);
    expect(dto).toMatchObject({ clientId, month: '2027-01' });
    expect((await parse({ clientId })).errors).toEqual([]);
  });

  it.each(['', 'cl1', '3f2b8c1e'])(
    'refuses the client %j with one sentence (T-2562)',
    async (clientId) => {
      const { errors } = await parse({ clientId });
      expect(errors).toHaveLength(1);
      expect(Object.values(errors[0]?.constraints ?? {})).toEqual([
        'Choose a valid client.',
      ]);
    },
  );

  it('refuses an unknown field', async () => {
    const { errors } = await parse({ status: 'SCHEDULED' });
    expect(errors).toHaveLength(1);
  });
});
