import { NotFoundException } from '@nestjs/common';
import type { Prisma } from '../generated/prisma/client.js';

export const CLIENT_NOT_FOUND = 'This client was not found.';

/**
 * Locks the client's row so writes on one client's children run one at a time. Two make-primary
 * calls at once would otherwise both clear, then both write, and leave two primaries (READ
 * COMMITTED). The client is also re-checked here: archived in between is a 404. Prisma can't
 * express FOR UPDATE.
 */
export async function lockClient(
  tx: Prisma.TransactionClient,
  clientId: string,
) {
  const [locked] = await tx.$queryRaw<{ id: string }[]>`
    SELECT "id" FROM "clients"
    WHERE "id" = ${clientId} AND "archivedAt" IS NULL
    FOR UPDATE`;
  if (!locked) throw new NotFoundException(CLIENT_NOT_FOUND);
}
