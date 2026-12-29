import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { SessionUser } from '../auth/dto/session-user.response.js';
import { padded } from '../assistant/assistant-tools.js';
import { candidateScope, candidateWriteScope } from '../common/data-scope.js';
import { pageArgs, type PaginationQuery } from '../common/pagination.query.js';
import { isUniqueViolation } from '../common/prisma-errors.js';
import { READ_TRANSACTION } from '../common/transaction-options.js';
import type { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { NO_CANDIDATE } from './candidate-visible.js';
import { readCustomValues } from '../custom-fields/custom-fields.js';
import { hiddenFieldIds } from '../custom-fields/custom-fields.service.js';
import {
  adoptedCustomFieldsOf,
  adoptedCustomKeysOf,
  countsOf,
  movedIdsOf,
  planMerge,
  undoPlanOf,
  type MergeUndoRecord,
} from './candidate-merge.js';
import { movedRowChange, repointMovedRows } from './candidate-merge-undo.js';
import type {
  CandidateMergePage,
  CandidateMergeResponse,
  MergePreviewResponse,
} from './dto/candidate-merge.response.js';
import type { MergeCandidatesDto } from './dto/merge-candidates.dto.js';
import type { UndoMergeDto } from './dto/undo-merge.dto.js';

type Caller = Pick<SessionUser, 'id' | 'role' | 'reportsToId' | 'agencyId'>;

const MERGE_SELECT = {
  id: true,
  reason: true,
  moved: true,
  adoptedVendorId: true,
  createdAt: true,
  undoneAt: true,
  undoneReason: true,
  survivor: { select: { id: true, code: true, name: true } },
  loser: { select: { id: true, code: true, name: true } },
  mergedBy: { select: { id: true, name: true } },
  undoneBy: { select: { id: true, name: true } },
} satisfies Prisma.CandidateMergeSelect;

type MergeRow = Prisma.CandidateMergeGetPayload<{
  select: typeof MERGE_SELECT;
}>;

export const SAME_CANDIDATE = 'Choose a different candidate to merge in.';
const TRY_AGAIN = 'The records changed while merging. Try again.';
const UNDO_TRY_AGAIN = 'The records changed while undoing. Try again.';
export const UNDO_CLASH =
  'A row for one of these candidates now clashes with the record being restored, so the merge cannot be undone.';
export const NO_MERGE = 'Merge not found.';
export const ALREADY_UNDONE = 'This merge was already undone.';
/** A merge made before T-996 holds no proof of what changed since, so it is refused rather than guessed (D-411). */
export const MERGE_NOT_UNDOABLE =
  'This merge was made before undo existed, so it cannot be undone here.';

function toResponse({
  moved,
  adoptedVendorId,
  undoneAt,
  ...row
}: MergeRow): CandidateMergeResponse {
  return {
    ...row,
    undoneAt: undoneAt?.toISOString() ?? null,
    counts: countsOf(moved),
    adoptedVendor: adoptedVendorId !== null,
    adoptedCustomFields: adoptedCustomFieldsOf(moved),
    createdAt: row.createdAt.toISOString(),
  };
}

/**
 * The row locks of a merge and its undo (T-2542a, T-2542aa): the applications converted into either record first, then
 * the submissions of both, then the two records. A logged call, a conversion, a partner call and the client form lock in
 * that order too (D-22542a), so none of them can deadlock with a merge. Each set is in id order, so two merges cannot
 * either. A new submission or note for either record waits here until the commit. Returns the ids locked before the records.
 */
async function lockRecords(
  tx: Pick<Prisma.TransactionClient, '$queryRaw'>,
  survivorId: string,
  loserId: string,
): Promise<{ applications: Set<string>; submissions: Set<string> }> {
  // Prisma can't express FOR UPDATE.
  const applications = await tx.$queryRaw<{ id: string }[]>`
    SELECT "id" FROM "job_applications" WHERE "candidateId" IN (${survivorId}, ${loserId}) ORDER BY "id" FOR UPDATE`;
  const submissions = await tx.$queryRaw<{ id: string }[]>`
    SELECT "id" FROM "submissions" WHERE "candidateId" IN (${survivorId}, ${loserId}) ORDER BY "id" FOR UPDATE`;
  await tx.$queryRaw`
    SELECT "id" FROM "candidates" WHERE "id" IN (${survivorId}, ${loserId}) ORDER BY "id" FOR UPDATE`;
  return {
    applications: new Set(applications.map((a) => a.id)),
    submissions: new Set(submissions.map((s) => s.id)),
  };
}

/**
 * Candidate record merge (T-841, F-108, D-291 to D-293). `POST /candidates/:id/merge` folds a duplicate into `:id`:
 * the duplicate's submissions, notes, re-engagement contacts, consent records, privacy requests, follow-ups, vendor
 * tickets and converted lead are re-pointed to the surviving record, the duplicate is archived (its phone and email
 * stay taken), and one `candidate_merges` row holds who, why and the ids moved, so nothing is lost and the merge can be
 * reversed from the row. Owner and Managers, and both records must be in the caller's `candidateWriteScope` (a
 * Manager's read-only vendor candidates, T-2338a, D-22338a, are not).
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
      const hidden = await hiddenFieldIds(
        tx,
        caller.agencyId,
        caller.role,
        'CANDIDATE',
      );
      const plan = await planMerge(tx, survivorId, loserId, hidden);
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
        const locked = await lockRecords(tx, survivorId, loserId);
        // Scope is checked under the lock: a record that moved out of scope while this waited is a 404.
        await this.assertVisible(tx, caller, survivorId, loserId);
        const hidden = await hiddenFieldIds(
          tx,
          caller.agencyId,
          caller.role,
          'CANDIDATE',
        );
        const plan = await planMerge(tx, survivorId, loserId, hidden);
        if (plan.blockers.length > 0)
          throw new ConflictException(plan.blockers[0]);
        const { moved } = plan;
        // An application or submission added to the duplicate between the locks is not held: moving it now could deadlock.
        if (
          moved.jobApplications.some((id) => !locked.applications.has(id)) ||
          moved.submissions.some((id) => !locked.submissions.has(id))
        )
          throw new ConflictException(TRY_AGAIN);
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
          tx.jobApplication.updateMany({
            where: { id: { in: moved.jobApplications } },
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
          moved.jobApplications,
        ];
        if (counts.some((c, i) => c.count !== expected[i].length))
          throw new ConflictException(TRY_AGAIN);

        const adopted = Object.keys(plan.customFields).length;
        // The survivor as it is before the merge writes to it: undo (T-996) puts these columns back.
        const before = await tx.candidate.findUniqueOrThrow({
          where: { id: survivorId },
          select: {
            customFields: true,
            vendorConsentAt: true,
            vendorRemark: true,
            submittedByVendorUserId: true,
          },
        });
        if (plan.vendor || adopted > 0) {
          await tx.candidate.update({
            where: { id: survivorId },
            data: {
              ...plan.vendor,
              ...(adopted > 0 && {
                customFields: {
                  ...readCustomValues(before.customFields),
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

        // Taken after every write above: a record or moved row stamped later was changed after the merge (D-411).
        const undo: MergeUndoRecord = {
          settledAt: new Date().toISOString(),
          survivorBefore: plan.vendor
            ? {
                vendorConsentAt: before.vendorConsentAt?.toISOString() ?? null,
                vendorRemark: before.vendorRemark,
                submittedByVendorUserId: before.submittedByVendorUserId,
              }
            : null,
        };
        const created = await tx.candidateMerge.create({
          data: {
            survivorId,
            loserId,
            mergedById: caller.id,
            reason: dto.reason,
            // The adopted custom values and the undo record ride along in `moved`, so an undo (T-996) knows which keys
            // to take back and what the survivor's vendor columns were.
            moved: { ...moved, customFields: plan.customFields, undo },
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

  /**
   * Undo a merge (T-996, F-108, D-411): the duplicate's moved rows go back to it, it is restored (unarchived, its own
   * code and profile were never touched), and the survivor gives back the vendor and custom field values it adopted.
   * Runs under the same row locks as the merge. Refused (409) when anything the merge left was changed since: either
   * record, or any moved row. Owner only; `candidateId` is either record of the merge.
   */
  async undo(
    caller: Caller,
    candidateId: string,
    mergeId: string,
    dto: UndoMergeDto,
  ): Promise<CandidateMergeResponse> {
    try {
      const row = await this.prisma.$transaction(async (tx) => {
        const found = await tx.candidateMerge.findFirst({
          where: {
            id: mergeId,
            OR: [{ survivorId: candidateId }, { loserId: candidateId }],
          },
          select: { survivorId: true, loserId: true },
        });
        if (!found) throw new NotFoundException(NO_MERGE);
        const { survivorId, loserId } = found;
        await lockRecords(tx, survivorId, loserId);
        await this.assertVisible(tx, caller, survivorId, loserId);

        const merge = await tx.candidateMerge.findUniqueOrThrow({
          where: { id: mergeId },
          select: { moved: true, adoptedVendorId: true, undoneAt: true },
        });
        if (merge.undoneAt) throw new ConflictException(ALREADY_UNDONE);
        const records = await tx.candidate.findMany({
          where: { id: { in: [survivorId, loserId] } },
          select: {
            id: true,
            code: true,
            name: true,
            archivedAt: true,
            erasedAt: true,
            updatedAt: true,
          },
        });
        const survivor = records.find((r) => r.id === survivorId);
        const loser = records.find((r) => r.id === loserId);
        if (!survivor || !loser) throw new NotFoundException(NO_CANDIDATE);
        for (const record of [survivor, loser]) {
          if (record.erasedAt)
            throw new ConflictException(
              'A candidate whose data was erased cannot be restored.',
            );
        }
        const plan = undoPlanOf(merge.moved);
        if (!plan || (merge.adoptedVendorId && !plan.survivorBefore))
          throw new ConflictException(MERGE_NOT_UNDOABLE);
        for (const record of [survivor, loser]) {
          if (record.updatedAt > plan.settledAt)
            throw new ConflictException(
              `${padded('CAND', record.code)} was changed after the merge, so it cannot be undone.`,
            );
        }
        if (!loser.archivedAt)
          throw new ConflictException(
            `${padded('CAND', loser.code)} is no longer archived, so the merge cannot be undone.`,
          );
        const moved = movedIdsOf(merge.moved);
        const changed = await movedRowChange(
          tx,
          moved,
          survivorId,
          plan.settledAt,
        );
        if (changed) throw new ConflictException(changed);

        if (
          !(await repointMovedRows(
            tx,
            moved,
            survivorId,
            loserId,
            plan.settledAt,
          ))
        )
          throw new ConflictException(UNDO_TRY_AGAIN);

        const adoptedKeys = adoptedCustomKeysOf(merge.moved);
        const giveBackVendor = merge.adoptedVendorId && plan.survivorBefore;
        if (giveBackVendor || adoptedKeys.length > 0) {
          const current = await tx.candidate.findUniqueOrThrow({
            where: { id: survivorId },
            select: { customFields: true },
          });
          await tx.candidate.update({
            where: { id: survivorId },
            data: {
              ...(giveBackVendor && {
                vendorId: null,
                ...plan.survivorBefore,
              }),
              ...(adoptedKeys.length > 0 && {
                customFields: Object.fromEntries(
                  Object.entries(readCustomValues(current.customFields)).filter(
                    ([key]) => !adoptedKeys.includes(key),
                  ),
                ),
              }),
            },
          });
        }
        const restored = await tx.candidate.updateMany({
          where: { id: loserId, archivedAt: { not: null } },
          data: { archivedAt: null },
        });
        if (restored.count === 0) throw new ConflictException(UNDO_TRY_AGAIN);

        const marked = await tx.candidateMerge.updateMany({
          where: { id: mergeId, undoneAt: null },
          data: {
            undoneAt: new Date(),
            undoneById: caller.id,
            undoneReason: dto.reason,
          },
        });
        if (marked.count === 0) throw new ConflictException(ALREADY_UNDONE);
        await tx.candidateNote.create({
          data: {
            candidateId: survivorId,
            authorId: caller.id,
            body: `Undid the merge of ${padded('CAND', loser.code)} (${loser.name}) into this record. ${dto.reason}`,
          },
        });
        return tx.candidateMerge.findUniqueOrThrow({
          where: { id: mergeId },
          select: MERGE_SELECT,
        });
      });
      return toResponse(row);
    } catch (error) {
      // A row going back to the duplicate, or the duplicate itself, now clashes with something written meanwhile.
      if (isUniqueViolation(error)) throw new ConflictException(UNDO_CLASH);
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

  /** 404 unless both records are in the caller's write scope; out of scope looks like missing. */
  private async assertVisible(
    db: Prisma.TransactionClient,
    caller: Caller,
    survivorId: string,
    loserId: string,
  ): Promise<void> {
    const found = await db.candidate.count({
      where: {
        AND: [
          { id: { in: [survivorId, loserId] } },
          candidateWriteScope(caller),
        ],
      },
    });
    if (found !== 2) throw new NotFoundException(NO_CANDIDATE);
  }
}
