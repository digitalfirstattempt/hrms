import { Injectable } from '@nestjs/common';
import type { SessionUser } from '../auth/dto/session-user.response.js';
import {
  reachedStage,
  SELECTED_STAGES,
  SHORTLISTED_STAGES,
} from '../common/conversion-stages.js';
import { peopleScope, submissionScope } from '../common/data-scope.js';
import { JOINED_SUBMISSION } from '../common/joined-joining.js';
import { LIVE_SUBMISSION } from '../common/live-submission.js';
import { READ_TRANSACTION } from '../common/transaction-options.js';
import type { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type {
  RecruiterConversionResponse,
  RecruiterConversionRow,
} from './dto/recruiter-conversion.response.js';

type Caller = Pick<SessionUser, 'id' | 'role' | 'reportsToId' | 'agencyId'>;

/** Most recruiters the card lists; the rest are cut and `truncated` says so. */
export const RECRUITER_CONVERSION_MAX = 25;

/**
 * Recruiter-wise conversion (T-2152, D-2452, Excel ORG-007): conversion on the caller's clients, like the vendor card.
 * The rows are the active recruiters who own a live submission inside the caller's `submissionScope` (whoever they
 * report to) plus the caller's own idle recruiters (`peopleScope`), each with those submissions (`ownerId`), how many
 * reached a shortlist and a selection (`reachedStage`, the vendor performance rule) and how many are at Joined now
 * (`JOINED_SUBMISSION`). All time. So a Manager's rows add up to the vendor funnel's total for the same clients.
 */
@Injectable()
export class RecruiterConversionService {
  constructor(private readonly prisma: PrismaService) {}

  async get(user: Caller): Promise<RecruiterConversionResponse> {
    return this.prisma.$transaction(async (db) => {
      const inScope: Prisma.SubmissionWhereInput = {
        AND: [submissionScope(user), LIVE_SUBMISSION],
      };
      const people = await db.user.findMany({
        where: {
          AND: [
            { role: 'RECRUITER', archivedAt: null },
            {
              OR: [
                peopleScope(user),
                { ownedSubmissions: { some: inScope } },
              ],
            },
          ],
        },
        select: { id: true, name: true },
        orderBy: [{ name: 'asc' }, { id: 'asc' }],
        take: RECRUITER_CONVERSION_MAX + 1,
      });
      const shown = people.slice(0, RECRUITER_CONVERSION_MAX);
      if (shown.length === 0) return { items: [], truncated: false };
      const base: Prisma.SubmissionWhereInput = {
        AND: [inScope, { ownerId: { in: shown.map((p) => p.id) } }],
      };
      const countBy = async (
        step: Prisma.SubmissionWhereInput,
      ): Promise<Map<string, number>> => {
        const rows = await db.submission.groupBy({
          by: ['ownerId'],
          where: { AND: [base, step] },
          _count: { _all: true },
        });
        return new Map(rows.map((r) => [r.ownerId, r._count._all]));
      };
      const submitted = await countBy({});
      const shortlisted = await countBy(reachedStage(SHORTLISTED_STAGES));
      const selected = await countBy(reachedStage(SELECTED_STAGES));
      const joined = await countBy(JOINED_SUBMISSION);
      const items: RecruiterConversionRow[] = shown.map((p) => ({
        recruiterId: p.id,
        name: p.name,
        submitted: submitted.get(p.id) ?? 0,
        shortlisted: shortlisted.get(p.id) ?? 0,
        selected: selected.get(p.id) ?? 0,
        joined: joined.get(p.id) ?? 0,
      }));
      return { items, truncated: people.length > RECRUITER_CONVERSION_MAX };
    }, READ_TRANSACTION);
  }
}
