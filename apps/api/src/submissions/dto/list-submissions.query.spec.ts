import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { ListSubmissionsQuery } from './list-submissions.query.js';

async function check(query: Record<string, unknown>) {
  const dto = plainToInstance(ListSubmissionsQuery, query);
  const errors = await validate(dto, {
    whitelist: true,
    forbidNonWhitelisted: true,
  });
  return {
    dto,
    errors,
    messages: errors.flatMap((e) => Object.values(e.constraints ?? {})),
  };
}

describe('ListSubmissionsQuery origin (T-2339, T-2359)', () => {
  it('leaves the origin out by default', async () => {
    const { dto, errors } = await check({});
    expect(errors).toEqual([]);
    expect(dto.origin).toBeUndefined();
    expect(dto.page).toBe(1);
  });

  it.each(['VENDOR', 'STAFF'])('accepts origin %s', async (origin) => {
    const { dto, errors } = await check({ origin, page: '2', pageSize: '5' });
    expect(errors).toEqual([]);
    expect(dto.origin).toBe(origin);
    expect(dto.page).toBe(2);
    expect(dto.pageSize).toBe(5);
  });

  it.each(['vendor', 'PARTNER', '', 'VENDOR,STAFF'])(
    'refuses origin %j with one sentence',
    async (origin) => {
      const { messages } = await check({ origin });
      expect(messages).toEqual(['Choose a valid source.']);
    },
  );

  it('refuses a stage or status outside the lists', async () => {
    const { messages } = await check({ stage: 'NOPE', status: 'NOPE' });
    expect(messages).toEqual([
      'Choose a valid stage.',
      'Choose a valid status.',
    ]);
  });
});
