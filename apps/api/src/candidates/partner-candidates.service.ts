import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  APPLICATION_CALL_STATUS_NONE,
  isApplicationCallStatus,
} from '@fa/shared';
import type { SessionUser } from '../auth/dto/session-user.response.js';
import {
  candidateWriteScope,
  partnerCandidateScope,
} from '../common/data-scope.js';
import { LIVE_SUBMISSION } from '../common/live-submission.js';
import { pageArgs, type PaginationQuery } from '../common/pagination.query.js';
import { READ_TRANSACTION } from '../common/transaction-options.js';
import type { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type { SetPartnerCallStatusDto } from '../submissions/dto/set-partner-call-status.dto.js';
import type { SubmissionCallChangePage } from '../submissions/dto/submission.response.js';
import { CALL_STATUS_CONTACT } from '../submissions/partner-call-status.js';
import {
  PARTNER_PROFILE_SELECT,
  partnerProfiles,
} from '../submissions/partner-candidate-details.js';
import { recordCallOutcome } from './call-outcome-contact.js';
import { NO_CANDIDATE } from './candidate-visible.js';
import { candidateSearch } from './candidates.service.js';
import type { ListPartnerCandidatesQuery } from './dto/list-partner-candidates.query.js';
import type {
  PartnerCandidatePage,
  PartnerCandidateResponse,
} from './dto/partner-candidate.response.js';
import { ACTIVE_DO_NOT_CONTACT } from './reengagement.js';
import { doNotContactBlock } from './reengagement.service.js';

/** The 409 when somebody put the candidate on a job while the call was being logged. */
export const ON_A_JOB =
  'This candidate is on a job now. Log the call on their partner application.';

const PARTNER_CANDIDATE_SELECT = {
  id: true,
  code: true,
  name: true,
  createdAt: true,
  vendor: { select: { id: true, code: true, name: true } },
  ...PARTNER_PROFILE_SELECT,
} satisfies Prisma.CandidateSelect;

type Row = Prisma.CandidateGetPayload<{
  select: typeof PARTNER_CANDIDATE_SELECT;
}>;

const CALL_SELECT = {
  candidateId: true,
  outcome: true,
  createdAt: true,
  contactedBy: { select: { id: true, name: true } },
} satisfies Prisma.CandidateContactSelect;

/** Vendor candidates the caller reads that are not archived and on no live job: the rows of the "No job yet" view. */
function joblessWhere(caller: SessionUser): Prisma.CandidateWhereInput {
  return {
    AND: [
      partnerCandidateScope(caller),
      { archivedAt: null },
      { submissions: { none: LIVE_SUBMISSION } },
    ],
  };
}

/**
 * Vendor candidates sent with no job (T-2543, D-22543): the "No job yet" view of Partner applications. A call is a row of
 * the candidate's contact log (`candidate_contacts`), written only here for such a candidate; Re-engage and Log call stay
 * closed to vendor candidates (D-2241, `blockReason`). The call status is the latest of the four outcomes there, Picked by
 * is who logged the first. `carryPartnerCallStatus` takes both onto the submission once the candidate gets a job.
 */
@Injectable()
export class PartnerCandidatesService {
  constructor(private readonly prisma: PrismaService) {}

  async list(
    caller: SessionUser,
    query: ListPartnerCandidatesQuery,
  ): Promise<PartnerCandidatePage> {
    const filters: Prisma.CandidateWhereInput[] = [joblessWhere(caller)];
    if (query.callStatus === APPLICATION_CALL_STATUS_NONE) {
      // Nobody may call a do-not-contact candidate, so it does not wait for a call. This total is in the sidebar badge.
      filters.push(
        { latestCall: { outcome: null } },
        { contacts: { none: ACTIVE_DO_NOT_CONTACT } },
      );
    } else if (query.callStatus) {
      filters.push({ latestCall: { outcome: query.callStatus } });
    }
    if (query.q) filters.push(candidateSearch(query.q));
    const where: Prisma.CandidateWhereInput = { AND: filters };
    const [rows, total] = await this.prisma.$transaction(
      [
        this.prisma.candidate.findMany({
          where,
          select: PARTNER_CANDIDATE_SELECT,
          orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
          ...pageArgs(query),
        }),
        this.prisma.candidate.count({ where }),
      ],
      READ_TRANSACTION,
    );
    return {
      items: await this.respond(caller, rows),
      total,
      page: query.page,
      pageSize: query.pageSize,
    };
  }

  /**
   * Logs one call as the caller. Under a lock on the candidate it checks the scope and archive again (404), that no job
   * came in between and that nobody marked the candidate do not contact (409). The re-engagement cool-down and retry cap do
   * not apply, as on a partner application: these few people work the candidate together. The same status again changes nothing.
   */
  async setCallStatus(
    caller: SessionUser,
    id: string,
    dto: SetPartnerCallStatusDto,
  ): Promise<PartnerCandidateResponse> {
    const row = await this.prisma.$transaction(async (tx) => {
      // Row lock: a submission inserted at the same moment waits for it, or is seen below.
      await tx.$executeRaw`
        SELECT 1 FROM "candidates"
        WHERE "id" = ${id} AND "agencyId" = ${caller.agencyId} FOR UPDATE`;
      const found = await tx.candidate.findFirst({
        where: {
          AND: [{ id }, partnerCandidateScope(caller), { archivedAt: null }],
        },
        select: PARTNER_CANDIDATE_SELECT,
      });
      if (!found) throw new NotFoundException(NO_CANDIDATE);
      const onJob = await tx.submission.findFirst({
        where: { AND: [LIVE_SUBMISSION, { candidateId: id }] },
        select: { id: true },
      });
      if (onJob) throw new ConflictException(ON_A_JOB);
      const blocked = await doNotContactBlock(tx, id);
      if (blocked) throw new ConflictException(blocked);
      await recordCallOutcome(tx, {
        candidateId: id,
        agencyId: caller.agencyId,
        status: dto.status,
        contactedById: caller.id,
        note: dto.note ?? null,
      });
      return found;
    });
    const [response] = await this.respond(caller, [row]);
    if (!response) throw new NotFoundException(NO_CANDIDATE);
    return response;
  }

  /** The calls logged on the candidate, newest first, each with the status before it. 404 once it is on a job. */
  async callLog(
    caller: SessionUser,
    id: string,
    query: PaginationQuery,
  ): Promise<SubmissionCallChangePage> {
    const visible = await this.prisma.candidate.findFirst({
      where: { AND: [{ id }, joblessWhere(caller)] },
      select: { id: true },
    });
    if (!visible) throw new NotFoundException(NO_CANDIDATE);
    const where = { candidateId: id, ...CALL_STATUS_CONTACT };
    const { skip, take } = pageArgs(query);
    const [rows, total] = await this.prisma.$transaction(
      [
        this.prisma.candidateContact.findMany({
          where,
          select: { ...CALL_SELECT, id: true, note: true },
          orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
          skip,
          // One more than the page: the status before its oldest call.
          take: take + 1,
        }),
        this.prisma.candidateContact.count({ where }),
      ],
      READ_TRANSACTION,
    );
    return {
      items: rows.slice(0, take).flatMap((call, i) => {
        const before = rows[i + 1]?.outcome;
        // The filter keeps every row to the four statuses; the guard only narrows the enum type.
        return isApplicationCallStatus(call.outcome)
          ? [
              {
                id: call.id,
                fromStatus: isApplicationCallStatus(before) ? before : null,
                toStatus: call.outcome,
                note: call.note,
                changedBy: call.contactedBy,
                createdAt: call.createdAt.toISOString(),
              },
            ]
          : [];
      }),
      total,
      page: query.page,
      pageSize: query.pageSize,
    };
  }

  /** Rows read in scope as responses: profile, last and first call, and what the caller may do. Bounded by the page. */
  private async respond(
    caller: SessionUser,
    rows: Row[],
  ): Promise<PartnerCandidateResponse[]> {
    if (rows.length === 0) return [];
    const ids = rows.map((row) => row.id);
    const calls = { candidateId: { in: ids }, ...CALL_STATUS_CONTACT };
    const [profiles, lastCalls, firstCalls, blocked, writable] =
      await Promise.all([
        partnerProfiles(
          this.prisma,
          caller,
          rows.map((row) => ({ id: row.id, candidate: row })),
        ),
        this.prisma.candidateContact.findMany({
          where: calls,
          select: CALL_SELECT,
          orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
          distinct: ['candidateId'],
        }),
        this.prisma.candidateContact.findMany({
          where: calls,
          select: CALL_SELECT,
          orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
          distinct: ['candidateId'],
        }),
        this.prisma.candidateContact.findMany({
          where: { candidateId: { in: ids }, ...ACTIVE_DO_NOT_CONTACT },
          select: { candidateId: true },
          distinct: ['candidateId'],
        }),
        this.prisma.candidate.findMany({
          where: { AND: [{ id: { in: ids } }, candidateWriteScope(caller)] },
          select: { id: true },
        }),
      ]);
    const last = new Map(lastCalls.map((c) => [c.candidateId, c]));
    const first = new Map(firstCalls.map((c) => [c.candidateId, c]));
    const doNotContact = new Set(blocked.map((c) => c.candidateId));
    const mayAdd = new Set(writable.map((c) => c.id));
    return rows.flatMap((row) => {
      const partnerCandidate = profiles.get(row.id);
      if (!partnerCandidate) return [];
      const call = last.get(row.id);
      const pick = first.get(row.id);
      return [
        {
          id: row.id,
          code: row.code,
          name: row.name,
          vendor: row.vendor,
          partnerCandidate,
          createdAt: row.createdAt.toISOString(),
          callStatus:
            call && isApplicationCallStatus(call.outcome) ? call.outcome : null,
          callStatusAt: call?.createdAt.toISOString() ?? null,
          callStatusBy: call?.contactedBy ?? null,
          pickedBy: pick?.contactedBy ?? null,
          pickedAt: pick?.createdAt.toISOString() ?? null,
          canLogCall: !doNotContact.has(row.id),
          canAddToRequirement: mayAdd.has(row.id),
        },
      ];
    });
  }
}
