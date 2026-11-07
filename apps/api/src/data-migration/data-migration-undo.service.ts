import { inAgency } from '../common/agency.js';
import { padded } from '../assistant/assistant-tools.js';
import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { SessionUser } from '../auth/dto/session-user.response.js';
import { eraseCandidate } from '../candidate-privacy/erase-candidate.js';
import { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import {
  MIGRATION_CONSENT_NOTE,
  MIGRATION_NOT_FOUND,
} from './data-migration.service.js';
import { RUN_SELECT, runPeople, runResponse } from './data-migration-run.js';
import {
  UNDO_ALREADY_UNDONE,
  UNDO_NOTHING_TO_UNDO,
  UNDO_STILL_RUNNING,
  UNDO_TABLE,
  firstUndoConflict,
  type UndoRecord,
} from './data-migration-undo.js';
import type { UndoMigrationRunDto } from './dto/undo-migration-run.dto.js';
import type { MigrationRunResponse } from './dto/data-migration.response.js';

/** A run of 500 candidates is a few thousand queries (the erasure writes several tables per person): well past Prisma's 5 s default. */
const UNDO_TRANSACTION = { timeout: 60_000, maxWait: 10_000 };

/**
 * Undo one data migration run (T-1031, F-137, D-500, D-501). Owner only. Under a row lock on the run and on every record it
 * created, it refuses (409, nothing written, one sentence naming the first record) when any of them was archived, written
 * after the import's own last write, or is in use by work a person added; otherwise it archives exactly those records
 * (a candidate is erased, so its unique phone and email are free again), releases their old-system ids so the same file
 * imports them again, and marks the run undone so it cannot be undone twice.
 */
@Injectable()
export class DataMigrationUndoService {
  constructor(private readonly prisma: PrismaService) {}

  async undo(
    caller: Pick<SessionUser, 'id' | 'agencyId'>,
    runId: string,
    dto: UndoMigrationRunDto,
  ): Promise<MigrationRunResponse> {
    return this.prisma.$transaction(async (tx) => {
      // A run of another agency is a 404 before it is locked or read (T-1501, D-790).
      const mine = await tx.migrationRun.findFirst({
        where: { id: runId, createdBy: inAgency(caller) },
        select: { id: true },
      });
      if (!mine) throw new NotFoundException(MIGRATION_NOT_FOUND);
      const locked = await tx.$queryRaw<{ id: string }[]>`
        SELECT "id" FROM "migration_runs" WHERE "id" = ${runId} FOR UPDATE`;
      if (locked.length === 0) throw new NotFoundException(MIGRATION_NOT_FOUND);
      const run = await tx.migrationRun.findUniqueOrThrow({
        where: { id: runId },
        select: {
          entity: true,
          undoneAt: true,
          sourceRows: true,
          createdRows: true,
          skippedRows: true,
          failedRows: true,
        },
      });
      if (run.undoneAt) throw new ConflictException(UNDO_ALREADY_UNDONE);
      // The counts are written when the import ends, so all zero with rows in the file means it is still writing (D-501).
      if (
        run.sourceRows > 0 &&
        run.createdRows + run.skippedRows + run.failedRows === 0
      ) {
        throw new ConflictException(UNDO_STILL_RUNNING);
      }

      const links = await tx.migrationRecord.findMany({
        where: { runId, releasedAt: null },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        select: { externalId: true, recordId: true, settledAt: true },
      });
      if (links.length === 0) throw new ConflictException(UNDO_NOTHING_TO_UNDO);
      const ids = links.map((l) => l.recordId);

      // Row locks, in id order so two undos cannot wait on each other: an edit in flight finishes first and is then seen.
      await tx.$queryRaw(
        Prisma.sql`SELECT "id" FROM ${Prisma.raw(`"${UNDO_TABLE[run.entity]}"`)} WHERE "id" IN (${Prisma.join(ids)}) ORDER BY "id" FOR UPDATE`,
      );
      const records = await this.read(tx, run.entity, ids);
      const conflict = firstUndoConflict(run.entity, links, records);
      if (conflict) throw new ConflictException(conflict);

      const now = new Date();
      let archived = 0;
      if (run.entity === 'CANDIDATE') {
        for (const id of ids) await eraseCandidate(tx, id, caller.id);
        archived = ids.length;
      } else {
        const data = { archivedAt: now, archivedById: caller.id };
        const where = { id: { in: ids }, archivedAt: null };
        ({ count: archived } =
          run.entity === 'CLIENT'
            ? await tx.client.updateMany({ where, data })
            : await tx.requirement.updateMany({ where, data }));
      }
      await tx.migrationRecord.updateMany({
        where: { runId, releasedAt: null },
        data: { releasedAt: now },
      });
      const { count } = await tx.migrationRun.updateMany({
        where: { id: runId, undoneAt: null },
        data: {
          undoneAt: now,
          undoneById: caller.id,
          undoneReason: dto.reason,
          undoneRows: archived,
        },
      });
      if (count !== 1) throw new ConflictException(UNDO_ALREADY_UNDONE);
      const undone = await tx.migrationRun.findUniqueOrThrow({
        where: { id: runId },
        select: RUN_SELECT,
      });
      return runResponse(undone, (await runPeople(tx, [runId])).get(runId));
    }, UNDO_TRANSACTION);
  }

  /** The records of one kind as the undo needs them: name, archive, last write and what still hangs off them. */
  private async read(
    tx: Prisma.TransactionClient,
    entity: 'CLIENT' | 'REQUIREMENT' | 'CANDIDATE',
    ids: string[],
  ): Promise<Map<string, UndoRecord>> {
    const where = { id: { in: ids } };
    if (entity === 'CLIENT') {
      const rows = await tx.client.findMany({
        where,
        select: {
          id: true,
          name: true,
          archivedAt: true,
          updatedAt: true,
          requirements: {
            where: { archivedAt: null },
            take: 1,
            select: { title: true },
          },
        },
      });
      return new Map(
        rows.map((r) => [
          r.id,
          {
            id: r.id,
            label: `"${r.name}"`,
            archivedAt: r.archivedAt,
            updatedAt: r.updatedAt,
            inUse: r.requirements[0]
              ? `has the job "${r.requirements[0].title}", which is not archived`
              : null,
          },
        ]),
      );
    }
    if (entity === 'REQUIREMENT') {
      const rows = await tx.requirement.findMany({
        where,
        select: {
          id: true,
          title: true,
          archivedAt: true,
          updatedAt: true,
          submissions: { take: 1, select: { id: true } },
        },
      });
      return new Map(
        rows.map((r) => [
          r.id,
          {
            id: r.id,
            label: `"${r.title}"`,
            archivedAt: r.archivedAt,
            updatedAt: r.updatedAt,
            inUse: r.submissions[0] ? 'has candidates submitted to it' : null,
          },
        ]),
      );
    }
    const rows = await tx.candidate.findMany({
      where,
      select: { id: true, code: true, archivedAt: true, updatedAt: true },
    });
    const used = await this.candidatesInUse(tx, ids);
    return new Map(
      rows.map((r) => [
        r.id,
        {
          id: r.id,
          label: padded('CAND', r.code),
          archivedAt: r.archivedAt,
          updatedAt: r.updatedAt,
          inUse: used.get(r.id) ?? null,
        },
      ]),
    );
  }

  /**
   * What a person added around each candidate, first kind found: erasing blanks the free text on notes, contacts and consent
   * rows, and these rows do not touch `candidates.updatedAt`, so they are looked for here (D-501). The consent row the import
   * itself writes is not one.
   */
  private async candidatesInUse(
    tx: Prisma.TransactionClient,
    ids: string[],
  ): Promise<Map<string, string>> {
    const where = { candidateId: { in: ids } };
    const owners = (rows: { candidateId: string | null }[]) =>
      rows.flatMap((r) => (r.candidateId ? [r.candidateId] : []));
    const select = { candidateId: true } as const;
    const kinds: [string, string[]][] = [
      [
        'was submitted to a job',
        owners(await tx.submission.findMany({ where, select })),
      ],
      [
        'has a note',
        owners(
          await tx.candidateNote.findMany({
            where: { ...where, archivedAt: null },
            select,
          }),
        ),
      ],
      [
        'has a contact record',
        owners(await tx.candidateContact.findMany({ where, select })),
      ],
      ['has a task', owners(await tx.task.findMany({ where, select }))],
      [
        'has a vendor ticket',
        owners(await tx.vendorTicket.findMany({ where, select })),
      ],
      [
        'has a privacy request',
        owners(await tx.candidatePrivacyRequest.findMany({ where, select })),
      ],
      [
        'was converted from a lead',
        owners(await tx.lead.findMany({ where, select })),
      ],
      [
        'has a consent record added by a person',
        owners(
          await tx.candidateConsentEvent.findMany({
            where: {
              ...where,
              OR: [{ note: null }, { note: { not: MIGRATION_CONSENT_NOTE } }],
            },
            select,
          }),
        ),
      ],
    ];
    const used = new Map<string, string>();
    for (const [reason, owned] of kinds) {
      for (const id of owned) if (!used.has(id)) used.set(id, reason);
    }
    return used;
  }
}
