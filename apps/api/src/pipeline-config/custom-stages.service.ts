import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import {
  CUSTOM_STAGE_IN_USE,
  CUSTOM_STAGES_MAX,
  STAGES,
  type Stage,
} from '@fa/shared';
import type { SessionUser } from '../auth/dto/session-user.response.js';
import { isUniqueViolation } from '../common/prisma-errors.js';
import type { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type {
  CreateCustomStageDto,
  RenameCustomStageDto,
} from './dto/custom-stage.dto.js';
import type {
  CustomStageListResponse,
  CustomStageResponse,
} from './dto/custom-stage.response.js';

const SELECT = {
  id: true,
  kind: true,
  label: true,
  position: true,
} satisfies Prisma.PipelineCustomStageSelect;

type StageRow = Prisma.PipelineCustomStageGetPayload<{ select: typeof SELECT }>;
type ChangeAction = 'CREATED' | 'RENAMED' | 'REORDERED' | 'ARCHIVED';
type Caller = Pick<SessionUser, 'id' | 'agencyId'>;

export const CUSTOM_STAGE_NOT_FOUND = 'This custom stage was not found.';
export const CUSTOM_STAGE_DUPLICATE =
  'This stage already has a custom stage with this name.';
export const CUSTOM_STAGE_SAME_NAME = 'The custom stage already has this name.';
export const CUSTOM_STAGE_REORDER_MISMATCH =
  'List every live custom stage of this stage, each once.';
export const CUSTOM_STAGES_FULL = `You can have at most ${CUSTOM_STAGES_MAX} custom stages. Archive one you no longer use first.`;

/** The 409 sentence of an archive refused while candidates sit in the custom stage. */
export function customStageInUse(count: number): string {
  return count === 1
    ? 'One candidate is still in this stage. Move them out before you archive it.'
    : `${count} candidates are still in this stage. Move them out before you archive it.`;
}

/** What the trail keeps of a custom stage: its name, kind, order and archive time. */
function snapshot(
  row: StageRow & { archivedAt?: Date | null },
): Prisma.InputJsonObject {
  return {
    kind: row.kind,
    label: row.label,
    position: row.position,
    archivedAt: row.archivedAt ? row.archivedAt.toISOString() : null,
  };
}

/** `STAGES` order, then position, then name: the order of the Settings list and the board. */
export function sortCustomStages<
  T extends { kind: Stage; position: number; label: string },
>(rows: readonly T[]): T[] {
  return [...rows].sort(
    (a, b) =>
      STAGES.indexOf(a.kind) - STAGES.indexOf(b.kind) ||
      a.position - b.position ||
      a.label.localeCompare(b.label),
  );
}

/**
 * The agency's own board columns inside the fixed stages (T-2456, D-22456). Every staff role reads them (the board and
 * the move dialog); the Owner adds, renames, orders and archives (the controller's roles). One set per agency, the
 * caller's own. Every write leaves one `pipeline_custom_stage_changes` row in its transaction (per moved stage for a
 * reorder).
 */
@Injectable()
export class CustomStagesService {
  constructor(private readonly prisma: PrismaService) {}

  /** Live custom stages, bounded by the cap (so one page is all of them). */
  async list(caller: Caller): Promise<CustomStageListResponse> {
    const rows = await this.prisma.pipelineCustomStage.findMany({
      where: { agencyId: caller.agencyId, archivedAt: null },
      select: SELECT,
      orderBy: [{ position: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }],
      take: CUSTOM_STAGES_MAX,
    });
    return { items: sortCustomStages(rows) };
  }

  /** Adds a custom stage at the end of its kind. 422 at the cap, 409 for a name the kind already has. */
  async create(
    caller: Caller,
    dto: CreateCustomStageDto,
  ): Promise<CustomStageResponse> {
    try {
      return await this.prisma.$transaction(async (tx) => {
        // One writer per agency: the count and the insert are one unit.
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`pipeline_custom_stages:${caller.agencyId}`}))`;
        const live = await tx.pipelineCustomStage.count({
          where: { agencyId: caller.agencyId, archivedAt: null },
        });
        if (live >= CUSTOM_STAGES_MAX)
          throw new UnprocessableEntityException(CUSTOM_STAGES_FULL);
        await this.assertLabelFree(tx, caller.agencyId, dto.kind, dto.label);
        const { _max } = await tx.pipelineCustomStage.aggregate({
          where: {
            agencyId: caller.agencyId,
            kind: dto.kind,
            archivedAt: null,
          },
          _max: { position: true },
        });
        const created = await tx.pipelineCustomStage.create({
          data: {
            agencyId: caller.agencyId,
            kind: dto.kind,
            label: dto.label,
            position: (_max.position ?? -1) + 1,
            createdById: caller.id,
            updatedById: caller.id,
          },
          select: SELECT,
        });
        await this.logChange(tx, caller, created.id, 'CREATED', null, created);
        return created;
      });
    } catch (error) {
      if (isUniqueViolation(error))
        throw new ConflictException(CUSTOM_STAGE_DUPLICATE);
      throw error;
    }
  }

  /** Renames a live custom stage. 404 outside the agency or archived; 409 for a name its kind already has. */
  async rename(
    caller: Caller,
    id: string,
    dto: RenameCustomStageDto,
  ): Promise<CustomStageResponse> {
    try {
      return await this.prisma.$transaction(async (tx) => {
        const current = await tx.pipelineCustomStage.findFirst({
          where: { id, agencyId: caller.agencyId, archivedAt: null },
          select: SELECT,
        });
        if (!current) throw new NotFoundException(CUSTOM_STAGE_NOT_FOUND);
        if (current.label === dto.label)
          throw new BadRequestException(CUSTOM_STAGE_SAME_NAME);
        await this.assertLabelFree(
          tx,
          caller.agencyId,
          current.kind,
          dto.label,
          id,
        );
        const updated = await tx.pipelineCustomStage.update({
          where: { id },
          data: { label: dto.label, updatedById: caller.id },
          select: SELECT,
        });
        await this.logChange(tx, caller, id, 'RENAMED', current, updated);
        return updated;
      });
    } catch (error) {
      if (isUniqueViolation(error))
        throw new ConflictException(CUSTOM_STAGE_DUPLICATE);
      throw error;
    }
  }

  /**
   * Sets the order of one kind's live custom stages: `ids` names every one of them exactly once (400 otherwise,
   * including an id of another kind or agency). Returns the whole list in the new order.
   */
  async reorder(
    caller: Caller,
    kind: Stage,
    ids: string[],
  ): Promise<CustomStageListResponse> {
    await this.prisma.$transaction(async (tx) => {
      const live = await tx.pipelineCustomStage.findMany({
        where: { agencyId: caller.agencyId, kind, archivedAt: null },
        select: SELECT,
        take: CUSTOM_STAGES_MAX,
      });
      const before = new Map(live.map((r) => [r.id, r]));
      if (
        new Set(ids).size !== ids.length ||
        ids.length !== before.size ||
        ids.some((id) => !before.has(id))
      )
        throw new BadRequestException(CUSTOM_STAGE_REORDER_MISMATCH);
      for (const [index, id] of ids.entries()) {
        const was = before.get(id);
        if (!was || was.position === index) continue;
        await tx.pipelineCustomStage.updateMany({
          where: { id, agencyId: caller.agencyId, kind, archivedAt: null },
          data: { position: index, updatedById: caller.id },
        });
        await this.logChange(tx, caller, id, 'REORDERED', was, {
          ...was,
          position: index,
        });
      }
    });
    return this.list(caller);
  }

  /**
   * Archives a custom stage: it leaves the board and the move dialog; the stage log keeps its name. Refused with 409
   * `CUSTOM_STAGE_IN_USE` while any submission that is not archived sits in it (the row is locked first, so a move into
   * it waits for the archive and then finds it archived). 404 outside the agency or already archived.
   */
  async archive(caller: Caller, id: string): Promise<CustomStageResponse> {
    return this.prisma.$transaction(async (tx) => {
      const locked = await tx.$queryRaw<{ id: string }[]>`
        SELECT "id" FROM "pipeline_custom_stages"
        WHERE "id" = ${id} AND "agencyId" = ${caller.agencyId} AND "archivedAt" IS NULL
        FOR UPDATE`;
      if (locked.length === 0)
        throw new NotFoundException(CUSTOM_STAGE_NOT_FOUND);
      const inUse = await tx.submission.count({
        where: { customStageId: id, archivedAt: null },
      });
      if (inUse > 0)
        throw new ConflictException({
          statusCode: 409,
          error: 'Conflict',
          code: CUSTOM_STAGE_IN_USE,
          message: customStageInUse(inUse),
        });
      const archivedAt = new Date();
      const row = await tx.pipelineCustomStage.update({
        where: { id },
        data: { archivedAt, updatedById: caller.id },
        select: SELECT,
      });
      await this.logChange(
        tx,
        caller,
        id,
        'ARCHIVED',
        { ...row, archivedAt: null },
        { ...row, archivedAt },
      );
      return row;
    });
  }

  /** One trail row, in the caller's transaction: who from the session, the agency the caller's. */
  private async logChange(
    tx: Pick<Prisma.TransactionClient, 'pipelineCustomStageChange'>,
    caller: Caller,
    customStageId: string,
    action: ChangeAction,
    from: (StageRow & { archivedAt?: Date | null }) | null,
    to: StageRow & { archivedAt?: Date | null },
  ): Promise<void> {
    await tx.pipelineCustomStageChange.create({
      data: {
        agencyId: caller.agencyId,
        customStageId,
        changedById: caller.id,
        action,
        fromSnapshot: from ? snapshot(from) : undefined,
        toSnapshot: snapshot(to),
      },
    });
  }

  /** The partial unique index is case-sensitive; this also refuses a name that differs only in case. */
  private async assertLabelFree(
    db: Pick<Prisma.TransactionClient, 'pipelineCustomStage'>,
    agencyId: string,
    kind: Stage,
    label: string,
    exceptId?: string,
  ): Promise<void> {
    const clash = await db.pipelineCustomStage.findFirst({
      where: {
        agencyId,
        kind,
        archivedAt: null,
        label: { equals: label, mode: 'insensitive' },
        ...(exceptId ? { id: { not: exceptId } } : {}),
      },
      select: { id: true },
    });
    if (clash) throw new ConflictException(CUSTOM_STAGE_DUPLICATE);
  }
}
