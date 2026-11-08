import { siteKeyOf } from '@fa/shared';
import { payrollCtes } from '../cost-sheet/cost-sheet-sql.js';
import { Prisma } from '../generated/prisma/client.js';

/**
 * The live staffing invoice that closes a month for a client, or null while the month is still open (T-1271, D-387).
 * One invoice for every site closes it; with one invoice per site (D-405) it is closed once every site with people
 * deployed that month (billable yet or not, as `StaffingInvoicesService` counts them) has its own live invoice. An
 * amount approved while the month is open is billed on a later site's invoice.
 */
export async function closingInvoice(
  tx: Pick<Prisma.TransactionClient, 'invoice' | '$queryRaw'>,
  clientId: string,
  monthFirst: Date,
  month: string,
): Promise<{ number: string } | null> {
  const live = await tx.invoice.findMany({
    where: {
      clientId,
      kind: 'STAFFING',
      status: 'ISSUED',
      billingMonth: monthFirst,
    },
    select: { number: true, siteKey: true },
    orderBy: { number: 'asc' },
    take: 500,
  });
  const first = live[0];
  if (!first) return null;
  const whole = live.find((r) => r.siteKey === '');
  if (whole) return whole;
  const sites = await tx.$queryRaw<{ site: string }[]>(Prisma.sql`
    ${payrollCtes(month)}
    SELECT DISTINCT COALESCE(NULLIF(btrim(m."site"), ''), 'No site') AS "site"
    FROM main m
    WHERE m."clientId" = ${clientId}`);
  const billed = new Set(live.map((r) => r.siteKey));
  const open = sites.some((s) => !billed.has(siteKeyOf(s.site)));
  return open ? null : first;
}
