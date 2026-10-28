import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { ListLeavePolicyChangesQuery } from './leave-policy-change.query.js';

async function check(query: Record<string, unknown>) {
  const dto = plainToInstance(ListLeavePolicyChangesQuery, query);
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

describe('ListLeavePolicyChangesQuery (T-762)', () => {
  it('defaults to page 1 with no subject filter', async () => {
    const { dto, errors } = await check({});
    expect(errors).toEqual([]);
    expect(dto.page).toBe(1);
    expect(dto.subject).toBeUndefined();
  });

  it.each(['LEAVE_TYPE', 'HOLIDAY', 'WEEKLY_OFF'])(
    'accepts subject %s',
    async (subject) => {
      const { dto, errors } = await check({ subject });
      expect(errors).toEqual([]);
      expect(dto.subject).toBe(subject);
    },
  );

  it.each(['holiday', 'NOPE', '', 'LEAVE_TYPE,HOLIDAY'])(
    'refuses subject %j with one sentence',
    async (subject) => {
      const { messages } = await check({ subject });
      expect(messages).toEqual([
        'Choose leave types, holidays or weekly offs.',
      ]);
    },
  );

  it('keeps the shared page rules: page 0 and a huge page size are refused', async () => {
    expect((await check({ page: '0' })).messages).toEqual([
      'Page must be 1 or more.',
    ]);
    expect((await check({ pageSize: '100000' })).errors).not.toEqual([]);
  });

  it('refuses a query field it does not know', async () => {
    expect((await check({ changedBy: 'x' })).errors).not.toEqual([]);
  });
});
