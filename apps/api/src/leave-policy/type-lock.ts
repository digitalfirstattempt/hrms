import type { Prisma } from '../generated/prisma/client.js';

/**
 * The advisory lock that orders an edit of the leave types against the leave requests that read
 * them (T-762). The Owner's edit takes it `exclusive`; a request or an approval takes it `shared`
 * before it reads the type's rules, so requests never wait for each other, only for an edit that is
 * committing, and a request never checks a balance against rules an edit has just replaced.
 */
export function lockLeaveTypes(
  tx: Prisma.TransactionClient,
  mode: 'exclusive' | 'shared',
): Promise<unknown> {
  return mode === 'exclusive'
    ? tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('leave_types'))`
    : tx.$executeRaw`SELECT pg_advisory_xact_lock_shared(hashtext('leave_types'))`;
}
