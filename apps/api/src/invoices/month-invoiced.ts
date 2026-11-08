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

/**
 * The live staffing invoice that already bills a person's site this month, or null while their site is still to be invoiced
 * (T-1271). A person's amount is offered only to their own site's invoice (D-406), and a site holds one live invoice, so an
 * amount approved after that invoice could never be billed until a void. An invoice that lists the person counts too.
 */
export async function personSiteInvoice(
  tx: Pick<Prisma.TransactionClient, 'invoice' | '$queryRaw'>,
  clientId: string,
  monthFirst: Date,
  month: string,
  userId: string,
): Promise<{ number: string } | null> {
  const live = await tx.invoice.findMany({
    where: {
      clientId,
      kind: 'STAFFING',
      status: 'ISSUED',
      billingMonth: monthFirst,
    },
    select: { number: true, siteKey: true, staffingBasis: true },
    orderBy: { number: 'asc' },
    take: 500,
  });
  if (live.length === 0) return null;
  const sites = await tx.$queryRaw<{ site: string }[]>(Prisma.sql`
    ${payrollCtes(month)}
    SELECT DISTINCT COALESCE(NULLIF(btrim(m."site"), ''), 'No site') AS "site"
    FROM main m
    WHERE m."clientId" = ${clientId} AND m."userId" = ${userId}`);
  const keys = new Set(sites.map((s) => siteKeyOf(s.site)));
  return (
    live.find((r) => {
      if (keys.has(r.siteKey)) return true;
      const basis = r.staffingBasis;
      if (typeof basis !== 'object' || basis === null || Array.isArray(basis)) {
        return false;
      }
      const ids = basis.billedUserIds;
      return Array.isArray(ids) && ids.includes(userId);
    }) ?? null
  );
}
