import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  STAFFING_EXTRA_KINDS,
  staffingExtraMarkup,
  staffingExtraTreatmentError,
  type StaffingExtraAction,
  type StaffingExtraKind,
} from '@fa/shared';
import type { SessionUser } from '../auth/dto/session-user.response.js';
import { CLIENT_NOT_FOUND, lockClient } from '../clients/lock-client.js';
import { clientScope } from '../common/data-scope.js';
import { fromDbDate, indiaDay, toDbDate } from '../common/date-only.js';
import { pageArgs } from '../common/pagination.query.js';
import { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type {
  ApproveStaffingExtraDto,
  ListStaffingExtrasQuery,
  RecordStaffingExtraDto,
  SetExtraDefaultDto,
} from './dto/staffing-extra.dto.js';
import type {
  ExtraDefaultList,
  ExtraDefaultResponse,
  StaffingExtraChangePage,
  StaffingExtraPage,
  StaffingExtraResponse,
} from './dto/staffing-extra.response.js';
import { closingInvoice, personSiteInvoice } from './month-invoiced.js';
import { PaginationQuery } from '../common/pagination.query.js';

type Caller = Pick<SessionUser, 'id' | 'role' | 'reportsToId' | 'agencyId'>;

const WHO = { select: { id: true, name: true } } as const;
const NOT_FOUND = 'This amount was not found.';

const SELECT = {
  id: true,
  month: true,
  kind: true,
  description: true,
  employee: WHO,
  costPaise: true,
  treatment: true,
  markupBasisPoints: true,
  pureAgent: true,
  status: true,
  approverName: true,
  approvedOn: true,
  approvalNote: true,
  cancelledAt: true,
  cancelReason: true,
  invoice: { select: { id: true, number: true } },
  createdBy: WHO,
  createdAt: true,
} satisfies Prisma.StaffingExtraSelect;

type Row = Prisma.StaffingExtraGetPayload<{ select: typeof SELECT }>;

/** The invoice that bills it counts only while live; a voided invoice releases the amount (D-387), so `invoice` is null then. */
export function toExtraResponse(row: Row): StaffingExtraResponse {
  const markupPaise = staffingExtraMarkup(row.costPaise, row);
  return {
    ...row,
    month: fromDbDate(row.month),
    markupPaise,
    billedPaise: row.costPaise + markupPaise,
    approvedOn: row.approvedOn ? fromDbDate(row.approvedOn) : null,
    cancelledAt: row.cancelledAt?.toISOString() ?? null,
    createdAt: row.createdAt.toISOString(),
  };
}

/**
 * Overtime, incentives and reimbursements billed to a staffing client (T-906, F-173, D-387 to D-389). Reads follow
 * `clientScope` (the routes allow Owner, Manager, Accounts); every write is Owner or Accounts, runs under `lockClient`
 * (the lock the staffing raise takes) and writes a `staffing_extra_changes` row in the same transaction. Billing itself
 * is `StaffingInvoicesService`, which reads `billable` and marks the amounts billed in the invoice transaction.
 */
@Injectable()
export class StaffingExtrasService {
  constructor(private readonly prisma: PrismaService) {}

  async list(
    caller: Caller,
    clientId: string,
    query: ListStaffingExtrasQuery,
  ): Promise<StaffingExtraPage> {
    await this.assertInScope(caller, clientId, this.prisma);
    const where: Prisma.StaffingExtraWhereInput = {
      clientId,
      ...(query.month ? { month: toDbDate(`${query.month}-01`) } : {}),
      ...(query.status ? { status: query.status } : {}),
    };
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.staffingExtra.findMany({
        where,
        select: SELECT,
        orderBy: [{ month: 'desc' }, { createdAt: 'desc' }, { id: 'desc' }],
        ...pageArgs(query),
      }),
      this.prisma.staffingExtra.count({ where }),
    ]);
    return {
      items: rows.map(toExtraResponse),
      total,
      page: query.page,
      pageSize: query.pageSize,
    };
  }

  async changes(
    caller: Caller,
    clientId: string,
    query: PaginationQuery,
  ): Promise<StaffingExtraChangePage> {
    await this.assertInScope(caller, clientId, this.prisma);
    const where = { clientId };
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.staffingExtraChange.findMany({
        where,
        select: {
          id: true,
          extraId: true,
          action: true,
          note: true,
          createdAt: true,
          changedBy: WHO,
        },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        ...pageArgs(query),
      }),
      this.prisma.staffingExtraChange.count({ where }),
    ]);
    return {
      items: rows.map((r) => ({ ...r, createdAt: r.createdAt.toISOString() })),
      total,
      page: query.page,
      pageSize: query.pageSize,
    };
  }

  /**
   * What the record form starts from, per kind (T-1201, D-964). Only a start: `record` still takes the treatment from the
   * request and never reads this, so changing a default never changes an amount or a raised invoice.
   */
  async defaults(caller: Caller, clientId: string): Promise<ExtraDefaultList> {
    await this.assertInScope(caller, clientId, this.prisma);
    const rows = await this.prisma.clientExtraDefault.findMany({
      where: { clientId },
      select: { kind: true, treatment: true, markupBasisPoints: true },
      orderBy: { kind: 'asc' },
      take: STAFFING_EXTRA_KINDS.length,
    });
    return { items: rows };
  }

  async setDefault(
    caller: Caller,
    clientId: string,
    dto: SetExtraDefaultDto,
  ): Promise<ExtraDefaultResponse> {
    const markupBasisPoints = dto.markupBasisPoints ?? null;
    const error = staffingExtraTreatmentError({
      treatment: dto.treatment,
      markupBasisPoints,
    });
    if (error) throw new BadRequestException(error);
    return this.prisma.$transaction(async (tx) => {
      await lockClient(tx, clientId);
      await this.assertInScope(caller, clientId, tx);
      return tx.clientExtraDefault.upsert({
        where: { clientId_kind: { clientId, kind: dto.kind } },
        create: {
          clientId,
          kind: dto.kind,
          treatment: dto.treatment,
          markupBasisPoints,
        },
        update: { treatment: dto.treatment, markupBasisPoints },
        select: { kind: true, treatment: true, markupBasisPoints: true },
      });
    });
  }

  /** Back to the shipped start for the kind. Nothing else changes. */
  async clearDefault(
    caller: Caller,
    clientId: string,
    kind: StaffingExtraKind,
  ): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      await lockClient(tx, clientId);
      await this.assertInScope(caller, clientId, tx);
      await tx.clientExtraDefault.deleteMany({ where: { clientId, kind } });
    });
  }

  async record(
    caller: Caller,
    clientId: string,
    dto: RecordStaffingExtraDto,
    now: Date = new Date(),
  ): Promise<StaffingExtraResponse> {
    const markupBasisPoints = dto.markupBasisPoints ?? null;
    const error = staffingExtraTreatmentError({
      treatment: dto.treatment,
      markupBasisPoints,
    });
    if (error) throw new BadRequestException(error);
    // A pure agent passes on what it paid, so only a reimbursement at cost can be one (D-1135).
    const pureAgent = dto.pureAgent ?? false;
    if (pureAgent && (dto.kind !== 'REIMBURSEMENT' || dto.treatment !== 'PASS_THROUGH')) {
      throw new BadRequestException(
        'Only a reimbursement billed at cost can be billed as a pure agent, without GST.',
      );
    }
    if (dto.month > indiaDay(now).slice(0, 7)) {
      throw new BadRequestException(
        "A month that has not started can't be billed.",
      );
    }
    const id = await this.prisma.$transaction(async (tx) => {
      await lockClient(tx, clientId);
      await this.assertInScope(caller, clientId, tx);
      if (dto.employeeId) {
        const deployed = await tx.employeeDeployment.findFirst({
          where: { clientId, userId: dto.employeeId },
          select: { id: true },
        });
        if (!deployed) {
          throw new BadRequestException(
            'That person is not deployed at this client.',
          );
        }
      }
      const created = await tx.staffingExtra.create({
        data: {
          clientId,
          month: toDbDate(`${dto.month}-01`),
          kind: dto.kind,
          description: dto.description,
          employeeId: dto.employeeId ?? null,
          costPaise: dto.costPaise,
          treatment: dto.treatment,
          markupBasisPoints,
          pureAgent,
          createdById: caller.id,
        },
        select: { id: true },
      });
      await this.log(tx, created.id, clientId, 'RECORDED', null, caller.id);
      return created.id;
    });
    return this.read(id);
  }

  async approve(
    caller: Caller,
    clientId: string,
    id: string,
    dto: ApproveStaffingExtraDto,
    now: Date = new Date(),
  ): Promise<StaffingExtraResponse> {
    if (dto.approvedOn > indiaDay(now)) {
      throw new BadRequestException(
        'The approval date can not be in the future.',
      );
    }
    await this.prisma.$transaction(async (tx) => {
      await lockClient(tx, clientId);
      await this.assertInScope(caller, clientId, tx);
      const row = await tx.staffingExtra.findFirst({
        where: { id, clientId },
        select: { month: true, employeeId: true },
      });
      if (!row) throw new NotFoundException(NOT_FOUND);
      const monthFirst = fromDbDate(row.month);
      if (dto.approvedOn < monthFirst) {
        throw new BadRequestException(
          `The client can not have approved it before ${monthFirst.slice(0, 7)}, the month it is for.`,
        );
      }
      // A month fully invoiced takes no new amount: it could only be billed by voiding an invoice (D-387). While another
      // site is still to be invoiced the amount waits for it (T-1271).
      const invoiced = await closingInvoice(
        tx,
        clientId,
        row.month,
        monthFirst.slice(0, 7),
      );
      if (invoiced) {
        throw new ConflictException(
          `Staffing invoice ${invoiced.number} covers that month, and every site is invoiced. Void it first to bill this amount with the rest.`,
        );
      }
      // A person's amount can only be billed on their own site's invoice (D-406): once that site has one, it is stranded.
      const siteInvoice = row.employeeId
        ? await personSiteInvoice(
            tx,
            clientId,
            row.month,
            monthFirst.slice(0, 7),
            row.employeeId,
          )
        : null;
      if (siteInvoice) {
        throw new ConflictException(
          `Staffing invoice ${siteInvoice.number} already bills that person's site for the month. Void it first to bill this amount with the rest.`,
        );
      }
      const done = await tx.staffingExtra.updateMany({
        where: { id, clientId, status: 'PENDING' },
        data: {
          status: 'CLIENT_APPROVED',
          approverName: dto.approverName,
          approvedOn: toDbDate(dto.approvedOn),
          approvalNote: dto.note,
          approvedAt: now,
          approvedById: caller.id,
        },
      });
      if (done.count === 0) await this.refuse(tx, id, clientId, 'approved');
      await this.log(
        tx,
        id,
        clientId,
        'CLIENT_APPROVED',
        `${dto.approverName}: ${dto.note}`,
        caller.id,
      );
    });
    return this.read(id);
  }

  async cancel(
    caller: Caller,
    clientId: string,
    id: string,
    reason: string,
    now: Date = new Date(),
  ): Promise<StaffingExtraResponse> {
    await this.prisma.$transaction(async (tx) => {
      await lockClient(tx, clientId);
      await this.assertInScope(caller, clientId, tx);
      const done = await tx.staffingExtra.updateMany({
        where: {
          id,
          clientId,
          status: { in: ['PENDING', 'CLIENT_APPROVED'] },
          invoiceId: null,
        },
        data: {
          status: 'CANCELLED',
          cancelledAt: now,
          cancelledById: caller.id,
          cancelReason: reason,
        },
      });
      if (done.count === 0) await this.refuse(tx, id, clientId, 'cancelled');
      await this.log(tx, id, clientId, 'CANCELLED', reason, caller.id);
    });
    return this.read(id);
  }

  /** 404 when the amount is not this client's, else 409 with why the step is not allowed now. */
  private async refuse(
    tx: Prisma.TransactionClient,
    id: string,
    clientId: string,
    step: 'approved' | 'cancelled',
  ): Promise<never> {
    const row = await tx.staffingExtra.findFirst({
      where: { id, clientId },
      select: { status: true, invoice: { select: { number: true } } },
    });
    if (!row) throw new NotFoundException(NOT_FOUND);
    if (row.invoice) {
      throw new ConflictException(
        `It is billed on invoice ${row.invoice.number}. Void that invoice first.`,
      );
    }
    throw new ConflictException(
      row.status === 'CANCELLED'
        ? 'It was cancelled already.'
        : `It can not be ${step} now: it is ${row.status === 'PENDING' ? 'waiting for the client' : 'already approved'}.`,
    );
  }

  /** The amounts an invoice for `month` may bill: client approved, not billed, for that month. Unscoped (the caller scoped the client). */
  billable(
    clientId: string,
    month: string,
    db: Pick<Prisma.TransactionClient, 'staffingExtra'> = this.prisma,
    take?: number,
    ids?: string[],
  ) {
    return db.staffingExtra.findMany({
      where: {
        clientId,
        month: toDbDate(`${month}-01`),
        status: 'CLIENT_APPROVED',
        invoiceId: null,
        ...(ids ? { id: { in: ids } } : {}),
      },
      select: {
        id: true,
        kind: true,
        description: true,
        costPaise: true,
        treatment: true,
        markupBasisPoints: true,
        pureAgent: true,
        employeeId: true,
        employee: { select: { name: true } },
      },
      orderBy: [{ kind: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }],
      take,
    });
  }

  log(
    tx: Prisma.TransactionClient,
    extraId: string,
    clientId: string,
    action: StaffingExtraAction,
    note: string | null,
    changedById: string,
  ) {
    return tx.staffingExtraChange.create({
      data: { extraId, clientId, action, note, changedById },
      select: { id: true },
    });
  }

  private async read(id: string): Promise<StaffingExtraResponse> {
    return toExtraResponse(
      await this.prisma.staffingExtra.findUniqueOrThrow({
        where: { id },
        select: SELECT,
      }),
    );
  }

  private async assertInScope(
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
