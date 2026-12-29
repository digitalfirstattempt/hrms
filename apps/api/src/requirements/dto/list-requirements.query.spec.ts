import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { ListRequirementsQuery } from './list-requirements.query.js';

const FIELD = '00000000-0000-4000-8000-000000000001';

async function check(raw: Record<string, unknown>) {
  const query = plainToInstance(ListRequirementsQuery, raw);
  const errors = await validate(query);
  return { query, bad: errors.map((e) => e.property) };
}

describe('ListRequirementsQuery custom field filter (T-2426)', () => {
  it('is optional', async () => {
    expect((await check({})).bad).toEqual([]);
  });

  it('takes a field id and trims the value', async () => {
    const { query, bad } = await check({
      customField: FIELD,
      customValue: '  Pune ',
    });
    expect(bad).toEqual([]);
    expect(query.customValue).toBe('Pune');
  });

  it('reads a blank value as none', async () => {
    const { query, bad } = await check({
      customField: FIELD,
      customValue: '  ',
    });
    expect(bad).toEqual([]);
    expect(query.customValue).toBeNull();
  });

  it('refuses a field that is not an id', async () => {
    expect((await check({ customField: 'size' })).bad).toEqual(['customField']);
  });

  it('takes 500 characters and refuses 501', async () => {
    expect((await check({ customValue: 'x'.repeat(500) })).bad).toEqual([]);
    expect((await check({ customValue: 'x'.repeat(501) })).bad).toEqual([
      'customValue',
    ]);
  });
});
