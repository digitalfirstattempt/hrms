import type { Prisma } from '../generated/prisma/client.js';
import { lockLeaveTypes } from './type-lock.js';

const fake = () => {
  const executeRaw = vi.fn().mockResolvedValue(1);
  return {
    executeRaw,
    tx: { $executeRaw: executeRaw } as unknown as Prisma.TransactionClient,
  };
};

describe('lockLeaveTypes', () => {
  it('takes the exclusive lock for an edit of the types', async () => {
    const { tx, executeRaw } = fake();
    await lockLeaveTypes(tx, 'exclusive');
    const sql = (executeRaw.mock.calls[0][0] as string[]).join('?');
    expect(sql).toContain('pg_advisory_xact_lock(hashtext(');
    expect(sql).toContain('leave_types');
    expect(sql).not.toContain('shared');
  });

  it('takes the shared lock, on the same key, for a request that reads a type', async () => {
    const { tx, executeRaw } = fake();
    await lockLeaveTypes(tx, 'shared');
    const sql = (executeRaw.mock.calls[0][0] as string[]).join('?');
    expect(sql).toContain('pg_advisory_xact_lock_shared(hashtext(');
    expect(sql).toContain('leave_types');
  });
});
