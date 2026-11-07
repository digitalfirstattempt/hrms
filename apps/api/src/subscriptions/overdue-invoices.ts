import { Prisma } from '../generated/prisma/client.js';
import {
  addDays,
  fromDbDate,
  indiaDay,
  indiaDayStart,
} from '../common/date-only.js';

/** Anything with a Prisma `$queryRaw` (the client or a transaction). */
type Queryable = Pick<Prisma.TransactionClient, '$queryRaw'>;

/**
 * For each agency in `agencyIds`, when its oldest unpaid platform invoice became overdue (T-1594, T-825): the start of
 * the India day after the invoice's due date. An issued invoice is unpaid while its live (not reversed) payments fall
 * short of its total. Agencies with nothing overdue are absent from the map.
 */
export async function overdueSinceByAgency(
  db: Queryable,
  agencyIds: string[],
  now: Date,
): Promise<Map<string, Date>> {
  const found = new Map<string, Date>();
  if (agencyIds.length === 0) return found;
  const today = indiaDay(now);
  const rows = await db.$queryRaw<{ agencyId: string; dueDate: Date }[]>`
    SELECT i."agencyId" AS "agencyId", MIN(i."dueDate") AS "dueDate"
    FROM "platform_invoices" i
    WHERE i."agencyId" IN (${Prisma.join(agencyIds)})
      AND i."status" = 'ISSUED'
      AND i."dueDate" < ${today}::date
      AND i."totalPaise" > (
        SELECT COALESCE(SUM(x."amountPaise"), 0)
        FROM "platform_payments" x
        WHERE x."invoiceId" = i."id" AND x."reversedAt" IS NULL
      )
    GROUP BY i."agencyId"`;
  for (const r of rows) {
    found.set(r.agencyId, indiaDayStart(addDays(fromDbDate(r.dueDate), 1)));
  }
  return found;
}
