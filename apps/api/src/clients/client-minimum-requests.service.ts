import {
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { SessionUser } from '../auth/dto/session-user.response.js';
import { fromDbDate, monthLabel, toDbDate } from '../common/date-only.js';
import { pageArgs } from '../common/pagination.query.js';
import { isUniqueViolation } from '../common/prisma-errors.js';
import type { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { ClientBillingMinimumService } from './client-billing-minimum.service.js';
import type {
  MinimumRequestPage,
  MinimumRequestResponse,
} from './dto/billing-minimum.response.js';
import type { RequestMinimumExceptionDto } from './dto/minimum-request.dto.js';
import type { ListMinimumRequestsQuery } from './dto/minimum-request.query.js';
import { lockClient } from './lock-client.js';

type Caller = Pick<SessionUser, 'id' | 'role' | 'reportsToId' | 'agencyId'>;

const WHO = { select: { id: true, name: true } } as const;
const SELECT = {
  id: true,
  month: true,
  kind: true,
  minMonthlyPaise: true,
  minHeadcount: true,
  reason: true,
  status: true,
  createdAt: true,
  decidedAt: true,
  decisionNote: true,
  requestedBy: WHO,
  decidedBy: WHO,
} as const;
const NOT_FOUND = 'This request was not found.';
const NOT_PENDING = 'This request was already decided or withdrawn.';

/**
 * Manager requests for a month's minimum billing exception, decided by the Owner (T-1152, D-1126). Approving makes the
 * exception through `ClientBillingMinimumService.createExceptionIn` (the only writer of exceptions), so every rule of an
 * Owner's own exception applies at the decision. Each step runs under `lockClient`, moves the status with a guarded
 * `updateMany` on PENDING and writes one `client_billing_minimum_changes` row in the same transaction.
 */
@Injectable()
export class ClientMinimumRequestsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly minimum: ClientBillingMinimumService,
  ) {}

  async list(
    caller: Caller,
    clientId: string,
    query: ListMinimumRequestsQuery,
  ): Promise<MinimumRequestPage> {
    await this.minimum.visible(caller, clientId);
    const where: Prisma.ClientBillingMinimumRequestWhereInput = {
      clientId,
      ...(query.status ? { status: query.status } : {}),
    };
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.clientBillingMinimumRequest.findMany({
        where,
        select: SELECT,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        ...pageArgs(query),
      }),
      this.prisma.clientBillingMinimumRequest.count({ where }),
    ]);
    return {
      items: rows.map(shape),
      total,
      page: query.page,
      pageSize: query.pageSize,
    };
  }

  async request(
    caller: Caller,
    clientId: string,
    dto: RequestMinimumExceptionDto,
  ): Promise<MinimumRequestResponse> {
    const figures = this.minimum.checkExceptionShape(dto);
    const monthFirst = toDbDate(`${dto.month}-01`);
    try {
      const id = await this.prisma.$transaction(async (tx) => {
        await lockClient(tx, clientId);
        await this.minimum.assertInScope(caller, clientId, tx);
        await this.minimum.assertModelAndMonthOpenIn(
          tx,
          clientId,
          dto.month,
          figures,
        );
        const live = await tx.clientBillingMinimumException.findFirst({
          where: { clientId, month: monthFirst, cancelledAt: null },
          select: { id: true },
        });
        if (live) {
          throw new ConflictException(
            `${monthLabel(dto.month)} already has an exception. Cancel it first to ask for another.`,
          );
        }
        const pending = await tx.clientBillingMinimumRequest.findFirst({
          where: { clientId, month: monthFirst, status: 'PENDING' },
          select: { id: true },
        });
        if (pending) throw pendingExists(dto.month);
        const created = await tx.clientBillingMinimumRequest.create({
          data: {
            clientId,
            month: monthFirst,
            kind: dto.kind,
            ...figures,
            reason: dto.reason,
            requestedById: caller.id,
          },
          select: { id: true },
        });
        await tx.clientBillingMinimumChange.create({
          data: {
            clientId,
            action: 'REQUEST_SUBMITTED',
            month: monthFirst,
            toMinMonthlyPaise: figures.minMonthlyPaise,
            toMinHeadcount: figures.minHeadcount,
            note: `${dto.kind === 'WAIVED' ? 'Waive' : 'Different figures'}: ${dto.reason}`,
            changedById: caller.id,
          },
        });
        return created.id;
      });
      return this.read(id);
    } catch (error) {
      if (isUniqueViolation(error)) throw pendingExists(dto.month);
      throw error;
    }
  }

  async approve(
    caller: Caller,
    clientId: string,
    id: string,
    note: string | null,
  ): Promise<MinimumRequestResponse> {
    await this.prisma.$transaction(async (tx) => {
      await lockClient(tx, clientId);
      await this.minimum.assertInScope(caller, clientId, tx);
      const row = await tx.clientBillingMinimumRequest.findFirst({
        where: { id, clientId },
        select: {
          status: true,
          month: true,
          kind: true,
          minMonthlyPaise: true,
          minHeadcount: true,
          reason: true,
          requestedBy: WHO,
        },
      });
      if (!row) throw new NotFoundException(NOT_FOUND);
      if (row.status !== 'PENDING') throw new ConflictException(NOT_PENDING);
      // The same checks as an Owner's own exception run now: an invoiced month or a changed fee model is a 409 or 400
      // and the request stays pending, so the Owner can reject it with a reason.
      const exceptionId = await this.minimum.createExceptionIn(
        tx,
        caller,
        clientId,
        {
          month: fromDbDate(row.month).slice(0, 7),
          kind: row.kind,
          minMonthlyPaise: row.minMonthlyPaise,
          minHeadcount: row.minHeadcount,
          reason: row.reason,
        },
        `requested by ${row.requestedBy.name}${note ? `; ${note}` : ''}`,
      );
      const done = await tx.clientBillingMinimumRequest.updateMany({
        where: { id, clientId, status: 'PENDING' },
        data: {
          status: 'APPROVED',
          decidedById: caller.id,
          decidedAt: new Date(),
          decisionNote: note,
          exceptionId,
        },
      });
      if (done.count === 0) throw new ConflictException(NOT_PENDING);
    });
    return this.read(id);
  }

  async reject(
    caller: Caller,
    clientId: string,
    id: string,
    reason: string,
  ): Promise<MinimumRequestResponse> {
    await this.close(
      caller,
      clientId,
      id,
      'REJECTED',
      'REQUEST_REJECTED',
      reason,
    );
    return this.read(id);
  }

  async withdraw(
    caller: Caller,
    clientId: string,
    id: string,
  ): Promise<MinimumRequestResponse> {
    await this.close(
      caller,
      clientId,
      id,
      'WITHDRAWN',
      'REQUEST_WITHDRAWN',
      null,
    );
    return this.read(id);
  }

  private async close(
    caller: Caller,
    clientId: string,
    id: string,
    status: 'REJECTED' | 'WITHDRAWN',
    action: 'REQUEST_REJECTED' | 'REQUEST_WITHDRAWN',
    note: string | null,
  ): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      await lockClient(tx, clientId);
      await this.minimum.assertInScope(caller, clientId, tx);
      const row = await tx.clientBillingMinimumRequest.findFirst({
        where: { id, clientId },
        select: {
          status: true,
          month: true,
          kind: true,
          minMonthlyPaise: true,
          minHeadcount: true,
          requestedById: true,
        },
      });
      if (!row) throw new NotFoundException(NOT_FOUND);
      if (status === 'WITHDRAWN' && row.requestedById !== caller.id) {
        throw new ForbiddenException('Only the person who asked can withdraw.');
      }
      const done = await tx.clientBillingMinimumRequest.updateMany({
        where: { id, clientId, status: 'PENDING' },
        data: {
          status,
          ...(status === 'REJECTED'
            ? {
                decidedById: caller.id,
                decidedAt: new Date(),
                decisionNote: note,
              }
            : {}),
        },
      });
      if (done.count === 0) throw new ConflictException(NOT_PENDING);
      await tx.clientBillingMinimumChange.create({
        data: {
          clientId,
          action,
          month: row.month,
          toMinMonthlyPaise: row.minMonthlyPaise,
          toMinHeadcount: row.minHeadcount,
          note,
          changedById: caller.id,
        },
      });
    });
  }

  private async read(id: string): Promise<MinimumRequestResponse> {
    const r = await this.prisma.clientBillingMinimumRequest.findUniqueOrThrow({
      where: { id },
      select: SELECT,
    });
    return shape(r);
  }
}

function pendingExists(month: string) {
  return new ConflictException(
    `${monthLabel(month)} already has a request waiting for the Owner.`,
  );
}

function shape(r: {
  id: string;
  month: Date;
  kind: MinimumRequestResponse['kind'];
  minMonthlyPaise: number | null;
  minHeadcount: number | null;
  reason: string;
  status: MinimumRequestResponse['status'];
  createdAt: Date;
  decidedAt: Date | null;
  decisionNote: string | null;
  requestedBy: { id: string; name: string };
  decidedBy: { id: string; name: string } | null;
}): MinimumRequestResponse {
  return {
    ...r,
    month: fromDbDate(r.month),
    createdAt: r.createdAt.toISOString(),
    decidedAt: r.decidedAt?.toISOString() ?? null,
  };
}
