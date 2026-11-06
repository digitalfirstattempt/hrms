import type { Prisma } from '../generated/prisma/client.js';

export const PUBLICATION_CHANGED_REASON =
  'The job was published or withdrawn, so its overrides ended.';

/**
 * Ends every override of a job and logs each one (T-883, D-361). Called inside the transaction of
 * `RequirementsService.setVendorPublication`: an override belongs to one publication, so a
 * withdrawn or re-published job starts clean, with a fresh head-start window.
 */
export async function clearOverridesOnPublication(
  tx: Prisma.TransactionClient,
  requirementId: string,
  changedById: string,
): Promise<void> {
  const rows = await tx.vendorVisibilityOverride.findMany({
    where: { requirementId },
    select: { id: true, vendorId: true, mode: true },
  });
  if (rows.length === 0) return;
  await tx.vendorVisibilityOverride.deleteMany({
    where: { id: { in: rows.map((row) => row.id) } },
  });
  await tx.vendorVisibilityChange.createMany({
    data: rows.map((row) => ({
      requirementId,
      vendorId: row.vendorId,
      fromMode: row.mode,
      toMode: null,
      reason: PUBLICATION_CHANGED_REASON,
      changedById,
    })),
  });
}
