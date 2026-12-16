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

/**
 * True for a unique violation (P2002) whose constraint, index or column list mentions `fragment`
 * (e.g. `invoice_lines_`). The driver adapter reports the target under varying meta shapes, so the whole meta is searched.
 */
export function isUniqueViolationOn(error: unknown, fragment: string): boolean {
  return (
    isUniqueViolation(error) &&
    JSON.stringify((error as Prisma.PrismaClientKnownRequestError).meta ?? {})
      .toLowerCase()
      .includes(fragment.toLowerCase())
  );
}
