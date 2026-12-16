import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import {
  RETENTION_CLASSES,
  RETENTION_DEFAULT_DAYS,
  RETENTION_MAX_DAYS,
  RETENTION_MIN_DAYS,
  isRetentionClass,
  retentionDaysError,
  type RetentionClass,
  type RetentionTrigger,
} from '@fa/shared';
import type { SessionUser } from '../auth/dto/session-user.response.js';
import { PaginationQuery, pageArgs } from '../common/pagination.query.js';
import { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type {
  RetentionPolicyResponse,
  RetentionPurgedResponse,
  RetentionRunPage,
} from './dto/retention.response.js';
import {
  APPEND_ONLY_RETENTION_CLASSES,
  RETENTION_BATCH,
  expiredWhere,
  purgeBatch,
} from './retention.sql.js';

type Caller = Pick<SessionUser, 'id' | 'agencyId'>;

/**
 * Data retention (T-869, F-136, D-207, D-208). Per agency (T-1500, D-780): each agency's Owner sets how many days each class of operational data is kept
 * (`retention_policies`; no row = the shipped default) and the hourly `RetentionRunner` deletes what is older. Only the
 * classes in `RETENTION_CLASSES` are ever deleted, and only by age; business records are archived and never reach here.
 *
 * Every purge that deletes rows writes a `retention_runs` row right after its last batch (the deletes run one short transaction per
 * batch, so the run row is a separate write), so a hard delete leaves who or what did it, how many and under which keep time. The Owner's "delete now" is the same code as the
 * job. Age is the database's `now()` (`retention.sql.ts`). `MIGRATION_OUTCOMES` (T-1060, D-560) is the one class that
 * clears a column of a row it keeps (`migration_runs.outcomes`) instead of deleting rows; its run row counts the runs cleared.
 */
@Injectable()
export class RetentionService {
  private readonly logger = new Logger(RetentionService.name);

  constructor(private readonly prisma: PrismaService) {}

  /** The keep time of every class, in `RETENTION_CLASSES` order, with what a purge would delete now. Bounded by the list, so not paged. */
  async list(
    caller: Pick<Caller, 'agencyId'>,
  ): Promise<RetentionPolicyResponse[]> {
    const agencyId = caller.agencyId;
    const policies = await this.prisma.retentionPolicy.findMany({
      where: { agencyId },
      select: {
        dataClass: true,
        days: true,
        updatedAt: true,
        updatedBy: { select: { name: true } },
      },
    });
    const byClass = new Map(policies.map((p) => [p.dataClass, p]));
    return Promise.all(
      RETENTION_CLASSES.map(async (dataClass) => {
        const policy = byClass.get(dataClass);
        const days = policy?.days ?? RETENTION_DEFAULT_DAYS[dataClass];
        const [expired, lastRun] = await Promise.all([
          this.countExpired(dataClass, days, agencyId),
          this.prisma.retentionRun.findFirst({
            where: { agencyId, dataClass },
            orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
            select: { createdAt: true, trigger: true, deleted: true },
          }),
        ]);
        return {
          dataClass,
          days,
          defaultDays: RETENTION_DEFAULT_DAYS[dataClass],
          minDays: RETENTION_MIN_DAYS[dataClass],
          maxDays: RETENTION_MAX_DAYS,
          expired,
          updatedAt: policy ? policy.updatedAt.toISOString() : null,
          updatedByName: policy?.updatedBy.name ?? null,
          lastRun: lastRun
            ? {
                at: lastRun.createdAt.toISOString(),
                trigger: lastRun.trigger,
                deleted: lastRun.deleted,
              }
            : null,
        };
      }),
    );
  }

  /** Purges that deleted rows, newest first. */
  async runs(
    caller: Pick<Caller, 'agencyId'>,
    query: PaginationQuery,
  ): Promise<RetentionRunPage> {
    const where = { agencyId: caller.agencyId };
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.retentionRun.findMany({
        where,
        orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
        select: {
          id: true,
          dataClass: true,
          trigger: true,
          days: true,
          deleted: true,
          createdAt: true,
          ranBy: { select: { name: true } },
        },
        ...pageArgs(query),
      }),
      this.prisma.retentionRun.count({ where }),
    ]);
    return {
      items: rows.map((r) => ({
        id: r.id,
        dataClass: r.dataClass,
        trigger: r.trigger,
        ranByName: r.ranBy?.name ?? null,
        days: r.days,
        deleted: r.deleted,
        createdAt: r.createdAt.toISOString(),
      })),
      total,
      page: query.page,
      pageSize: query.pageSize,
    };
  }

  /**
   * Owner only (the controller's `@Roles`). Sets the keep time of one class: 400 with a sentence outside its range, 404 for
   * an unknown class. The write and one `retention_policy_changes` row share a transaction under a per-class advisory lock,
   * so two writes at once keep a clean from/to chain; a write that leaves the value as it is writes nothing.
   */
  async setPolicy(
    caller: Caller,
    dataClass: string,
    days: unknown,
  ): Promise<RetentionPolicyResponse> {
    if (!isRetentionClass(dataClass)) {
      throw new NotFoundException('There is no such kind of data.');
    }
    const message = retentionDaysError(dataClass, days);
    if (message || typeof days !== 'number') {
      throw new BadRequestException(message ?? 'Choose how many days to keep.');
    }
    await this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`retention:${caller.agencyId}:${dataClass}`}))`;
      const current = await tx.retentionPolicy.findUnique({
        where: { agencyId_dataClass: { agencyId: caller.agencyId, dataClass } },
        select: { days: true },
      });
      const from = current?.days ?? RETENTION_DEFAULT_DAYS[dataClass];
      if (from === days) return;
      await tx.retentionPolicy.upsert({
        where: { agencyId_dataClass: { agencyId: caller.agencyId, dataClass } },
        create: {
          agencyId: caller.agencyId,
          dataClass,
          days,
          updatedById: caller.id,
        },
        update: { days, updatedById: caller.id },
      });
      await tx.retentionPolicyChange.create({
        data: {
          dataClass,
          fromDays: from,
          toDays: days,
          agencyId: caller.agencyId,
          changedById: caller.id,
        },
      });
    });
    const all = await this.list(caller);
    const saved = all.find((p) => p.dataClass === dataClass);
    if (!saved) throw new NotFoundException('There is no such kind of data.');
    return saved;
  }

  /**
   * Deletes every class's expired rows under its keep time. `MANUAL` (the Owner) writes a run row for each class even when
   * nothing was deleted, so the press is on record; `AUTO` writes one only when it deleted something. A class that fails
   * is logged and skipped, the rest still run.
   */
  async purge(
    trigger: RetentionTrigger,
    caller?: Caller,
  ): Promise<RetentionPurgedResponse[]> {
    const out: RetentionPurgedResponse[] = [];
    // The Owner's press purges their own agency; the hourly job (no caller) goes through every agency under its own keep times.
    const agencyIds = caller
      ? [caller.agencyId]
      : (
          await this.prisma.agency.findMany({
            select: { id: true },
            orderBy: { id: 'asc' },
          })
        ).map((agency) => agency.id);
    for (const agencyId of agencyIds) {
      for (const dataClass of RETENTION_CLASSES) {
        try {
          const deleted = await this.purgeClass(
            agencyId,
            dataClass,
            trigger,
            caller,
          );
          const total = out.find((entry) => entry.dataClass === dataClass);
          if (total) total.deleted += deleted;
          else out.push({ dataClass, deleted });
        } catch (error) {
          this.logger.error(
            `Purge of ${dataClass} failed: ${error instanceof Error ? error.name : 'unknown error'}`,
          );
          if (trigger === 'MANUAL') throw error;
        }
      }
    }
    return out;
  }

  private async purgeClass(
    agencyId: string,
    dataClass: RetentionClass,
    trigger: RetentionTrigger,
    caller: Caller | undefined,
  ): Promise<number> {
    // One short transaction per batch (Prisma's interactive transaction times out at 5 s, so a large backlog in one would roll back
    // and never finish). Each takes the same per-class lock as `setPolicy` and reads the keep time after it, so a raised value is
    // never overrun by a stale shorter one. The run row is written at the end with the total, or on a failure with what was deleted so far.
    let deleted = 0;
    let days = RETENTION_DEFAULT_DAYS[dataClass];
    const record = () =>
      this.prisma.retentionRun.create({
        data: {
          agencyId,
          dataClass,
          trigger,
          ranById: caller?.id ?? null,
          days,
          deleted,
        },
      });
    try {
      for (;;) {
        const n = await this.prisma.$transaction(async (tx) => {
          await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`retention:${agencyId}:${dataClass}`}))`;
          const policy = await tx.retentionPolicy.findUnique({
            where: { agencyId_dataClass: { agencyId, dataClass } },
            select: { days: true },
          });
          days = policy?.days ?? RETENTION_DEFAULT_DAYS[dataClass];
          if (APPEND_ONLY_RETENTION_CLASSES.includes(dataClass)) {
            await tx.$executeRaw`SELECT set_config('fa.audit_log_bypass', 'delete', true)`;
          }
          return tx.$executeRaw(purgeBatch(dataClass, days, agencyId));
        });
        deleted += n;
        if (n < RETENTION_BATCH) break;
      }
    } catch (error) {
      // Earlier batches are already committed: record what was deleted before the failure so those rows are never unaccounted for.
      if (deleted > 0) {
        try {
          await record();
        } catch {
          this.logger.error(
            `Run record for ${dataClass} could not be saved after a failed purge`,
          );
        }
      }
      throw error;
    }
    if (deleted > 0 || trigger === 'MANUAL') await record();
    return deleted;
  }

  private async countExpired(
    dataClass: RetentionClass,
    days: number,
    agencyId: string,
  ): Promise<number> {
    const { table, where } = expiredWhere(dataClass, days, agencyId);
    const rows = await this.prisma.$queryRaw<{ n: bigint }[]>(
      Prisma.sql`SELECT count(*) AS n FROM ${table} WHERE ${where}`,
    );
    return Number(rows[0]?.n ?? 0);
  }
}
