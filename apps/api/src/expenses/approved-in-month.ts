import { indiaDayStart, nextMonthStartOf } from '../common/date-only.js';
import type { Prisma } from '../generated/prisma/client.js';

/**
 * Expenses approved in one India month (`YYYY-MM`) that are still Approved (T-2507): by the day of the
 * approval in the status log, not the day the money was spent. The Accounts dashboard tiles and
 * `GET /expenses?approvedMonth=` both filter with it, so the tile equals the list behind it.
 */
export function approvedInMonthWhere(month: string): Prisma.ExpenseWhereInput {
  const first = `${month}-01`;
  return {
    status: 'APPROVED',
    statusChanges: {
      some: {
        toStatus: 'APPROVED',
        createdAt: {
          gte: indiaDayStart(first),
          lt: indiaDayStart(nextMonthStartOf(first)),
        },
      },
    },
  };
}
