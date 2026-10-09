import { Prisma } from '../generated/prisma/client.js';

/**
 * True for a unique-constraint violation (P2002). Services catch it on the write to answer a
 * check-then-write race with the same sentence as their pre-check; anything else is rethrown.
 */
export function isUniqueViolation(error: unknown): boolean {
  return (
    error instanceof Prisma.PrismaClientKnownRequestError &&
    error.code === 'P2002'
  );
}
