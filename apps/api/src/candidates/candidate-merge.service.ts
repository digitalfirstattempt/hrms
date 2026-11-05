import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { SessionUser } from '../auth/dto/session-user.response.js';
import { padded } from '../assistant/assistant-tools.js';
import { candidateScope } from '../common/data-scope.js';
import { pageArgs, type PaginationQuery } from '../common/pagination.query.js';
import { isUniqueViolation } from '../common/prisma-errors.js';
import { READ_TRANSACTION } from '../common/transaction-options.js';
import type { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { NO_CANDIDATE } from './candidate-visible.js';
import { readCustomValues } from './candidate-fields.js';
import {
  adoptedCustomFieldsOf,
  countsOf,
  planMerge,
} from './candidate-merge.js';
import type {
  CandidateMergePage,
  CandidateMergeResponse,
  MergePreviewResponse,
} from './dto/candidate-merge.response.js';
import type { MergeCandidatesDto } from './dto/merge-candidates.dto.js';

type Caller = Pick<SessionUser, 'id' | 'role' | 'reportsToId'>;

const MERGE_SELECT = {
  id: true,
  reason: true,
  moved: true,
  adoptedVendorId: true,
  createdAt: true,
  survivor: { select: { id: true, code: true, name: true } },
  loser: { select: { id: true, code: true, name: true } },
  mergedBy: { select: { id: true, name: true } },
} satisfies Prisma.CandidateMergeSelect;

type MergeRow = Prisma.CandidateMergeGetPayload<{
  select: typeof MERGE_SELECT;
}>;

export const SAME_CANDIDATE = 'Choose a different candidate to merge in.';
const TRY_AGAIN = 'The records changed while merging. Try again.';

function toResponse({
  moved,
  adoptedVendorId,
  ...row
}: MergeRow): CandidateMergeResponse {
  return {
    ...row,
    counts: countsOf(moved),
    adoptedVendor: adoptedVendorId !== null,
    adoptedCustomFields: adoptedCustomFieldsOf(moved),
    createdAt: row.createdAt.toISOString(),
  };
}

/**
 * Candidate record merge (T-841, F-108, D-291 to D-293). `POST /candidates/:id/merge` folds a duplicate into `:id`:
 * the duplicate's submissions, notes, re-engagement contacts, consent records, privacy requests, follow-ups, vendor
 * tickets and converted lead are re-pointed to the surviving record, the duplicate is archived (its phone and email
 * stay taken), and one `candidate_merges` row holds who, why and the ids moved, so nothing is lost and the merge can be
 * reversed from the row. Owner and Managers, and both records must be in the caller's `candidateScope`.
 */
@Injectable()
export class CandidateMergeService {
  constructor(private readonly prisma: PrismaService) {}

  /** What a merge would move and what blocks it. Changes nothing. */
  async preview(
    caller: Caller,
    survivorId: string,
    loserId: string,
  ): Promise<MergePreviewResponse> {
    this.assertDifferent(survivorId, loserId);
    return this.prisma.$transaction(async (tx) => {
      await this.assertVisible(tx, caller, survivorId, loserId);
      const plan = await planMerge(tx, survivorId, loserId);
      return {
        survivor: plan.survivor,
        loser: plan.loser,
        counts: countsOf(plan.moved),
        adoptsVendor: plan.vendor !== null,
        adoptsCustomFields: Object.keys(plan.customFields).length,
        blockers: plan.blockers,
      };
    }, READ_TRANSACTION);
  }

  async merge(
    caller: Caller,
    survivorId: string,
    dto: MergeCandidatesDto,
  ): Promise<CandidateMergeResponse> {
    const loserId = dto.loserId;
    this.assertDifferent(survivorId, loserId);
    try {
      const row = await this.prisma.$transaction(async (tx) => {
        // Row locks, in id order so two merges cannot wait on each other. Prisma can't express FOR UPDATE. A new
        // submission or note for either record waits here until this commit.
        await tx.$queryRaw`SELECT "id" FROM "candidates" WHERE "id" IN (${survivorId}, ${loserId}) ORDER BY "id" FOR UPDATE`;
        // Scope is checked under the lock: a record that moved out of scope while this waited is a 404.
        await this.assertVisible(tx, caller, survivorId, loserId);
        const plan = await planMerge(tx, survivorId, loserId);
        if (plan.blockers.length > 0)
          throw new ConflictException(plan.blockers[0]);
        const { moved } = plan;
        const repoint = { candidateId: survivorId };
        const counts = await Promise.all([
          tx.submission.updateMany({
            where: { id: { in: moved.submissions } },
            data: repoint,
          }),
          tx.candidateNote.updateMany({
            where: { id: { in: moved.notes } },
            data: repoint,
          }),
          tx.candidateContact.updateMany({
            where: { id: { in: moved.contacts } },
            data: repoint,
          }),
          tx.candidateConsentEvent.updateMany({
            where: { id: { in: moved.consentEvents } },
            data: repoint,
          }),
          tx.candidatePrivacyRequest.updateMany({
            where: { id: { in: moved.privacyRequests } },
            data: repoint,
          }),
          tx.task.updateMany({
            where: { id: { in: moved.tasks } },
            data: repoint,
          }),
          tx.vendorTicket.updateMany({
            where: { id: { in: moved.vendorTickets } },
            data: repoint,
          }),
          tx.lead.updateMany({
            where: { id: { in: moved.leads } },
            data: repoint,
          }),
        ]);
        const expected = [
          moved.submissions,
          moved.notes,
          moved.contacts,
          moved.consentEvents,
          moved.privacyRequests,
          moved.tasks,
          moved.vendorTickets,
          moved.leads,
        ];
        if (counts.some((c, i) => c.count !== expected[i].length))
          throw new ConflictException(TRY_AGAIN);

        const adopted = Object.keys(plan.customFields).length;
        if (plan.vendor || adopted > 0) {
          const current = await tx.candidate.findUniqueOrThrow({
            where: { id: survivorId },
            select: { customFields: true },
          });
          await tx.candidate.update({
            where: { id: survivorId },
            data: {
              ...plan.vendor,
              ...(adopted > 0 && {
                customFields: {
                  ...readCustomValues(current.customFields),
                  ...plan.customFields,
                },
              }),
            },
          });
        }
        const archived = await tx.candidate.updateMany({
          where: { id: loserId, archivedAt: null },
          data: { archivedAt: new Date() },
        });
        if (archived.count === 0) throw new ConflictException(TRY_AGAIN);

        const created = await tx.candidateMerge.create({
          data: {
            survivorId,
            loserId,
            mergedById: caller.id,
            reason: dto.reason,
            // The adopted custom values ride along in `moved`, so an undo (T-996) knows which keys to take back.
            moved: { ...moved, customFields: plan.customFields },
            adoptedVendorId: plan.vendor?.vendorId ?? null,
          },
          select: MERGE_SELECT,
        });
        // The merge shows in the surviving record's own note log, after the move so it is not counted as moved.
        await tx.candidateNote.create({
          data: {
            candidateId: survivorId,
            authorId: caller.id,
            body: `Merged ${padded('CAND', plan.loser.code)} (${plan.loser.name}) into this record. ${dto.reason}`,
          },
        });
        return created;
      });
      return toResponse(row);
    } catch (error) {
      // `loserId` is unique: a second merge of the same record that got past the archive check.
      if (isUniqueViolation(error)) throw new ConflictException(TRY_AGAIN);
      throw error;
    }
  }

  /** Merges this record took part in, as survivor or as duplicate, newest first. */
  async list(
    caller: Caller,
    candidateId: string,
    query: PaginationQuery,
  ): Promise<CandidateMergePage> {
    const visible = await this.prisma.candidate.findFirst({
      where: { AND: [{ id: candidateId }, candidateScope(caller)] },
      select: { id: true },
    });
    if (!visible) throw new NotFoundException(NO_CANDIDATE);
    const where: Prisma.CandidateMergeWhereInput = {
      OR: [{ survivorId: candidateId }, { loserId: candidateId }],
    };
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.candidateMerge.findMany({
        where,
        select: MERGE_SELECT,
        orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
        ...pageArgs(query),
      }),
      this.prisma.candidateMerge.count({ where }),
    ]);
    return {
      items: rows.map(toResponse),
      total,
      page: query.page,
      pageSize: query.pageSize,
    };
  }

  private assertDifferent(survivorId: string, loserId: string): void {
    if (survivorId === loserId) throw new BadRequestException(SAME_CANDIDATE);
  }

  /** 404 unless both records are in the caller's scope; out of scope looks like missing. */
  private async assertVisible(
    db: Prisma.TransactionClient,
    caller: Caller,
    survivorId: string,
    loserId: string,
  ): Promise<void> {
    const found = await db.candidate.count({
      where: {
        AND: [{ id: { in: [survivorId, loserId] } }, candidateScope(caller)],
      },
    });
    if (found !== 2) throw new NotFoundException(NO_CANDIDATE);
  }
}
