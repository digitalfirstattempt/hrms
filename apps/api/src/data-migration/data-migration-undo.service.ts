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
import { MIGRATION_NOT_FOUND } from './data-migration.service.js';
import { RUN_SELECT, runResponse } from './data-migration-run.js';
import {
  UNDO_ALREADY_UNDONE,
  UNDO_NOTHING_TO_UNDO,
  UNDO_TABLE,
  UNDO_TRY_AGAIN,
  firstUndoConflict,
  type UndoRecord,
} from './data-migration-undo.js';
import type { UndoMigrationRunDto } from './dto/undo-migration-run.dto.js';
import type { MigrationRunResponse } from './dto/data-migration.response.js';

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
    caller: Pick<SessionUser, 'id'>,
    runId: string,
    dto: UndoMigrationRunDto,
  ): Promise<MigrationRunResponse> {
    return this.prisma.$transaction(async (tx) => {
      const locked = await tx.$queryRaw<{ id: string }[]>`
        SELECT "id" FROM "migration_runs" WHERE "id" = ${runId} FOR UPDATE`;
      if (locked.length === 0) throw new NotFoundException(MIGRATION_NOT_FOUND);
      const run = await tx.migrationRun.findUniqueOrThrow({
        where: { id: runId },
        select: { entity: true, undoneAt: true },
      });
      if (run.undoneAt) throw new ConflictException(UNDO_ALREADY_UNDONE);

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
        if (archived !== ids.length)
          throw new ConflictException(UNDO_TRY_AGAIN);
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
      return runResponse(
        await tx.migrationRun.findUniqueOrThrow({
          where: { id: runId },
          select: RUN_SELECT,
        }),
      );
    });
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
      select: {
        id: true,
        code: true,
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
          label: padded('CAND', r.code),
          archivedAt: r.archivedAt,
          updatedAt: r.updatedAt,
          inUse: r.submissions[0] ? 'was submitted to a job' : null,
        },
      ]),
    );
  }
}
