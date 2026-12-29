import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { ListClientsQuery } from './list-clients.query.js';

const FIELD = '00000000-0000-4000-8000-000000000001';

/** The query as the global pipe would turn it into, and its problems. */
async function parse(
  query: Record<string, unknown>,
): Promise<{ dto: ListClientsQuery; problems: string[] }> {
  const dto = plainToInstance(ListClientsQuery, query);
  const errors = await validate(dto, {
    whitelist: true,
    forbidNonWhitelisted: true,
  });
  return {
    dto,
    problems: errors.flatMap((e) => Object.values(e.constraints ?? {})),
  };
}

describe('ListClientsQuery custom field filter (T-2421a)', () => {
  it('takes a field id and its value, trimmed', async () => {
    const { dto, problems } = await parse({
      customField: FIELD,
      customValue: ' Gold ',
    });
    expect(problems).toEqual([]);
    expect(dto.customField).toBe(FIELD);
    expect(dto.customValue).toBe('Gold');
  });

  it('reads a blank value as none, and both may be left out', async () => {
    const blank = await parse({ customField: FIELD, customValue: '  ' });
    expect(blank.problems).toEqual([]);
    expect(blank.dto.customValue).toBeNull();
    expect((await parse({})).problems).toEqual([]);
  });

  it('refuses an id that is not a UUID with one sentence', async () => {
    const { problems } = await parse({ customField: 'tier', customValue: 'x' });
    expect(problems).toEqual(['Choose a valid field.']);
  });

  it('takes 500 characters and refuses 501', async () => {
    const at = (n: number) =>
      parse({ customField: FIELD, customValue: 'x'.repeat(n) });
    expect((await at(500)).problems).toEqual([]);
    expect((await at(501)).problems).toHaveLength(1);
  });

  it('refuses a repeated value (a list) as not text', async () => {
    const { problems } = await parse({
      customField: FIELD,
      customValue: ['a', 'b'],
    });
    expect(problems.length).toBeGreaterThan(0);
  });
});
