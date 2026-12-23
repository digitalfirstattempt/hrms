import { STAGES } from '@fa/shared';
import { Injectable } from '@nestjs/common';
import type { SessionUser } from '../auth/dto/session-user.response.js';
import {
  submissionScope,
  submissionTotalsScope,
} from '../common/data-scope.js';
import { LIVE_SUBMISSION } from '../common/live-submission.js';
import { READ_TRANSACTION } from '../common/transaction-options.js';
import type { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type {
  MyVendorRow,
  MyVendorsResponse,
  PartnerApplications,
} from './dto/my-vendors.response.js';

type Caller = Pick<SessionUser, 'id' | 'role' | 'reportsToId' | 'agencyId'>;

/** Most vendors the card lists; the rest are cut and `truncated` says so. */
export const MY_VENDORS_MAX = 25;

/** Newest partner applications the card lists. */
export const PARTNER_APPLICATIONS_SHOWN = 5;

/**
 * New partner applications (T-2339, D-22339): the caller's own (`ownerId`, "mine", not the team's) live submissions of
 * vendor-sent candidates (`candidates.vendorId`, owned by the mapped recruiter since T-2338) still at the first stage.
 */
export function partnerApplicationsWhere(
  user: Caller,
): Prisma.SubmissionWhereInput {
  return {
    AND: [
      submissionScope(user),
      LIVE_SUBMISSION,
      { ownerId: user.id },
      { candidate: { vendorId: { not: null } } },
      { stage: STAGES[0] },
    ],
  };
}

/**
 * A Recruiter's vendors (T-1795, D-1795; source T-2046, D-2111): the vendors mapped to the Recruiter on the vendor row
 * (`vendors.recruiterId`, T-1902, D-1735), live ones in the Recruiter's agency. The recruiter is the session's, never a
 * parameter. Counts are the Recruiter's own live submissions of the vendor's candidates in `submissionTotalsScope`: a row they only
 * see because they are put on its job is not theirs and is not counted (T-2486a, D-22486a). `partnerApplications` (T-2339) does not
 * depend on the mapping: any vendor's candidate the caller owns counts.
 */
@Injectable()
export class MyVendorsService {
  constructor(private readonly prisma: PrismaService) {}

  async get(user: Caller): Promise<MyVendorsResponse> {
    return this.prisma.$transaction(async (db) => {
      const vendors = await db.vendor.findMany({
        where: {
          agencyId: user.agencyId,
          archivedAt: null,
          recruiterId: user.id,
        },
        select: { id: true, name: true },
        orderBy: [{ name: 'asc' }, { id: 'asc' }],
        take: MY_VENDORS_MAX + 1,
      });
      const items: MyVendorRow[] = [];
      for (const v of vendors.slice(0, MY_VENDORS_MAX)) {
        const own: Prisma.SubmissionWhereInput = {
          AND: [
            submissionTotalsScope(user),
            LIVE_SUBMISSION,
            { candidate: { vendorId: v.id } },
          ],
        };
        const atStage = (stage: Prisma.SubmissionWhereInput['stage']) =>
          db.submission.count({ where: { AND: [own, { stage }] } });
        items.push({
          vendorId: v.id,
          name: v.name,
          submissions: await db.submission.count({ where: own }),
          interviews: await db.interview.count({
            where: { submission: own, status: { not: 'CANCELLED' } },
          }),
          selections: await atStage({ in: ['SELECTED', 'JOINED'] }),
          joinings: await atStage('JOINED'),
        });
      }
      return {
        items,
        truncated: vendors.length > MY_VENDORS_MAX,
        partnerApplications: await partnerApplications(db, user),
      };
    }, READ_TRANSACTION);
  }
}

async function partnerApplications(
  db: Prisma.TransactionClient,
  user: Caller,
): Promise<PartnerApplications> {
  const where = partnerApplicationsWhere(user);
  const rows = await db.submission.findMany({
    where,
    select: {
      id: true,
      createdAt: true,
      requirement: { select: { title: true } },
      candidate: {
        select: { id: true, name: true, vendor: { select: { name: true } } },
      },
    },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    take: PARTNER_APPLICATIONS_SHOWN,
  });
  return {
    count: await db.submission.count({ where }),
    latest: rows.map((r) => ({
      id: r.id,
      candidateId: r.candidate.id,
      candidateName: r.candidate.name,
      vendorName: r.candidate.vendor?.name ?? '',
      jobTitle: r.requirement.title,
      submittedAt: r.createdAt.toISOString(),
    })),
  };
}
