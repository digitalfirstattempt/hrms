import { inAgency } from '../common/agency.js';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { INVOICE_DRAFT_EDITABLE, type InvoiceDraftStatus } from '@fa/shared';
import type { SessionUser } from '../auth/dto/session-user.response.js';
import { createNotifications } from '../common/create-notifications.js';
import { invoiceDraftScope } from '../common/data-scope.js';
import { fromDbDate, toDbDate } from '../common/date-only.js';
import { pageArgs, type PaginationQuery } from '../common/pagination.query.js';
import { READ_TRANSACTION } from '../common/transaction-options.js';
import type { Prisma } from '../generated/prisma/client.js';
import { InvoicesService } from '../invoices/invoices.service.js';
import { StaffingInvoicesService } from '../invoices/staffing-invoices.service.js';
import type { StaffingInvoiceDto } from '../invoices/dto/staffing-invoice.dto.js';
import type { InvoiceResponse } from '../invoices/dto/invoice.response.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type { CreateInvoiceDraftDto } from './dto/create-invoice-draft.dto.js';
import type { CreateStaffingInvoiceDraftDto } from './dto/create-staffing-invoice-draft.dto.js';
import type {
  ApproveInvoiceDraftDto,
  RejectInvoiceDraftDto,
} from './dto/decide-invoice-draft.dto.js';
import type {
  InvoiceDraftChangePage,
  InvoiceDraftPage,
  InvoiceDraftResponse,
} from './dto/invoice-draft.response.js';
import type { IssueInvoiceDraftDto } from './dto/issue-invoice-draft.dto.js';
import type { ListInvoiceDraftsQuery } from './dto/list-invoice-drafts.query.js';
import type { UpdateInvoiceDraftDto } from './dto/update-invoice-draft.dto.js';

type Caller = Pick<
  SessionUser,
  'id' | 'role' | 'name' | 'agencyId' | 'reportsToId'
>;

const SELF_APPROVAL =
  'You cannot approve an invoice draft you submitted yourself.';
const NOT_FOUND = 'This invoice draft was not found.';

const WHO = { select: { id: true, name: true } } as const;

const SELECT = {
  id: true,
  code: true,
  clientId: true,
  joiningIds: true,
  submissionIds: true,
  kind: true,
  billingMonth: true,
  site: true,
  adjustments: true,
  extraIds: true,
  invoiceDate: true,
  dueDate: true,
  notes: true,
  status: true,
  createdAt: true,
  submittedAt: true,
  decisionNote: true,
  decidedAt: true,
  client: { select: { name: true } },
  createdBy: WHO,
  submittedBy: WHO,
  decidedBy: WHO,
  invoice: { select: { id: true, number: true } },
} satisfies Prisma.InvoiceDraftSelect;

type Row = Prisma.InvoiceDraftGetPayload<{ select: typeof SELECT }>;

function respond(row: Row): InvoiceDraftResponse {
  const { client, adjustments, ...rest } = row;
  return {
    ...rest,
    adjustments: adjustmentsOf(adjustments),
    clientName: client.name,
    lineCount: row.joiningIds.length + row.submissionIds.length,
    invoiceDate: fromDbDate(row.invoiceDate),
    dueDate: fromDbDate(row.dueDate),
    createdAt: row.createdAt.toISOString(),
    submittedAt: row.submittedAt?.toISOString() ?? null,
    decidedAt: row.decidedAt?.toISOString() ?? null,
  };
}

/** A staffing draft's stored adjustments (written only from a validated DTO), none for a placement draft. */
type StaffingAdjustment = { description: string; amountPaise: number };

function adjustmentsOf(
  value: Prisma.JsonValue | StaffingAdjustment[] | null,
): StaffingAdjustment[] {
  return Array.isArray(value) ? (value as StaffingAdjustment[]) : [];
}

/** The staffing raise's own body for a stored draft. */
function staffingBodyOf(found: {
  clientId: string;
  billingMonth: string | null;
  site: string | null;
  adjustments: Prisma.JsonValue | StaffingAdjustment[] | null;
  extraIds: string[];
  invoiceDate: Date | null;
  dueDate: Date | null;
  notes: string | null;
}): StaffingInvoiceDto {
  return {
    clientId: found.clientId,
    month: found.billingMonth ?? '',
    site: found.site,
    invoiceDate: fromDbDate(found.invoiceDate),
    dueDate: fromDbDate(found.dueDate),
    notes: found.notes,
    adjustments: adjustmentsOf(found.adjustments),
    extraIds: found.extraIds,
  };
}

