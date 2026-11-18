import { Injectable } from '@nestjs/common';
import type { SessionUser } from '../auth/dto/session-user.response.js';
import { submissionScope } from '../common/data-scope.js';
import { LIVE_SUBMISSION } from '../common/live-submission.js';
import { READ_TRANSACTION } from '../common/transaction-options.js';
import type { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type {
  MyVendorRow,
  MyVendorsResponse,
} from './dto/my-vendors.response.js';

type Caller = Pick<SessionUser, 'id' | 'role' | 'reportsToId' | 'agencyId'>;

/** Most vendors the card lists; the rest are cut and `truncated` says so. */
export const MY_VENDORS_MAX = 25;

/**
 * A Recruiter's vendors (T-1795, D-1795; source T-2046, D-2111): the vendors mapped to the Recruiter on the vendor row
 * (`vendors.recruiterId`, T-1902, D-1735), live ones in the Recruiter's agency. The recruiter is the session's, never a
 * parameter. Counts are the Recruiter's own live submissions of the vendor's candidates in `submissionScope`, so they
 * equal the Candidates, Interviews and Joinings lists filtered to that vendor.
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
            submissionScope(user),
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
      return { items, truncated: vendors.length > MY_VENDORS_MAX };
    }, READ_TRANSACTION);
  }
}
