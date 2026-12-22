import type { Prisma } from '../generated/prisma/client.js';

/** The search of expenses, on the title or the notes: the Expenses page and the Expenses report both use it (T-2508). */
export function expenseSearch(q: string): Prisma.ExpenseWhereInput {
  const contains = { contains: q, mode: 'insensitive' as const };
  return { OR: [{ title: contains }, { notes: contains }] };
}
