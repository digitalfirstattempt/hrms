import { INVOICE_STANDINGS } from '@fa/shared';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { ListInvoicesQuery } from './list-invoices.query.js';

async function check(query: Record<string, unknown>) {
  const dto = plainToInstance(ListInvoicesQuery, query);
  const errors = await validate(dto);
  return { dto, errors };
}

const CLIENT = '0b2e7d1a-3c4f-4a5b-8c6d-7e8f9a0b1c2d';

describe('ListInvoicesQuery', () => {
  it('lists every invoice on the first page with no filters', async () => {
    const { dto, errors } = await check({});
    expect(errors).toEqual([]);
    expect(dto.page).toBe(1);
    expect(dto.clientId).toBeUndefined();
    expect(dto.standing).toBeUndefined();
    expect(dto.outstanding).toBeUndefined();
  });

  it('accepts a client id and rejects one that is not a UUID', async () => {
    expect((await check({ clientId: CLIENT })).errors).toEqual([]);
    const { errors } = await check({ clientId: 'acme' });
    expect(errors[0].constraints).toHaveProperty(
      'isUuid',
      'Choose a valid client.',
    );
  });

  it('accepts every invoice standing and rejects any other', async () => {
    for (const standing of INVOICE_STANDINGS) {
      expect((await check({ standing })).errors).toEqual([]);
    }
    const { errors } = await check({ standing: 'LATE' });
    expect(errors[0].constraints).toHaveProperty(
      'isIn',
      'Choose a valid standing.',
    );
  });

  it('reads outstanding from the strings true and false', async () => {
    expect((await check({ outstanding: 'true' })).dto.outstanding).toBe(true);
    expect((await check({ outstanding: 'false' })).dto.outstanding).toBe(false);
  });

  it('rejects an outstanding value that is neither true nor false', async () => {
    const { errors } = await check({ outstanding: 1 });
    expect(errors[0].constraints).toHaveProperty(
      'isBoolean',
      'outstanding must be true or false.',
    );
  });

  it('accepts a date range of YYYY-MM-DD days', async () => {
    const { errors } = await check({ from: '2026-10-01', to: '2026-10-31' });
    expect(errors).toEqual([]);
  });

  it('rejects a from or to that is not a YYYY-MM-DD day', async () => {
    const from = await check({ from: '1 Oct 2026' });
    expect(from.errors[0].constraints).toHaveProperty(
      'matches',
      'Enter the from date as YYYY-MM-DD.',
    );

    const to = await check({ to: '2026-10-1' });
    expect(to.errors[0].constraints).toHaveProperty(
      'matches',
      'Enter the to date as YYYY-MM-DD.',
    );
  });

  it('rejects a from or to that matches the shape but is not a real day', async () => {
    const from = await check({ from: '2026-02-31' });
    expect(from.errors[0].constraints).toHaveProperty(
      'isIso8601',
      'Enter a real from date.',
    );

    const to = await check({ to: '2026-00-10' });
    expect(to.errors[0].constraints).toHaveProperty(
      'isIso8601',
      'Enter a real to date.',
    );
  });
});
