import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { ListCandidatesQuery } from './list-candidates.query.js';

/** The query as the global pipe would turn it into, and its problems. */
async function parse(
  query: Record<string, unknown>,
): Promise<{ dto: ListCandidatesQuery; problems: string[] }> {
  const dto = plainToInstance(ListCandidatesQuery, query);
  const errors = await validate(dto, {
    whitelist: true,
    forbidNonWhitelisted: true,
  });
  return {
    dto,
    problems: errors.flatMap((e) => Object.values(e.constraints ?? {})),
  };
}

describe('ListCandidatesQuery.notInterested (T-2358)', () => {
  it('reads "true" from the URL as on', async () => {
    const { dto, problems } = await parse({ notInterested: 'true' });
    expect(problems).toEqual([]);
    expect(dto.notInterested).toBe(true);
  });

  it('reads any other value as off', async () => {
    for (const value of ['false', '1', 'yes', '']) {
      const { dto, problems } = await parse({ notInterested: value });
      expect(problems).toEqual([]);
      expect(dto.notInterested).toBe(false);
    }
  });

  it('is off when left out', async () => {
    const { dto, problems } = await parse({});
    expect(problems).toEqual([]);
    expect(dto.notInterested).toBeUndefined();
  });
});
