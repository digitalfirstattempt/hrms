import type { Prisma } from '../generated/prisma/client.js';

/** The delegates `vendorSharedJobs` reads; pass the caller's client or transaction client. */
export type VendorSharedJobsDb = Pick<
  Prisma.TransactionClient,
  'vendorRequirement' | 'vendorVisibilityOverride'
>;

/**
 * The `vendorId:requirementId` pairs, of one page, whose job the vendor sees in its portal: assigned to it by name
 * (D-051), or published to vendors and not held back from it by the portal's override rule (`visibleTo`, D-361): this
 * vendor's own override first (show now / hold), then the job-wide one. Two bounded reads, at most one row per pair and
 * one job-wide override per job (the override's unique keys).
 */
export async function vendorSharedJobs(
  db: VendorSharedJobsDb,
  pairs: readonly {
    candidate: { vendorId: string | null };
    requirement: { id: string; publishedToVendors: boolean };
  }[],
): Promise<Set<string>> {
  const ask = pairs.flatMap(({ candidate, requirement }) =>
    candidate.vendorId
      ? [
          {
            vendorId: candidate.vendorId,
            requirementId: requirement.id,
            published: requirement.publishedToVendors,
          },
        ]
      : [],
  );
  if (ask.length === 0) return new Set();
  const published = ask.filter((pair) => pair.published);
  const publishedJobs = [...new Set(published.map((p) => p.requirementId))];
  const [assigned, overrides] = await Promise.all([
    db.vendorRequirement.findMany({
      where: {
        OR: ask.map(({ vendorId, requirementId }) => ({
          vendorId,
          requirementId,
        })),
      },
      select: { vendorId: true, requirementId: true },
      take: ask.length,
    }),
    published.length === 0
      ? Promise.resolve([])
      : db.vendorVisibilityOverride.findMany({
          where: {
            OR: [
              ...published.map(({ vendorId, requirementId }) => ({
                vendorId,
                requirementId,
              })),
              { vendorId: null, requirementId: { in: publishedJobs } },
            ],
          },
          select: { vendorId: true, requirementId: true, mode: true },
          take: published.length + publishedJobs.length,
        }),
  ]);
  const mode = new Map(
    overrides.map((o) => [`${o.vendorId ?? ''}:${o.requirementId}`, o.mode]),
  );
  const shown = new Set(
    assigned.map((r) => `${r.vendorId}:${r.requirementId}`),
  );
  for (const { vendorId, requirementId } of published) {
    const decided =
      mode.get(`${vendorId}:${requirementId}`) ?? mode.get(`:${requirementId}`);
    if (decided !== 'HOLD') shown.add(`${vendorId}:${requirementId}`);
  }
  return shown;
}
