import { DEFAULT_PAGE_SIZE, LEAVE_STATUSES } from '@fa/shared';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { ListLeavesQuery } from './list-leaves.query.js';

async function check(query: Record<string, unknown>) {
  const dto = plainToInstance(ListLeavesQuery, query);
  const errors = await validate(dto);
  return { dto, errors };
}

const USER = '6f1c2a4e-0b7d-4c1e-9a55-2d3f4b5c6d7e';

describe('ListLeavesQuery', () => {
  it('defaults to page 1 of the default size with no filters', async () => {
    const { dto, errors } = await check({});
    expect(errors).toEqual([]);
    expect(dto.page).toBe(1);
    expect(dto.pageSize).toBe(DEFAULT_PAGE_SIZE);
    expect(dto.status).toBeUndefined();
    expect(dto.userId).toBeUndefined();
    expect(dto.toDecide).toBeUndefined();
  });

  it('accepts every leave status and trims the search text', async () => {
    for (const status of LEAVE_STATUSES) {
      expect((await check({ status })).errors).toEqual([]);
    }
    const { dto, errors } = await check({ q: '  Deepa  ' });
    expect(errors).toEqual([]);
    expect(dto.q).toBe('Deepa');
  });

  it('rejects a status that is not a leave status', async () => {
    const { errors } = await check({ status: 'LOST' });
    expect(errors[0].constraints).toHaveProperty(
      'isIn',
      'Choose a valid status.',
    );
  });

  it('accepts a person id and rejects one that is not a UUID', async () => {
    expect((await check({ userId: USER })).errors).toEqual([]);

    const { errors } = await check({ userId: 'deepa' });
    expect(errors[0].constraints).toHaveProperty(
      'isUuid',
      'Choose a valid person.',
    );
  });

  it('reads toDecide from the strings true and false', async () => {
    expect((await check({ toDecide: 'true' })).dto.toDecide).toBe(true);
    expect((await check({ toDecide: 'false' })).dto.toDecide).toBe(false);
    expect((await check({ toDecide: true })).dto.toDecide).toBe(true);
  });

  it('rejects a toDecide that is neither true nor false', async () => {
    const { errors } = await check({ toDecide: 'yes' });
    expect(errors[0].constraints).toHaveProperty(
      'isBoolean',
      'toDecide must be true or false.',
    );
  });

  it('reads the page numbers as numbers', async () => {
    const { dto, errors } = await check({ page: '3', pageSize: '50' });
    expect(errors).toEqual([]);
    expect(dto.page).toBe(3);
    expect(dto.pageSize).toBe(50);
  });
});