/** DRAFT-0001, the internal reference. */
function draftCode(code: number): string {
  return `DRAFT-${String(code).padStart(4, '0')}`;
}

/** The sentence for a draft that is not in the status a step needs. */
const WRONG_STATUS: Record<InvoiceDraftStatus, string> = {
  DRAFT: 'This draft has not been submitted.',
  PENDING: 'This draft is waiting for a decision.',
  APPROVED: 'This draft is already approved.',
  REJECTED: 'This draft was rejected. Edit it and submit it again.',
  ISSUED: 'This draft is already issued.',
  CANCELLED: 'This draft was cancelled.',
};

/**
 * Invoice approval workflow (T-856, F-123, D-252 to D-254): draft, submit, approve or reject, issue. Every read
 * goes through `invoiceDraftScope`. Every step is a guarded `updateMany` on the status it read plus an
 * `invoice_draft_changes` row, in one transaction (409 when the status moved). Issuing runs `InvoicesService.raise`
 * with the draft's step inside the raise's own transaction, so the statutory number is taken only by an invoice
 * that exists.
 */
@Injectable()
export class InvoiceDraftsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly invoices: InvoicesService,
    private readonly staffing: StaffingInvoicesService,
  ) {}

  async list(
    caller: Caller,
    query: ListInvoiceDraftsQuery,
  ): Promise<InvoiceDraftPage> {
    const filters: Prisma.InvoiceDraftWhereInput[] = [
      invoiceDraftScope(caller),
    ];
    if (query.clientId) filters.push({ clientId: query.clientId });
    if (query.q) {
      const contains = { contains: query.q, mode: 'insensitive' } as const;
      const code = /^(?:draft-?)?(\d{1,9})$/i.exec(query.q)?.[1];
      filters.push({
        OR: [
          { client: { name: contains } },
          ...(code ? [{ code: Number(code) }] : []),
        ],
      });
    }
    const base: Prisma.InvoiceDraftWhereInput = { AND: filters };
    const where: Prisma.InvoiceDraftWhereInput = query.status
      ? { AND: [base, { status: query.status }] }
      : base;

    const found = await this.prisma.$transaction(async (tx) => {
      const [rows, total, pendingCount] = await Promise.all([
        tx.invoiceDraft.findMany({
          where,
          select: SELECT,
          orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
          ...pageArgs(query),
        }),
        tx.invoiceDraft.count({ where }),
        tx.invoiceDraft.count({
          where: { AND: [base, { status: 'PENDING' }] },
        }),
      ]);
      return { rows, total, pendingCount };
    }, READ_TRANSACTION);

    return {
      items: found.rows.map(respond),
      total: found.total,
      page: query.page,
      pageSize: query.pageSize,
      pendingCount: found.pendingCount,
    };
  }

  async findOne(caller: Caller, id: string): Promise<InvoiceDraftResponse> {
    const row = await this.prisma.invoiceDraft.findFirst({
      where: { AND: [{ id }, invoiceDraftScope(caller)] },
      select: SELECT,
    });
    if (!row) throw new NotFoundException(NOT_FOUND);
    return respond(row);
  }

  async changes(
    caller: Caller,
    id: string,
    query: PaginationQuery,
  ): Promise<InvoiceDraftChangePage> {
    await this.visible(caller, id);
    const where: Prisma.InvoiceDraftChangeWhereInput = { draftId: id };
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.invoiceDraftChange.findMany({
        where,
        select: {
          id: true,
          fromStatus: true,
          toStatus: true,
          note: true,
          changedBy: WHO,
          createdAt: true,
        },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        ...pageArgs(query),
      }),
      this.prisma.invoiceDraftChange.count({ where }),
    ]);
    return {
      items: rows.map((row) => ({
        ...row,
        createdAt: row.createdAt.toISOString(),
      })),
      total,
      page: query.page,
      pageSize: query.pageSize,
    };
  }

  async create(
    caller: Caller,
    dto: CreateInvoiceDraftDto,
  ): Promise<InvoiceDraftResponse> {
    await this.invoices.assertDraftable(caller, dto);
    const row = await this.prisma.invoiceDraft.create({
      data: {
        clientId: dto.clientId,
        joiningIds: dto.joiningIds ?? [],
        submissionIds: dto.submissionIds ?? [],
        invoiceDate: dto.invoiceDate ? toDbDate(dto.invoiceDate) : null,
        dueDate: dto.dueDate ? toDbDate(dto.dueDate) : null,
        notes: dto.notes ?? null,
        createdById: caller.id,
        changes: {
          create: {
            fromStatus: null,
            toStatus: 'DRAFT',
            changedById: caller.id,
          },
        },
      },
      select: SELECT,
    });
    return respond(row);
  }

  /** Keeps a staffing invoice for approval; the month is checked as a preview would (T-1070, D-1134). */
  async createStaffing(
    caller: Caller,
    dto: CreateStaffingInvoiceDraftDto,
  ): Promise<InvoiceDraftResponse> {
    await this.staffing.assertDraftable(caller, dto);
    const row = await this.prisma.invoiceDraft.create({
      data: {
        kind: 'STAFFING',
        clientId: dto.clientId,
        billingMonth: dto.month,
        site: dto.site ?? null,
        adjustments: (dto.adjustments ??
          []) as unknown as Prisma.InputJsonArray,
        extraIds: dto.extraIds ?? [],
        invoiceDate: dto.invoiceDate ? toDbDate(dto.invoiceDate) : null,
        dueDate: dto.dueDate ? toDbDate(dto.dueDate) : null,
        notes: dto.notes ?? null,
        createdById: caller.id,
        changes: {
          create: {
            fromStatus: null,
            toStatus: 'DRAFT',
            changedById: caller.id,
          },
        },
      },
      select: SELECT,
    });
    return respond(row);
  }

  /** Edits a DRAFT or REJECTED draft. The candidates are checked again; a rejected draft stays REJECTED until it is submitted. */
  async update(
    caller: Caller,
    id: string,
    dto: UpdateInvoiceDraftDto,
  ): Promise<InvoiceDraftResponse> {
    const found = await this.visible(caller, id);
    this.assertStatus(found.status, INVOICE_DRAFT_EDITABLE);
    const staffing = found.kind === 'STAFFING';
    if (
      staffing &&
      (dto.joiningIds !== undefined || dto.submissionIds !== undefined)
    ) {
      throw new BadRequestException(
        'A staffing draft bills a month, not candidates.',
      );
    }
    if (
      !staffing &&
      (dto.adjustments !== undefined || dto.extraIds !== undefined)
    ) {
      throw new BadRequestException(
        'Adjustments and amounts belong to a staffing draft.',
      );
    }
    const adjustments =
      dto.adjustments === undefined
        ? adjustmentsOf(found.adjustments)
        : dto.adjustments;
    const extraIds = dto.extraIds ?? found.extraIds;
    const edited = {
      ...found,
      adjustments,
      extraIds,
      invoiceDate:
        dto.invoiceDate === undefined
          ? found.invoiceDate
          : dto.invoiceDate
            ? toDbDate(dto.invoiceDate)
            : null,
      dueDate:
        dto.dueDate === undefined
          ? found.dueDate
          : dto.dueDate
            ? toDbDate(dto.dueDate)
            : null,
      notes: dto.notes === undefined ? found.notes : dto.notes,
    };
    const joiningIds =
      dto.joiningIds === undefined ? found.joiningIds : (dto.joiningIds ?? []);
    const submissionIds =
      dto.submissionIds === undefined
        ? found.submissionIds
        : (dto.submissionIds ?? []);
    if (staffing) {
      await this.staffing.assertDraftable(caller, staffingBodyOf(edited));
    } else {
      await this.invoices.assertDraftable(caller, {
        clientId: found.clientId,
        joiningIds,
        submissionIds,
      });
    }
    const row = await this.prisma.$transaction(async (tx) => {
      const { count } = await tx.invoiceDraft.updateMany({
        where: { id, status: found.status },
        data: {
          joiningIds,
          submissionIds,
          ...(staffing && {
            adjustments: adjustments as unknown as Prisma.InputJsonArray,
            extraIds,
          }),
          ...(dto.invoiceDate !== undefined && {
            invoiceDate: dto.invoiceDate ? toDbDate(dto.invoiceDate) : null,
          }),
          ...(dto.dueDate !== undefined && {
            dueDate: dto.dueDate ? toDbDate(dto.dueDate) : null,
          }),
          ...(dto.notes !== undefined && { notes: dto.notes }),
        },
      });
      if (count === 0) throw this.moved();
      await tx.invoiceDraftChange.create({
        data: {
          draftId: id,
          fromStatus: found.status,
          toStatus: found.status,
          note: 'Edited',
          changedById: caller.id,
        },
      });
      return tx.invoiceDraft.findUniqueOrThrow({
        where: { id },
        select: SELECT,
      });
    });
    return respond(row);
  }

  /** DRAFT or REJECTED to PENDING; tells the Owners and the client's Manager. */
  async submit(caller: Caller, id: string): Promise<InvoiceDraftResponse> {
    const found = await this.visible(caller, id);
    this.assertStatus(found.status, INVOICE_DRAFT_EDITABLE);
    if (found.kind === 'STAFFING') {
      await this.staffing.assertDraftable(caller, staffingBodyOf(found));
    } else {
      await this.invoices.assertDraftable(caller, found);
    }
    const row = await this.step(
      caller,
      id,
      found.status,
      'PENDING',
      null,
      {
        submittedById: caller.id,
        submittedAt: new Date(),
        decisionNote: null,
        decidedById: null,
        decidedAt: null,
      },
      (tx, updated) => this.notifyAsked(tx, caller, updated),
    );
    return respond(row);
  }

  approve(
    caller: Caller,
    id: string,
    dto: ApproveInvoiceDraftDto,
  ): Promise<InvoiceDraftResponse> {
    return this.decide(caller, id, 'APPROVED', dto.note ?? null);
  }

  reject(
    caller: Caller,
    id: string,
    dto: RejectInvoiceDraftDto,
  ): Promise<InvoiceDraftResponse> {
    return this.decide(caller, id, 'REJECTED', dto.note);
  }

  /** Drops a draft that is not issued (a PENDING one too: the requester withdraws it). */
  async cancel(caller: Caller, id: string): Promise<InvoiceDraftResponse> {
    const found = await this.visible(caller, id);
    this.assertStatus(found.status, [
      'DRAFT',
      'PENDING',
      'APPROVED',
      'REJECTED',
    ]);
    const row = await this.step(caller, id, found.status, 'CANCELLED', null);
    return respond(row);
  }

  /**
   * Raises the invoice of an APPROVED draft: the normal raise (checks, eligibility, number, tax) with
   * the draft's move to ISSUED and its link to the invoice inside the same transaction. A refusal by
   * the raise (a candidate no longer eligible) leaves the draft APPROVED.
   */
  async issue(
    caller: Caller,
    id: string,
    dto: IssueInvoiceDraftDto,
  ): Promise<InvoiceResponse> {
    const found = await this.visible(caller, id);
    this.assertStatus(found.status, ['APPROVED']);
    const toIssued = async (
      tx: Prisma.TransactionClient,
      invoiceId: string,
    ): Promise<void> => {
      const { count } = await tx.invoiceDraft.updateMany({
        where: { id, status: 'APPROVED' },
        data: { status: 'ISSUED', invoiceId },
      });
      if (count === 0) throw this.moved();
      await tx.invoiceDraftChange.create({
        data: {
          draftId: id,
          fromStatus: 'APPROVED',
          toStatus: 'ISSUED',
          changedById: caller.id,
        },
      });
    };
    if (found.kind === 'STAFFING') {
      // What was valid when approved has since moved (an amount cancelled or billed elsewhere): a conflict, the draft stays APPROVED.
      return this.staffing
        .raise(caller, staffingBodyOf(found), new Date(), toIssued)
        .catch((error: unknown) => {
          throw error instanceof BadRequestException
            ? new ConflictException(error.message)
            : error;
        });
    }
    return this.invoices.raise(
      caller,
      {
        clientId: found.clientId,
        joiningIds: found.joiningIds.length > 0 ? found.joiningIds : undefined,
        submissionIds:
          found.submissionIds.length > 0 ? found.submissionIds : undefined,
        invoiceDate: fromDbDate(found.invoiceDate),
        dueDate: fromDbDate(found.dueDate),
        notes: found.notes,
        overrideReason: dto.overrideReason,
        confirmReplacementBilling: dto.confirmReplacementBilling,
      },
      new Date(),
      toIssued,
    );
  }

  private async decide(
    caller: Caller,
    id: string,
    to: 'APPROVED' | 'REJECTED',
    note: string | null,
  ): Promise<InvoiceDraftResponse> {
    const found = await this.visible(caller, id);
    this.assertStatus(found.status, ['PENDING']);
    if (to === 'APPROVED' && found.submittedById === caller.id) {
      throw new ForbiddenException(SELF_APPROVAL);
    }
    const row = await this.step(
      caller,
      id,
      'PENDING',
      to,
      note,
      { decisionNote: note, decidedById: caller.id, decidedAt: new Date() },
      (tx, updated) =>
        createNotifications(
          tx,
          updated.submittedBy && updated.submittedBy.id !== caller.id
            ? [
                {
                  userId: updated.submittedBy.id,
                  kind: 'INVOICE_APPROVAL_DECIDED' as const,
                  clientId: updated.clientId,
                  message: `${caller.name} ${to === 'APPROVED' ? 'approved' : 'rejected'} the invoice draft ${draftCode(updated.code)} of ${updated.client.name}${to === 'REJECTED' && note ? `: ${note}` : '.'}`,
                },
              ]
            : [],
        ),
    );
    return respond(row);
  }

  /** One status move: guarded `updateMany` on the status read, the log row, the re-read, in one transaction. */
  private async step(
    caller: Caller,
    id: string,
    from: InvoiceDraftStatus,
    to: InvoiceDraftStatus,
    note: string | null,
    extra: Prisma.InvoiceDraftUncheckedUpdateManyInput = {},
    after?: (tx: Prisma.TransactionClient, row: Row) => Promise<unknown>,
  ): Promise<Row> {
    return this.prisma.$transaction(async (tx) => {
      const { count } = await tx.invoiceDraft.updateMany({
        where: { id, status: from },
        data: { ...extra, status: to },
      });
      if (count === 0) throw this.moved();
      await tx.invoiceDraftChange.create({
        data: {
          draftId: id,
          fromStatus: from,
          toStatus: to,
          note,
          changedById: caller.id,
        },
      });
      const updated = await tx.invoiceDraft.findUniqueOrThrow({
        where: { id },
        select: SELECT,
      });
      await after?.(tx, updated);
      return updated;
    });
  }

  /** Tells the Owners and the client's Manager (never the caller) that a draft waits for a decision. */
  private async notifyAsked(
    tx: Prisma.TransactionClient,
    caller: Caller,
    row: Row,
  ): Promise<void> {
    const client = await tx.client.findUniqueOrThrow({
      where: { id: row.clientId },
      select: { managerId: true },
    });
    const people = await tx.user.findMany({
      where: {
        ...inAgency(caller),
        archivedAt: null,
        OR: [{ role: 'BOSS' }, { id: client.managerId }],
      },
      select: { id: true },
    });
    const count = row.joiningIds.length + row.submissionIds.length;
    const what =
      row.kind === 'STAFFING'
        ? `the staffing invoice draft ${draftCode(row.code)} of ${row.client.name} for ${row.billingMonth}`
        : `the invoice draft ${draftCode(row.code)} of ${row.client.name} (${count} candidate${count === 1 ? '' : 's'})`;
    await createNotifications(
      tx,
      people
        .filter((p) => p.id !== caller.id)
        .map((p) => ({
          userId: p.id,
          kind: 'INVOICE_APPROVAL_ASKED' as const,
          clientId: row.clientId,
          message: `${caller.name} asked you to approve ${what}.`,
        })),
    );
  }

  /** The draft's fields a step needs, 404 outside the caller's scope. */
  private async visible(caller: Caller, id: string) {
    const found = await this.prisma.invoiceDraft.findFirst({
      where: { AND: [{ id }, invoiceDraftScope(caller)] },
      select: {
        status: true,
        submittedById: true,
        clientId: true,
        joiningIds: true,
        submissionIds: true,
        kind: true,
        billingMonth: true,
        site: true,
        adjustments: true,
        extraIds: true,
        invoiceDate: true,
        dueDate: true,
        notes: true,
      },
    });
    if (!found) throw new NotFoundException(NOT_FOUND);
    return found;
  }

  private assertStatus(
    status: InvoiceDraftStatus,
    allowed: readonly InvoiceDraftStatus[],
  ): void {
    if (!allowed.includes(status))
      throw new ConflictException(WRONG_STATUS[status]);
  }

  private moved(): ConflictException {
    return new ConflictException(
      'Someone else just changed this draft. Refresh to see it.',
    );
  }
}
