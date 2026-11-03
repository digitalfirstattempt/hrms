import { ROLES } from '@fa/shared';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { ListEmployeesQuery } from './list-employees.query.js';

async function check(query: Record<string, unknown>) {
  const dto = plainToInstance(ListEmployeesQuery, query);
  const errors = await validate(dto);
  return { dto, errors };
}

describe('ListEmployeesQuery', () => {
  it('lists active people on the first page by default', async () => {
    const { dto, errors } = await check({});
    expect(errors).toEqual([]);
    expect(dto.page).toBe(1);
    expect(dto.role).toBeUndefined();
    expect(dto.archived).toBeUndefined();
  });

  it('accepts every role', async () => {
    for (const role of ROLES) {
      expect((await check({ role })).errors).toEqual([]);
    }
  });

  it('rejects a role that is not one of the roles', async () => {
    const { errors } = await check({ role: 'JANITOR' });
    expect(errors[0].constraints).toHaveProperty(
      'isIn',
      'Choose a valid role.',
    );
  });

  it('reads archived from the strings true and false', async () => {
    expect((await check({ archived: 'true' })).dto.archived).toBe(true);
    expect((await check({ archived: 'false' })).dto.archived).toBe(false);
  });

  it('rejects an archived value that is neither true nor false', async () => {
    const { errors } = await check({ archived: 'maybe' });
    expect(errors[0].constraints).toHaveProperty(
      'isBoolean',
      'archived must be true or false.',
    );
  });

  it('trims the search text and reads the page size', async () => {
    const { dto, errors } = await check({ q: ' Deepa ', pageSize: '10' });
    expect(errors).toEqual([]);
    expect(dto.q).toBe('Deepa');
    expect(dto.pageSize).toBe(10);
  });
});
