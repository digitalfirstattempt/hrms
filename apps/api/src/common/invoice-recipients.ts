import { inAgency, type AgencyCaller } from './agency.js';
import type { Prisma } from '../generated/prisma/client.js';

/**
 * Who hears about a decision on an invoice: the agency's Owners and the client's Manager, never the caller
 * (collections escalations, write-off asks, dispute resolutions). Run it in the caller's transaction.
 */
export async function ownerAndClientManagerIds(
  tx: Pick<Prisma.TransactionClient, 'user'>,
  caller: AgencyCaller & { id: string },
  managerId: string,
): Promise<string[]> {
  const people = await tx.user.findMany({
    where: {
      ...inAgency(caller),
      archivedAt: null,
      OR: [{ role: 'BOSS' }, { id: managerId }],
    },
    select: { id: true },
  });
  return people.map((p) => p.id).filter((id) => id !== caller.id);
}

/**
 * Row lock on an invoice, for writers that read nothing from it. Payments, voids, write-offs, disputes and
 * collections all lock this same row, so their writes on one invoice serialize.
 */
export async function lockInvoiceRow(
  tx: Pick<Prisma.TransactionClient, '$queryRaw'>,
  invoiceId: string,
): Promise<void> {
  await tx.$queryRaw`SELECT "id" FROM "invoices" WHERE "id" = ${invoiceId} FOR UPDATE`;
}
