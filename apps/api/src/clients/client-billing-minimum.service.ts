import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  billingMinimumError,
  effectiveMinimum,
  ignoredMinimumNote,
  quarterlyMinimumError,
  NO_BILLING_MINIMUM,
  type BillingMinimum,
  type MinimumException,
} from '@fa/shared';
import type { SessionUser } from '../auth/dto/session-user.response.js';
import { clientScope } from '../common/data-scope.js';
import {
  fromDbDate,
  indiaDay,
  monthLabel,
  toDbDate,
} from '../common/date-only.js';
import { pageArgs, type PaginationQuery } from '../common/pagination.query.js';
import { isUniqueViolation } from '../common/prisma-errors.js';
import type { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type {
  AddMinimumExceptionDto,
  SetBillingMinimumDto,
} from './dto/billing-minimum.dto.js';
import type {
  BillingMinimumResponse,
  MinimumChangePage,
  MinimumExceptionPage,
  MinimumExceptionResponse,
} from './dto/billing-minimum.response.js';
import { FeeRevisionsService } from './fee-revisions.service.js';
import { CLIENT_NOT_FOUND, lockClient } from './lock-client.js';

type Caller = Pick<SessionUser, 'id' | 'role' | 'reportsToId' | 'agencyId'>;
type Db = Pick<
  Prisma.TransactionClient,
  'clientBillingMinimum' | 'clientBillingMinimumException'
>;

/** The date of figures with no start month: they apply to every month before the first dated step (D-1106). */
const UNDATED = '1970-01-01';

const WHO = { select: { id: true, name: true } } as const;
const EXCEPTION_NOT_FOUND =
  'This exception was not found, or it was already cancelled.';

/** What applies to one month: the standing figures, the live exception and the two combined (D-372, D-373). */
export interface MinimumForMonth {
  standing: BillingMinimum;
  /** The quarterly commitment in force that month (T-1150, D-1133); a WAIVED exception clears it. */
  quarterlyPaise: number | null;
  /** The live exception and why the Owner made it (shown in the staffing raise preview, T-1153). */
  exception: (MinimumException & { reason: string }) | null;
  effective: BillingMinimum;
}

/**
 * Minimum billing on a client (T-896, F-163, D-372 to D-374): a standing minimum monthly charge and head count
 * commitment (one row per client), plus per-month exceptions that waive or replace them. Reads follow `clientScope`
 * (Owner, Manager, Accounts by route); every write is Owner only, runs under `lockClient`, and writes one
 * `client_billing_minimum_changes` row in the same transaction. Nothing here prices a month: `applyBillingMinimum`
 * (`@fa/shared`) does, and `StaffingInvoicesService` and the staffing quote call `forMonth` for the figures.
 */
@Injectable()
export class ClientBillingMinimumService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly revisions: FeeRevisionsService,
  ) {}

  async get(
    caller: Caller,
    clientId: string,
    now: Date = new Date(),
  ): Promise<BillingMinimumResponse> {
    await this.visible(caller, clientId);
    const today = indiaDay(now);
    const monthFirst = `${today.slice(0, 7)}-01`;
    const select = {
      minMonthlyPaise: true,
      minHeadcount: true,
      minQuarterlyPaise: true,
      retainerPaise: true,
      effectiveFrom: true,
      updatedAt: true,
      updatedBy: WHO,
    } as const;
    const [row, later] = await Promise.all([
      this.prisma.clientBillingMinimum.findFirst({
        where: { clientId, effectiveFrom: { lte: toDbDate(monthFirst) } },
        orderBy: { effectiveFrom: 'desc' },
        select,
      }),
      this.prisma.clientBillingMinimum.findMany({
        where: { clientId, effectiveFrom: { gt: toDbDate(monthFirst) } },
        orderBy: { effectiveFrom: 'asc' },
        take: 12,
        select: {
          effectiveFrom: true,
          minMonthlyPaise: true,
          minHeadcount: true,
        },
      }),
    ]);
    const standing = row ?? NO_BILLING_MINIMUM;
    // The model may have changed since the figures were saved; say so rather than show figures that do nothing (D-374).
    const terms = await this.revisions.inForce(clientId, today);
    const warning = terms
      ? ignoredMinimumNote(terms.terms.model, standing)
      : null;
    const scheduled = later.map((l) => ({
      effectiveFrom: fromDbDate(l.effectiveFrom),
      minMonthlyPaise: l.minMonthlyPaise,
      minHeadcount: l.minHeadcount,
    }));
    if (!row) {
      return {
        ...NO_BILLING_MINIMUM,
        minQuarterlyPaise: null,
        retainerPaise: null,
        effectiveFrom: null,
        updatedAt: null,
        updatedBy: null,
        warning,
        later: scheduled,
      };
    }
    return {
      minMonthlyPaise: row.minMonthlyPaise,
      minHeadcount: row.minHeadcount,
      minQuarterlyPaise: row.minQuarterlyPaise,
      retainerPaise: row.retainerPaise,
      effectiveFrom:
        fromDbDate(row.effectiveFrom) === UNDATED
          ? null
          : fromDbDate(row.effectiveFrom),
      updatedAt: row.updatedAt.toISOString(),
      updatedBy: row.updatedBy,
      warning,
      later: scheduled,
    };
  }

  async set(
    caller: Caller,
    clientId: string,
    dto: SetBillingMinimumDto,
    now: Date = new Date(),
  ): Promise<BillingMinimumResponse> {
    const next: BillingMinimum = {
      minMonthlyPaise: dto.minMonthlyPaise ?? null,
      minHeadcount: dto.minHeadcount ?? null,
      retainerPaise: dto.retainerPaise ?? null,
    };
    const quarterly = dto.minQuarterlyPaise ?? null;
    const today = indiaDay(now);
    await this.prisma.$transaction(async (tx) => {
      await lockClient(tx, clientId);
      await this.assertInScope(caller, clientId, tx);
      // No start month: undated while the client has no dated step; once one exists the figures start this India month,
      // so they are never hidden behind a dated step already in force (D-1106).
      let from: string;
      if (dto.effectiveFrom) {
        from = `${dto.effectiveFrom}-01`;
      } else {
        const dated = await tx.clientBillingMinimum.findFirst({
          where: { clientId, effectiveFrom: { gt: toDbDate(UNDATED) } },
          select: { id: true },
        });
        from = dated ? `${today.slice(0, 7)}-01` : UNDATED;
      }
      const terms = await this.revisions.inForce(
        clientId,
        from === UNDATED || from < today ? today : from,
        tx,
      );
      const error = billingMinimumError(terms?.terms.model ?? null, next);
      if (error) throw new BadRequestException(error);
      if (quarterly !== null && terms) {
        const q = quarterlyMinimumError(terms.terms.model);
        if (q) throw new BadRequestException(q);
      }
      // What applies from that month today, so a step equal to it writes nothing.
      const before = await tx.clientBillingMinimum.findFirst({
        where: { clientId, effectiveFrom: { lte: toDbDate(from) } },
        orderBy: { effectiveFrom: 'desc' },
        select: {
          minMonthlyPaise: true,
          minHeadcount: true,
          minQuarterlyPaise: true,
          retainerPaise: true,
        },
      });
      const was = before ?? {
        ...NO_BILLING_MINIMUM,
        minQuarterlyPaise: null,
        retainerPaise: null,
      };
      if (
        was.minMonthlyPaise === next.minMonthlyPaise &&
        was.minHeadcount === next.minHeadcount &&
        was.minQuarterlyPaise === quarterly &&
        was.retainerPaise === next.retainerPaise
      ) {
        return;
      }
      if (from !== UNDATED) {
        // A step reaching into an invoiced month would make quotes differ from the invoice, which keeps its copied basis.
        const billed = await tx.invoice.findFirst({
          where: {
            clientId,
            kind: 'STAFFING',
            status: 'ISSUED',
            billingMonth: { gte: toDbDate(from) },
          },
          orderBy: { billingMonth: 'desc' },
          select: { number: true, billingMonth: true },
        });
        if (billed?.billingMonth) {
          throw new ConflictException(
            `${monthLabel(fromDbDate(billed.billingMonth).slice(0, 7))} is already invoiced (${billed.number}). Start the figures after the last invoiced month, or void that invoice first.`,
          );
        }
      }
      await tx.clientBillingMinimum.upsert({
        where: {
          clientId_effectiveFrom: { clientId, effectiveFrom: toDbDate(from) },
        },
        create: {
          clientId,
          effectiveFrom: toDbDate(from),
          ...next,
          minQuarterlyPaise: quarterly,
          updatedById: caller.id,
        },
        update: {
          ...next,
          minQuarterlyPaise: quarterly,
          updatedById: caller.id,
        },
      });
      await tx.clientBillingMinimumChange.create({
        data: {
          clientId,
          action: 'TERMS_SET',
          month: from === UNDATED ? null : toDbDate(from),
          fromMinMonthlyPaise: was.minMonthlyPaise,
          toMinMonthlyPaise: next.minMonthlyPaise,
          fromMinHeadcount: was.minHeadcount,
          toMinHeadcount: next.minHeadcount,
          fromMinQuarterlyPaise: was.minQuarterlyPaise,
          toMinQuarterlyPaise: quarterly,
          fromRetainerPaise: was.retainerPaise,
          toRetainerPaise: next.retainerPaise,
          changedById: caller.id,
        },
      });
    });
    return this.get(caller, clientId);
  }

  /** The figures for a month, unscoped: the caller applies its own scope first. A cancelled exception is ignored. */
  async forMonth(
    clientId: string,
    month: string,
    db: Db = this.prisma,
  ): Promise<MinimumForMonth> {
    const [row, ex] = await Promise.all([
      // The figures in force that month: the latest step starting on or before it (T-1151, D-1106).
      db.clientBillingMinimum.findFirst({
        where: { clientId, effectiveFrom: { lte: toDbDate(`${month}-01`) } },
        orderBy: { effectiveFrom: 'desc' },
        select: {
          minMonthlyPaise: true,
          minHeadcount: true,
          minQuarterlyPaise: true,
          retainerPaise: true,
        },
      }),
      db.clientBillingMinimumException.findFirst({
        where: { clientId, month: toDbDate(`${month}-01`), cancelledAt: null },
        select: {
          kind: true,
          minMonthlyPaise: true,
          minHeadcount: true,
          reason: true,
        },
      }),
    ]);
    const standing = row ?? NO_BILLING_MINIMUM;
    const exception: MinimumForMonth['exception'] = ex
      ? {
          kind: ex.kind,
          minMonthlyPaise: ex.minMonthlyPaise,
          minHeadcount: ex.minHeadcount,
          reason: ex.reason,
        }
      : null;
    return {
      standing: {
        minMonthlyPaise: standing.minMonthlyPaise,
        minHeadcount: standing.minHeadcount,
        retainerPaise: row?.retainerPaise ?? null,
      },
      quarterlyPaise:
        exception?.kind === 'WAIVED' ? null : (row?.minQuarterlyPaise ?? null),
      exception,
      effective: effectiveMinimum(standing, exception),
    };
  }

  async exceptions(
    caller: Caller,
    clientId: string,
    query: PaginationQuery,
    includeCancelled: boolean,
  ): Promise<MinimumExceptionPage> {
    await this.visible(caller, clientId);
    const where: Prisma.ClientBillingMinimumExceptionWhereInput = {
      clientId,
      ...(includeCancelled ? {} : { cancelledAt: null }),
    };
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.clientBillingMinimumException.findMany({
        where,
        select: {
          id: true,
          month: true,
          kind: true,
          minMonthlyPaise: true,
          minHeadcount: true,
          reason: true,
          createdAt: true,
          cancelledAt: true,
          cancelReason: true,
          createdBy: WHO,
        },
        orderBy: [{ month: 'desc' }, { createdAt: 'desc' }, { id: 'desc' }],
        ...pageArgs(query),
      }),
      this.prisma.clientBillingMinimumException.count({ where }),
    ]);
    return {
      items: rows.map((r) => ({
        ...r,
        month: fromDbDate(r.month),
        createdAt: r.createdAt.toISOString(),
        cancelledAt: r.cancelledAt?.toISOString() ?? null,
      })),
      total,
      page: query.page,
      pageSize: query.pageSize,
    };
  }

  async addException(
    caller: Caller,
    clientId: string,
    dto: AddMinimumExceptionDto,
  ): Promise<MinimumExceptionResponse> {
    try {
      const id = await this.prisma.$transaction((tx) =>
        this.createExceptionIn(tx, caller, clientId, dto),
      );
      return this.readException(id);
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw new ConflictException(
          `${monthLabel(dto.month)} already has an exception. Cancel it first to add another.`,
        );
      }
      throw error;
    }
  }

  /** Checks an exception's figures against its kind (also used for a Manager's request, T-1152): no writes. */
  checkExceptionShape(dto: AddMinimumExceptionDto): BillingMinimum {
    const figures: BillingMinimum = {
      minMonthlyPaise: dto.minMonthlyPaise ?? null,
      minHeadcount: dto.minHeadcount ?? null,
    };
    if (dto.kind === 'WAIVED') {
      if (figures.minMonthlyPaise !== null || figures.minHeadcount !== null) {
        throw new BadRequestException('A waiver takes no figures.');
      }
    } else if (
      figures.minMonthlyPaise === null &&
      figures.minHeadcount === null
    ) {
      throw new BadRequestException(
        'Give the minimum monthly charge or the head count to use that month.',
      );
    }
    return figures;
  }

  /** The fee-model check and the invoiced-month check an exception needs, shared by an Owner's add, a Manager's request and an approval. */
  async assertModelAndMonthOpenIn(
    tx: Prisma.TransactionClient,
    clientId: string,
    month: string,
    figures: BillingMinimum,
  ): Promise<void> {
    const monthFirst = `${month}-01`;
    const label = monthLabel(month);
    const terms = await this.revisions.inForce(clientId, monthFirst, tx);
    const error = billingMinimumError(terms?.terms.model ?? null, figures);
    if (error) throw new BadRequestException(error);
    const billed = await tx.invoice.findFirst({
      where: {
        clientId,
        kind: 'STAFFING',
        status: 'ISSUED',
        billingMonth: toDbDate(monthFirst),
      },
      select: { number: true },
    });
    if (billed) {
      throw new ConflictException(
        `${label} is already invoiced (${billed.number}). Void that invoice first, or the exception would change nothing.`,
      );
    }
  }

  /**
   * Makes the month's exception inside the caller's transaction (the Owner's own add and the approval of a Manager's
   * request, T-1152): lock, scope, model check, invoiced month, one live exception, row and change row. Returns its id.
   */
  async createExceptionIn(
    tx: Prisma.TransactionClient,
    caller: Caller,
    clientId: string,
    dto: AddMinimumExceptionDto,
    noteFrom?: string,
  ): Promise<string> {
    const figures = this.checkExceptionShape(dto);
    const monthFirst = `${dto.month}-01`;
    const label = monthLabel(dto.month);
    await lockClient(tx, clientId);
    await this.assertInScope(caller, clientId, tx);
    await this.assertModelAndMonthOpenIn(tx, clientId, dto.month, figures);
    const live = await tx.clientBillingMinimumException.findFirst({
      where: { clientId, month: toDbDate(monthFirst), cancelledAt: null },
      select: { id: true },
    });
    if (live) {
      throw new ConflictException(
        `${label} already has an exception. Cancel it first to add another.`,
      );
    }
    const created = await tx.clientBillingMinimumException.create({
      data: {
        clientId,
        month: toDbDate(monthFirst),
        kind: dto.kind,
        ...figures,
        reason: dto.reason,
        createdById: caller.id,
      },
      select: { id: true },
    });
    await tx.clientBillingMinimumChange.create({
      data: {
        clientId,
        action: 'EXCEPTION_ADDED',
        month: toDbDate(monthFirst),
        toMinMonthlyPaise: figures.minMonthlyPaise,
        toMinHeadcount: figures.minHeadcount,
        note: `${dto.kind === 'WAIVED' ? 'Waived' : 'Different figures'}: ${dto.reason}${noteFrom ? ` (${noteFrom})` : ''}`,
        changedById: caller.id,
      },
    });
    return created.id;
  }

  async cancelException(
    caller: Caller,
    clientId: string,
    id: string,
    reason: string,
  ): Promise<MinimumExceptionResponse> {
    await this.prisma.$transaction(async (tx) => {
      await lockClient(tx, clientId);
      await this.assertInScope(caller, clientId, tx);
      const row = await tx.clientBillingMinimumException.findFirst({
        where: { id, clientId },
        select: { month: true, minMonthlyPaise: true, minHeadcount: true },
      });
      if (!row) throw new NotFoundException(EXCEPTION_NOT_FOUND);
      const done = await tx.clientBillingMinimumException.updateMany({
        where: { id, clientId, cancelledAt: null },
        data: {
          cancelledAt: new Date(),
          cancelledById: caller.id,
          cancelReason: reason,
        },
      });
      if (done.count === 0) throw new NotFoundException(EXCEPTION_NOT_FOUND);
      await tx.clientBillingMinimumChange.create({
        data: {
          clientId,
          action: 'EXCEPTION_CANCELLED',
          month: row.month,
          fromMinMonthlyPaise: row.minMonthlyPaise,
          fromMinHeadcount: row.minHeadcount,
          note: reason,
          changedById: caller.id,
        },
      });
    });
    return this.readException(id);
  }

  async changes(
    caller: Caller,
    clientId: string,
    query: PaginationQuery,
  ): Promise<MinimumChangePage> {
    await this.visible(caller, clientId);
    const where: Prisma.ClientBillingMinimumChangeWhereInput = { clientId };
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.clientBillingMinimumChange.findMany({
        where,
        select: {
          id: true,
          action: true,
          month: true,
          fromMinMonthlyPaise: true,
          toMinMonthlyPaise: true,
          fromMinHeadcount: true,
          toMinHeadcount: true,
          fromMinQuarterlyPaise: true,
          toMinQuarterlyPaise: true,
          fromRetainerPaise: true,
          toRetainerPaise: true,
          note: true,
          createdAt: true,
          changedBy: WHO,
        },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        ...pageArgs(query),
      }),
      this.prisma.clientBillingMinimumChange.count({ where }),
    ]);
    return {
      items: rows.map((r) => ({
        ...r,
        month: r.month ? fromDbDate(r.month) : null,
        createdAt: r.createdAt.toISOString(),
      })),
      total,
      page: query.page,
      pageSize: query.pageSize,
    };
  }

  private async readException(id: string): Promise<MinimumExceptionResponse> {
    const r = await this.prisma.clientBillingMinimumException.findUniqueOrThrow(
      {
        where: { id },
        select: {
          id: true,
          month: true,
          kind: true,
          minMonthlyPaise: true,
          minHeadcount: true,
          reason: true,
          createdAt: true,
          cancelledAt: true,
          cancelReason: true,
          createdBy: WHO,
        },
      },
    );
    return {
      ...r,
      month: fromDbDate(r.month),
      createdAt: r.createdAt.toISOString(),
      cancelledAt: r.cancelledAt?.toISOString() ?? null,
    };
  }

  async visible(caller: Caller, clientId: string): Promise<void> {
    await this.assertInScope(caller, clientId, this.prisma);
  }

  async assertInScope(
    caller: Caller,
    clientId: string,
    db: Pick<Prisma.TransactionClient, 'client'>,
  ): Promise<void> {
    const row = await db.client.findFirst({
      where: { AND: [{ id: clientId }, clientScope(caller)] },
      select: { id: true },
    });
    if (!row) throw new NotFoundException(CLIENT_NOT_FOUND);
  }
}
