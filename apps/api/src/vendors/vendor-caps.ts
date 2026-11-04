import { ConflictException } from '@nestjs/common';
import { VENDOR_CAP_CLOSED_STAGES } from '@fa/shared';
import type { Prisma } from '../generated/prisma/client.js';
import type { VendorCapsResponse } from './dto/vendor-caps.response.js';

/**
 * The vendor's submission caps and what counts against them (T-880, F-147, D-246 to D-248).
 * A submission is open until it is Joined or Dropped; a job is active for a vendor while it holds an
 * open submission of that vendor on a job that is Open or On hold (a hold is not a release) and not archived. Candidates a vendor
 * submitted are the ones with `candidate.vendorId` (D-041), so staff and portal submissions count alike.
 */

/** The open submissions of one vendor, optionally on one job. */
function openOf(
  vendorId: string,
  requirementId?: string,
): Prisma.SubmissionWhereInput {
  return {
    archivedAt: null,
    stage: { notIn: [...VENDOR_CAP_CLOSED_STAGES] },
    candidate: { vendorId },
    requirement: { status: { in: ['OPEN', 'ON_HOLD'] }, archivedAt: null },
    ...(requirementId ? { requirementId } : {}),
  };
}

/** The vendor's caps and what it holds against them now. */
export async function vendorCaps(
  db: Prisma.TransactionClient,
  vendorId: string,
): Promise<VendorCapsResponse> {
  const caps = await db.vendor.findUniqueOrThrow({
    where: { id: vendorId },
    select: { maxActiveJobs: true, maxOpenPerJob: true },
  });
  const groups = await db.submission.groupBy({
    by: ['requirementId'],
    where: openOf(vendorId),
    _count: { _all: true },
    orderBy: { _count: { requirementId: 'desc' } },
  });
  const top = groups.slice(0, 100);
  const requirements = await db.requirement.findMany({
    where: { id: { in: top.map((g) => g.requirementId) } },
    select: { id: true, code: true, title: true },
  });
  const byId = new Map(requirements.map((r) => [r.id, r]));
  return {
    ...caps,
    activeJobs: groups.length,
    jobs: top.flatMap((g) => {
      const r = byId.get(g.requirementId);
      return r
        ? [
            {
              requirementId: r.id,
              code: r.code,
              title: r.title,
              openSubmissions: g._count._all,
            },
          ]
        : [];
    }),
  };
}

/**
 * 409 when one more submission of this vendor on this job would pass a cap. Call inside the
 * transaction that creates the submission: the vendor row is locked first, so two submits for the
 * same vendor run one after the other and the second one counts the first (D-247). A vendor with no
 * caps costs one locked read.
 */
export async function assertWithinVendorCaps(
  tx: Prisma.TransactionClient,
  vendorId: string,
  requirementId: string,
): Promise<void> {
  const [caps] = await tx.$queryRaw<
    { maxActiveJobs: number | null; maxOpenPerJob: number | null }[]
  >`
    SELECT "maxActiveJobs", "maxOpenPerJob" FROM "vendors"
    WHERE "id" = ${vendorId}
    FOR UPDATE`;
  if (!caps || (caps.maxActiveJobs === null && caps.maxOpenPerJob === null)) {
    return;
  }
  const onJob = await tx.submission.count({
    where: openOf(vendorId, requirementId),
  });
  if (caps.maxOpenPerJob !== null && onJob >= caps.maxOpenPerJob) {
    throw new ConflictException(
      `Limit reached: this job already has ${onJob} open ${onJob === 1 ? 'submission' : 'submissions'} from this vendor (limit ${caps.maxOpenPerJob}). One must close, or the limit be raised, first.`,
    );
  }
  if (caps.maxActiveJobs !== null && onJob === 0) {
    const jobs = (
      await tx.submission.groupBy({
        by: ['requirementId'],
        where: openOf(vendorId),
      })
    ).length;
    if (jobs >= caps.maxActiveJobs) {
      throw new ConflictException(
        `Limit reached: this vendor already has open submissions on ${jobs} ${jobs === 1 ? 'job' : 'jobs'} (limit ${caps.maxActiveJobs}). A job must close, or the limit be raised, first.`,
      );
    }
  }
}
