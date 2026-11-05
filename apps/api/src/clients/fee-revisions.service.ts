import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  commercialTermsError,
  isOwner,
  type CommercialTerms,
  type FeeRevisionStatus,
} from '@fa/shared';
import type { SessionUser } from '../auth/dto/session-user.response.js';
import { clientScope } from '../common/data-scope.js';
import {
  fromDbDate,
  indiaDay,
  toDbDate,
} from '../common/date-only.js';
import { pageArgs } from '../common/pagination.query.js';
import { isUniqueViolation } from '../common/prisma-errors.js';
import { READ_TRANSACTION } from '../common/transaction-options.js';
import { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import {
  applyTerms,
  normaliseTerms,
  rulesJson,
  sameTerms,
  termsOf,
} from './client-commercial.js';
import type { CreateFeeRevisionDto } from './dto/create-fee-revision.dto.js';
import type {
  ApproveFeeRevisionDto,
  RejectFeeRevisionDto,
} from './dto/decide-fee-revision.dto.js';
import type { ListFeeRevisionsQuery } from './dto/fee-revision.query.js';
import type {
  FeeInForceResponse,
  FeeRevisionPage,
  FeeRevisionResponse,
} from './dto/fee-revision.response.js';
import { effectiveFromError, endsOnBefore } from './fee-revisions.js';
import { CLIENT_NOT_FOUND, lockClient } from './lock-client.js';

type Caller = Pick<SessionUser, 'id' | 'role' | 'reportsToId'>;
type Db = Pick<
  Prisma.TransactionClient,
  'client' | 'clientFeeRevision' | '$queryRaw'
>;

/** The fee terms in force for one client on one day, and the revision they come from (T-895, D-337). */
export interface FeeInForce {
  /** Null for a client that never had a dated revision: the live terms apply. */
  revisionId: string | null;
  effectiveFrom: string | null;
  /** Last day the terms apply, or null while nothing follows. */
  effectiveTo: string | null;
  terms: CommercialTerms;
  decidedById: string | null;
}

const REVISION_NOT_FOUND = 'This fee revision was not found.';
const BASELINE_REASON = 'Terms in place when dated revisions began.';
const WHO = { select: { id: true, name: true } } as const;

const SELECT = {
  id: true,
  clientId: true,
  effectiveFrom: true,
  model: true,
  feePaise: true,
  feeBasisPoints: true,
  minFeePaise: true,
  feeBase: true,
  feeRules: true,
  status: true,
  reason: true,
  decisionNote: true,
  decidedAt: true,
  createdAt: true,
  requestedBy: WHO,
  decidedBy: WHO,
} satisfies Prisma.ClientFeeRevisionSelect;

type Row = Prisma.ClientFeeRevisionGetPayload<{ select: typeof SELECT }>;

const TERMS_SELECT = {
  commercialModel: true,
  feePaise: true,
  feeBasisPoints: true,
  minFeePaise: true,
  feeBase: true,
  feeRules: true,
} satisfies Prisma.ClientSelect;

function respond(row: Row, nextFrom: string | null): FeeRevisionResponse {
  const { feeRules, effectiveFrom, decidedAt, createdAt, ...rest } = row;
  const terms = termsOf({ ...row, feeRules });
  return {
    id: rest.id,
    clientId: rest.clientId,
    effectiveFrom: fromDbDate(effectiveFrom),
    effectiveTo: rest.status === 'APPROVED' ? endsOnBefore(nextFrom) : null,
    status: rest.status,
    reason: rest.reason,
    decisionNote: rest.decisionNote,
    requestedBy: rest.requestedBy,
    decidedBy: rest.decidedBy,
    decidedAt: decidedAt?.toISOString() ?? null,
    createdAt: createdAt.toISOString(),
    model: terms.model,
    feePaise: terms.feePaise,
    feeBasisPoints: terms.feeBasisPoints,
    minFeePaise: terms.minFeePaise,
    feeBase: terms.feeBase,
    slabs: terms.slabs,
    milestones: terms.milestones,
  };
}

/**
 * Dated fee revisions (T-895, F-162, D-336 to D-338). A revision is a request to change a client's
 * fee terms from a day not in the past; once approved it is the fee in force from that day to the day
 * before the next approved revision, and it is never edited, so a past month keeps the rate it was
 * priced at. Every read goes through `clientScope`; every write locks the client row first,
 * re-checks scope under the lock, and writes the revision, its `client_fee_revision_changes` row and
 * (when it starts today) the client's live terms in one transaction.
 */
@Injectable()
export class FeeRevisionsService {
  constructor(private readonly prisma: PrismaService) {}

  async list(
    caller: Caller,
    clientId: string,
    query: ListFeeRevisionsQuery,
  ): Promise<FeeRevisionPage> {
    await this.visible(caller, clientId);
    const where: Prisma.ClientFeeRevisionWhereInput = {
      clientId,
      ...(query.status ? { status: query.status } : {}),
    };
    const { rows, total, nextFrom } = await this.prisma.$transaction(
      async (tx) => {
        const [rows, total] = await Promise.all([
          tx.clientFeeRevision.findMany({
            where,
            select: SELECT,
            orderBy: [{ effectiveFrom: 'desc' }, { createdAt: 'desc' }],
            ...pageArgs(query),
          }),
          tx.clientFeeRevision.count({ where }),
        ]);
        return { rows, total, nextFrom: await this.nextFroms(tx, clientId, rows) };
      },
      READ_TRANSACTION,
    );
    return {
      items: rows.map((r) => respond(r, nextFrom.get(r.id) ?? null)),
      total,
      page: query.page,
      pageSize: query.pageSize,
    };
  }

  async request(
    caller: Caller,
    clientId: string,
    dto: CreateFeeRevisionDto,
  ): Promise<FeeRevisionResponse> {
    const terms = normaliseTerms(dto);
    const problem =
      commercialTermsError(terms) ??
      effectiveFromError(dto.effectiveFrom, indiaDay(new Date()));
    if (problem) throw new BadRequestException(problem);
    await this.editable(caller, clientId);
    try {
      const row = await this.prisma.$transaction(async (tx) => {
        await lockClient(tx, clientId);
        // Scope was checked before the lock; the client may have moved to another manager since.
        await this.editable(caller, clientId, tx);
        await this.ensureBaseline(tx, clientId);
        const inForce = await this.inForce(clientId, dto.effectiveFrom, tx);
        if (inForce && sameTerms(inForce.terms, terms)) {
          throw new BadRequestException(
            'These terms are already in force on that day.',
          );
        }
        const open = await tx.clientFeeRevision.findFirst({
          where: { clientId, status: 'PENDING' },
          select: { id: true },
        });
        if (open) {
          throw new ConflictException(
            'This client already has a fee revision waiting for a decision.',
          );
        }
        return tx.clientFeeRevision.create({
          data: {
            ...this.columns(terms),
            clientId,
            effectiveFrom: toDbDate(dto.effectiveFrom),
            reason: dto.reason,
            requestedById: caller.id,
            changes: {
              create: {
                fromStatus: null,
                toStatus: 'PENDING',
                note: dto.reason,
                changedById: caller.id,
              },
            },
          },
          select: SELECT,
        });
      });
      return respond(row, null);
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw new ConflictException(
          'This client already has a fee revision waiting for a decision.',
        );
      }
      throw error;
    }
  }

  approve(
    caller: Caller,
    clientId: string,
    id: string,
    dto: ApproveFeeRevisionDto,
  ): Promise<FeeRevisionResponse> {
    return this.decide(caller, clientId, id, 'APPROVED', dto.note ?? null);
  }

  reject(
    caller: Caller,
    clientId: string,
    id: string,
    dto: RejectFeeRevisionDto,
  ): Promise<FeeRevisionResponse> {
    return this.decide(caller, clientId, id, 'REJECTED', dto.note);
  }

  /** The requester withdraws a revision that is still waiting. */
  async cancel(
    caller: Caller,
    clientId: string,
    id: string,
  ): Promise<FeeRevisionResponse> {
    const found = await this.visibleRevision(caller, clientId, id);
    if (found.requestedById !== caller.id) {
      throw new ForbiddenException(
        'Only the person who asked can cancel a fee revision.',
      );
    }
    return this.settle(caller, found, 'CANCELLED', null);
  }

  /**
   * The fee terms in force for the client on `on` (`YYYY-MM-DD`): the last approved revision starting
   * on or before it (the later decision wins a same-day tie). A client with no approved revision yet
   * answers with its live terms and a null `revisionId`; a day before the first revision answers
   * null. **Not scoped:** callers (reports, the invoice generator) apply their own data scope first.
   * Pass `tx` to read inside a transaction.
   */
  async inForce(
    clientId: string,
    on: string,
    db: Db = this.prisma,
  ): Promise<FeeInForce | null> {
    const current = await db.clientFeeRevision.findFirst({
      where: {
        clientId,
        status: 'APPROVED',
        effectiveFrom: { lte: toDbDate(on) },
      },
      orderBy: [{ effectiveFrom: 'desc' }, { decidedAt: 'desc' }],
      select: { ...SELECT, decidedById: true },
    });
    if (!current) {
      const any = await db.clientFeeRevision.findFirst({
        where: { clientId, status: 'APPROVED' },
        select: { id: true },
      });
      if (any) return null;
      const live = await db.client.findUnique({
        where: { id: clientId },
        select: TERMS_SELECT,
      });
      return live
        ? {
            revisionId: null,
            effectiveFrom: null,
            effectiveTo: null,
            terms: termsOf(live),
            decidedById: null,
          }
        : null;
    }
    const next = await db.clientFeeRevision.findFirst({
      where: {
        clientId,
        status: 'APPROVED',
        effectiveFrom: { gt: current.effectiveFrom },
      },
      orderBy: { effectiveFrom: 'asc' },
      select: { effectiveFrom: true },
    });
    return {
      revisionId: current.id,
      effectiveFrom: fromDbDate(current.effectiveFrom),
      effectiveTo: endsOnBefore(next ? fromDbDate(next.effectiveFrom) : null),
      terms: termsOf({ ...current, feeRules: current.feeRules }),
      decidedById: current.decidedById,
    };
  }

  /** `inForce` for a caller: 404 unless the client is in their scope. */
  async inForceFor(
    caller: Caller,
    clientId: string,
    on: string,
  ): Promise<FeeInForceResponse> {
    await this.visible(caller, clientId);
    const found = await this.inForce(clientId, on);
    return {
      on,
      revisionId: found?.revisionId ?? null,
      effectiveFrom: found?.effectiveFrom ?? null,
      effectiveTo: found?.effectiveTo ?? null,
      terms: found?.terms ?? null,
    };
  }

  /**
   * Makes the client's live terms the ones in force today. A revision that starts on a later day
   * only reaches the `clients` row when its day arrives, so readers of the row call this first
   * (`ClientCommercialService.get`). Under the client lock the row is compared again, so two
   * readers at once write one snapshot.
   */
  async syncToday(clientId: string): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      await lockClient(tx, clientId);
      const due = await this.inForce(clientId, indiaDay(new Date()), tx);
      if (!due || due.revisionId === null || due.decidedById === null) return;
      const live = await tx.client.findUniqueOrThrow({
        where: { id: clientId },
        select: TERMS_SELECT,
      });
      if (sameTerms(termsOf(live), due.terms)) return;
      await applyTerms(tx, clientId, due.terms, due.decidedById);
    });
  }

  /**
   * Records `terms` as an APPROVED revision starting today and makes them the live terms: the
   * Owner's direct edit (`PUT .../commercial-terms`). The caller holds the client lock.
   */
  async setNow(
    tx: Prisma.TransactionClient,
    clientId: string,
    terms: CommercialTerms,
    caller: Caller,
  ): Promise<void> {
    await this.ensureBaseline(tx, clientId);
    await tx.clientFeeRevision.create({
      data: {
        ...this.columns(terms),
        clientId,
        effectiveFrom: toDbDate(indiaDay(new Date())),
        status: 'APPROVED',
        reason: 'Set directly by the Owner.',
        requestedById: caller.id,
        decidedById: caller.id,
        decidedAt: new Date(),
        changes: {
          create: {
            fromStatus: null,
            toStatus: 'APPROVED',
            note: 'Set directly by the Owner.',
            changedById: caller.id,
          },
        },
      },
      select: { id: true },
    });
    await applyTerms(tx, clientId, terms, caller.id);
  }

  private columns(terms: CommercialTerms) {
    return {
      model: terms.model,
      feePaise: terms.feePaise,
      feeBasisPoints: terms.feeBasisPoints,
      minFeePaise: terms.minFeePaise,
      feeBase: terms.feeBase,
      feeRules: rulesJson(terms) ?? Prisma.DbNull,
    };
  }

  /**
   * A client with no approved revision gets one holding its live terms, starting the day it was
   * created, so every earlier day has an answer. The migration did this for existing clients; new
   * ones get it here the first time their terms are revised. The caller holds the client lock.
   */
  private async ensureBaseline(
    tx: Prisma.TransactionClient,
    clientId: string,
  ): Promise<void> {
    const has = await tx.clientFeeRevision.findFirst({
      where: { clientId, status: 'APPROVED' },
      select: { id: true },
    });
    if (has) return;
    const client = await tx.client.findUniqueOrThrow({
      where: { id: clientId },
      select: { ...TERMS_SELECT, createdAt: true, createdById: true },
    });
    await tx.clientFeeRevision.create({
      data: {
        ...this.columns(termsOf(client)),
        clientId,
        effectiveFrom: toDbDate(indiaDay(client.createdAt)),
        status: 'APPROVED',
        reason: BASELINE_REASON,
        requestedById: client.createdById,
        decidedById: client.createdById,
        decidedAt: client.createdAt,
        changes: {
          create: {
            fromStatus: null,
            toStatus: 'APPROVED',
            note: BASELINE_REASON,
            changedById: client.createdById,
          },
        },
      },
      select: { id: true },
    });
  }

  private async decide(
    caller: Caller,
    clientId: string,
    id: string,
    to: 'APPROVED' | 'REJECTED',
    note: string | null,
  ): Promise<FeeRevisionResponse> {
    const found = await this.visibleRevision(caller, clientId, id);
    // Nobody above the Owner can check the Owner's own request; everyone else is checked by someone else (D-336).
    if (found.requestedById === caller.id && !isOwner(caller.role)) {
      throw new ForbiddenException(
        'You can not decide a fee revision you asked for.',
      );
    }
    return this.settle(caller, found, to, note);
  }

  /** The one place a PENDING revision moves: lock the client, guarded `updateMany` on PENDING, the log row, and on approval the live terms when the revision starts today. */
  private async settle(
    caller: Caller,
    found: { id: string; clientId: string },
    to: FeeRevisionStatus,
    note: string | null,
  ): Promise<FeeRevisionResponse> {
    const row = await this.prisma.$transaction(async (tx) => {
      await lockClient(tx, found.clientId);
      await this.visible(caller, found.clientId, tx);
      const current = await tx.clientFeeRevision.findUniqueOrThrow({
        where: { id: found.id },
        select: { ...SELECT, status: true },
      });
      if (current.status !== 'PENDING') {
        throw new ConflictException('This fee revision is already decided.');
      }
      const day = fromDbDate(current.effectiveFrom);
      const today = indiaDay(new Date());
      if (to === 'APPROVED' && effectiveFromError(day, today)) {
        throw new ConflictException(
          `The effective date ${day} has passed. Reject this revision and ask again with a new date.`,
        );
      }
      const { count } = await tx.clientFeeRevision.updateMany({
        where: { id: found.id, status: 'PENDING' },
        data: {
          status: to,
          decisionNote: note,
          ...(to === 'CANCELLED'
            ? {}
            : { decidedById: caller.id, decidedAt: new Date() }),
        },
      });
      if (count === 0) {
        throw new ConflictException('This fee revision is already decided.');
      }
      if (to === 'APPROVED' && day === today) {
        const live = await tx.client.findUniqueOrThrow({
          where: { id: found.clientId },
          select: TERMS_SELECT,
        });
        const terms = termsOf(current);
        if (!sameTerms(termsOf(live), terms)) {
          await applyTerms(tx, found.clientId, terms, caller.id);
        }
      }
      await tx.clientFeeRevisionChange.create({
        data: {
          revisionId: found.id,
          fromStatus: 'PENDING',
          toStatus: to,
          note,
          changedById: caller.id,
        },
      });
      const updated = await tx.clientFeeRevision.findUniqueOrThrow({
        where: { id: found.id },
        select: SELECT,
      });
      const nextFrom = await this.nextFroms(tx, found.clientId, [updated]);
      return { updated, nextFrom: nextFrom.get(found.id) ?? null };
    });
    return respond(row.updated, row.nextFrom);
  }

  /** For each approved row, the day the next approved revision of the client starts (null when none). */
  private async nextFroms(
    tx: Db,
    clientId: string,
    rows: { id: string; status: FeeRevisionStatus }[],
  ): Promise<Map<string, string | null>> {
    const ids = rows.filter((r) => r.status === 'APPROVED').map((r) => r.id);
    if (ids.length === 0) return new Map();
    const found = await tx.$queryRaw<{ id: string; nextFrom: string | null }[]>`
      SELECT "id", "nextFrom"::text AS "nextFrom" FROM (
        SELECT "id", LEAD("effectiveFrom") OVER (ORDER BY "effectiveFrom", "decidedAt") AS "nextFrom"
        FROM "client_fee_revisions"
        WHERE "clientId" = ${clientId} AND "status" = 'APPROVED'
      ) AS ordered
      WHERE "id" IN (${Prisma.join(ids)})`;
    return new Map(found.map((r) => [r.id, r.nextFrom]));
  }

  /** The revision, 404 unless its client is in the caller's scope. */
  private async visibleRevision(caller: Caller, clientId: string, id: string) {
    const found = await this.prisma.clientFeeRevision.findFirst({
      where: { id, clientId, client: clientScope(caller) },
      select: { id: true, clientId: true, requestedById: true },
    });
    if (!found) throw new NotFoundException(REVISION_NOT_FOUND);
    return found;
  }

  private async visible(
    caller: Caller,
    clientId: string,
    db: Pick<Prisma.TransactionClient, 'client'> = this.prisma,
  ) {
    const row = await db.client.findFirst({
      where: { AND: [{ id: clientId }, clientScope(caller)] },
      select: { id: true },
    });
    if (!row) throw new NotFoundException(CLIENT_NOT_FOUND);
  }

  /** The client in the caller's scope and not archived, or 404. */
  private async editable(
    caller: Caller,
    clientId: string,
    db: Pick<Prisma.TransactionClient, 'client'> = this.prisma,
  ) {
    const row = await db.client.findFirst({
      where: {
        AND: [{ id: clientId }, { archivedAt: null }, clientScope(caller)],
      },
      select: { id: true },
    });
    if (!row) throw new NotFoundException(CLIENT_NOT_FOUND);
  }
}
