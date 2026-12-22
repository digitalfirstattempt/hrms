import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { MAX_PAGE_SIZE } from '@fa/shared';
import { WorkloadQuery } from './workload.query.js';

const A = '00000000-0000-4000-8000-000000000001';
const B = '00000000-0000-4000-8000-000000000002';
const check = async (plain: object) => {
  const query = plainToInstance(WorkloadQuery, plain);
  return { query, errors: await validate(query) };
};

describe('WorkloadQuery (T-2508)', () => {
  it('needs no recruiters', async () => {
    const { query, errors } = await check({});
    expect(errors).toEqual([]);
    expect(query.userIds).toBeUndefined();
  });

  it('reads one key or a repeated key as a list', async () => {
    expect((await check({ userIds: A })).query.userIds).toEqual([A]);
    const { query, errors } = await check({ userIds: [A, B] });
    expect(errors).toEqual([]);
    expect(query.userIds).toEqual([A, B]);
  });

  it('refuses a value that is not an id, and more ids than a page holds', async () => {
    expect((await check({ userIds: ['x'] })).errors).toHaveLength(1);
    const many = Array.from({ length: MAX_PAGE_SIZE + 1 }, () => A);
    expect((await check({ userIds: many })).errors).toHaveLength(1);
    expect((await check({ userIds: many.slice(1) })).errors).toEqual([]);
  });
});
