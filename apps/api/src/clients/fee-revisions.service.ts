import { inAgency } from '../common/agency.js';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import {
  commercialModelRefusal,
  commercialTermsError,
  isOwner,
  type CommercialTerms,
  type FeeRevisionStatus,
} from '@fa/shared';
import type { SessionUser } from '../auth/dto/session-user.response.js';
import { clientScope } from '../common/data-scope.js';
import { createNotifications } from '../common/create-notifications.js';
import {
  addDays,
  daysBetween,
  fromDbDate,
  indiaDay,
  monthEndOf,
  sentenceDay,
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
import { agreementPricingFor } from './agreement-pricing.js';
import { CLIENT_NOT_FOUND, lockClient } from './lock-client.js';

type Caller = Pick<
  SessionUser,
  'id' | 'name' | 'role' | 'reportsToId' | 'agencyId'
>;
/** Who made a direct write: the two that only record an approved row never announce, so they need no name. */
type Actor = Pick<SessionUser, 'id' | 'role' | 'reportsToId' | 'agencyId'>;
type Db = Pick<
  Prisma.TransactionClient,
  'client' | 'clientFeeRevision' | 'clientAgreement' | '$queryRaw'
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

/** A month cannot be priced across a revision that changes the fee model (T-1017): the revision must start on the first. */
export const MODEL_CHANGE_IN_MONTH =
  'A fee revision inside this month changes the fee model, so the month cannot be priced. Start the new model on the first of a month.';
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

export type Row = Prisma.ClientFeeRevisionGetPayload<{ select: typeof SELECT }>;

/** Where an approved revision ends: the day the next one starts, or `superseded` when a later decision for the same day replaced it. */
interface Ending {
  nextFrom: string | null;
  superseded: boolean;
}
const OPEN: Ending = { nextFrom: null, superseded: false };

const TERMS_SELECT = {
  commercialModel: true,
  feePaise: true,
  feeBasisPoints: true,
  minFeePaise: true,
  feeBase: true,
  feeRules: true,
} satisfies Prisma.ClientSelect;

function respond(row: Row, end: Ending): FeeRevisionResponse {
  const { feeRules, effectiveFrom, decidedAt, createdAt, ...rest } = row;
  const terms = termsOf({ ...row, feeRules });
  return {
    id: rest.id,
    clientId: rest.clientId,
    effectiveFrom: fromDbDate(effectiveFrom),
    effectiveTo:
      rest.status === 'APPROVED' && !end.superseded
        ? endsOnBefore(end.nextFrom)
        : null,
    superseded: rest.status === 'APPROVED' && end.superseded,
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
/** Clients read per page by the sync job. */
const SYNC_PAGE_SIZE = 200;

/** What one `syncDue` pass did. */
export interface SyncDueResult {
  updated: number;
  failed: number;
}

@Injectable()
export class FeeRevisionsService {
  private readonly logger = new Logger(FeeRevisionsService.name);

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
    const { rows, total, endings } = await this.prisma.$transaction(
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
        return { rows, total, endings: await this.endings(tx, rows) };
      },
      READ_TRANSACTION,
    );
    return {
      items: rows.map((r) => respond(r, endings.get(r.id) ?? OPEN)),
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
        await this.assertModelFits(tx, clientId, terms);
        return this.createPending(
          tx,
          caller,
          clientId,
          terms,
          dto.effectiveFrom,
          dto.reason,
        );
      });
      return respond(row, OPEN);
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw new ConflictException(
          'This client already has a fee revision waiting for a decision.',
        );
      }
      throw error;
    }
  }

  /**
   * Adds a PENDING revision of `terms` from `effectiveFrom` (day not in the past, valid terms: the
   * caller checked) with its first log row. Refuses terms already in force that day and a second
   * open revision. The caller holds the client lock and has checked scope. Used by `request` and by
   * a rate escalation proposing its next occurrence (T-908, D-363), so both go through one rule.
   */
  async createPending(
    tx: Prisma.TransactionClient,
    caller: Caller,
    clientId: string,
    terms: CommercialTerms,
    effectiveFrom: string,
    reason: string,
  ): Promise<Row> {
    await this.ensureBaseline(tx, clientId);
    const inForce = await this.inForce(clientId, effectiveFrom, tx);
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
    const row = await tx.clientFeeRevision.create({
      data: {
        ...this.columns(terms),
        clientId,
        effectiveFrom: toDbDate(effectiveFrom),
        reason,
        requestedById: caller.id,
        changes: {
          create: {
            fromStatus: null,
            toStatus: 'PENDING',
            note: reason,
            changedById: caller.id,
          },
        },
      },
      select: SELECT,
    });
    await this.notifyAsked(tx, caller, clientId, effectiveFrom);
    return row;
  }

  /** Cancels the client's open PENDING revision, if any, with a log row. The caller holds the client lock. */
  async cancelPending(
    tx: Prisma.TransactionClient,
    caller: Caller,
    clientId: string,
    note: string,
  ): Promise<void> {
    const open = await tx.clientFeeRevision.findMany({
      where: { clientId, status: 'PENDING' },
      select: { id: true },
    });
    for (const { id } of open) {
      const { count } = await tx.clientFeeRevision.updateMany({
        where: { id, status: 'PENDING' },
        data: { status: 'CANCELLED', decisionNote: note },
      });
      if (count === 0) continue;
      await tx.clientFeeRevisionChange.create({
        data: {
          revisionId: id,
          fromStatus: 'PENDING',
          toStatus: 'CANCELLED',
          note,
          changedById: caller.id,
        },
      });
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
      orderBy: [
        { effectiveFrom: 'desc' },
        { decidedAt: 'desc' },
        { id: 'desc' },
      ],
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

  /**
   * The month cut at every approved revision that starts inside it (T-1017, D-1141): each stretch with the terms in
   * force on its days. Terms in force on the month's first day open the month; a client with none then (its first
   * revision starts mid-month) is priced whole on the last day's terms, as before. Null when no terms apply at all.
   * **Not scoped**, like `inForce`.
   */
  async partsOf(
    clientId: string,
    month: string,
    db: Db = this.prisma,
  ): Promise<{
    first: FeeInForce;
    parts: {
      from: string;
      days: number;
      terms: CommercialTerms;
      revisionId: string | null;
    }[];
    /** A revision inside the month changes the fee model: the month cannot be priced as one (T-1017). */
    modelChanges: boolean;
  } | null> {
    const monthFirst = `${month}-01`;
    const monthLast = monthEndOf(monthFirst);
    const monthDays = daysBetween(monthFirst, monthLast) + 1;
    // An ACTIVE payroll staffing agreement with fee terms that covers the month prices it whole (T-1920, D-2020).
    const agreed = await agreementPricingFor(
      db,
      clientId,
      'PAYROLL_STAFFING',
      monthFirst,
    );
    if (agreed) {
      return {
        first: {
          revisionId: null,
          effectiveFrom: agreed.effectiveOn,
          effectiveTo: null,
          terms: agreed.terms,
          decidedById: null,
        },
        parts: [
          {
            from: monthFirst,
            days: monthDays,
            terms: agreed.terms,
            revisionId: null,
          },
        ],
        modelChanges: false,
      };
    }
    const atFirst = await this.inForce(clientId, monthFirst, db);
    if (!atFirst) {
      const atLast = await this.inForce(clientId, monthLast, db);
      return atLast
        ? {
            first: atLast,
            parts: [
              {
                from: monthFirst,
                days: monthDays,
                terms: atLast.terms,
                revisionId: atLast.revisionId,
              },
            ],
            modelChanges: false,
          }
        : null;
    }
    const starts = await db.clientFeeRevision.findMany({
      where: {
        clientId,
        status: 'APPROVED',
        effectiveFrom: {
          gt: toDbDate(monthFirst),
          lte: toDbDate(monthLast),
        },
      },
      select: { effectiveFrom: true },
      distinct: ['effectiveFrom'],
      orderBy: { effectiveFrom: 'asc' },
      take: 31,
    });
    const days = [
      monthFirst,
      ...starts.map((r) => fromDbDate(r.effectiveFrom)),
    ];
    const parts: {
      from: string;
      days: number;
      terms: CommercialTerms;
      revisionId: string | null;
    }[] = [];
    for (const [i, from] of days.entries()) {
      const found = i === 0 ? atFirst : await this.inForce(clientId, from, db);
      if (!found) return null;
      const next = days[i + 1];
      parts.push({
        from,
        days: next ? daysBetween(from, next) : daysBetween(from, monthLast) + 1,
        terms: found.terms,
        revisionId: found.revisionId,
      });
    }
    return {
      first: atFirst,
      parts,
      modelChanges: parts.some((p) => p.terms.model !== atFirst.terms.model),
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
   * Sets each client's `feePaise` in place to the fee in force on `day`, for callers that bill from a
   * loaded row (invoices, incentives): the `clients` column only follows a later-dated revision when
   * a write runs, so a reader must not trust it (D-337). Reads only. A client with no answer keeps
   * its column. Pass `tx` inside a transaction. Answers each client's terms in force (T-1797, D-2230), which price a
   * joining by `expectedAmount`; null when none are in force on the day.
   */
  async applyInForce(
    clients: { id: string; feePaise: number | null }[],
    day: string,
    db: Db = this.prisma,
  ): Promise<Map<string, CommercialTerms | null>> {
    const fees = new Map<string, number | null>();
    const termsById = new Map<string, CommercialTerms | null>();
    for (const client of clients) {
      if (!fees.has(client.id)) {
        const found = await this.inForce(client.id, day, db);
        // A recruitment agreement in force with a flat fee wins over the client's own fee (T-1920, D-2020).
        const agreed = await agreementPricingFor(
          db,
          client.id,
          'RECRUITMENT',
          `${day.slice(0, 7)}-01`,
        );
        fees.set(
          client.id,
          agreed?.terms.model === 'FLAT' && agreed.terms.feePaise !== null
            ? agreed.terms.feePaise
            : found
              ? found.terms.feePaise
              : client.feePaise,
        );
        // The terms a joining is priced on (T-1797, D-2230): a recruitment agreement's percentage wins like its flat
        // fee does; else the client's terms in force on the day.
        termsById.set(
          client.id,
          agreed?.terms.model === 'PERCENT_OF_CTC' ||
            (agreed?.terms.model === 'FLAT' && agreed.terms.feePaise !== null)
            ? agreed.terms
            : (found?.terms ?? null),
        );
      }
      client.feePaise = fees.get(client.id) ?? null;
    }
    return termsById;
  }

  /**
   * Makes the client's live terms the ones in force today. A revision that starts on a later day
   * only reaches the `clients` row when its day arrives; the write paths (`ClientCommercialService.set`,
   * a revision request) call this first so they compare against the right terms. Reads never write
   * (D-337). Under the client lock the row is compared again, so two callers write one snapshot.
   */
  async syncToday(clientId: string): Promise<void> {
    await this.syncTodayAt(clientId, indiaDay(new Date()));
  }

  /** `syncToday` on a given day; true when the row was changed. */
  private async syncTodayAt(clientId: string, day: string): Promise<boolean> {
    return this.prisma.$transaction(async (tx) => {
      await lockClient(tx, clientId);
      const due = await this.inForce(clientId, day, tx);
      if (!due || due.revisionId === null || due.decidedById === null)
        return false;
      const live = await tx.client.findUniqueOrThrow({
        where: { id: clientId },
        select: TERMS_SELECT,
      });
      if (sameTerms(termsOf(live), due.terms)) return false;
      await applyTerms(tx, clientId, due.terms, due.decidedById);
      return true;
    });
  }

  /**
   * The hourly job (T-1041, D-893): runs `syncToday` for every live client that has an approved revision
   * whose day has come, so the `clients` row, the list and the sheet show the fee in force today without
   * anyone saving. Idempotent (a client already on the terms in force is untouched), so any number of
   * ticks or instances write once. A normal pass looks only at revisions starting yesterday or today (a
   * catch-up window that covers a missed tick); `full` looks at every past revision and is the rarer pass
   * (the runner makes one per day). Before taking the client lock the terms are compared without a
   * transaction, so a client already in sync costs two reads and no lock. A client that fails is logged
   * (client id and error name only), counted and skipped; the rest go on. `pageSize` is the page of
   * clients read at a time.
   */
  async syncDue(
    now: Date = new Date(),
    options: { full?: boolean; pageSize?: number } = {},
  ): Promise<SyncDueResult> {
    const today = indiaDay(now);
    const pageSize = options.pageSize ?? SYNC_PAGE_SIZE;
    const from = toDbDate(addDays(today, -1));
    const result: SyncDueResult = { updated: 0, failed: 0 };
    let after: string | undefined;
    for (;;) {
      const page = await this.prisma.clientFeeRevision.findMany({
        where: {
          status: 'APPROVED',
          effectiveFrom: {
            lte: toDbDate(today),
            ...(options.full ? {} : { gte: from }),
          },
          client: { archivedAt: null },
          ...(after ? { clientId: { gt: after } } : {}),
        },
        distinct: ['clientId'],
        orderBy: { clientId: 'asc' },
        take: pageSize,
        select: { clientId: true },
      });
      for (const { clientId } of page) {
        try {
          if (await this.inSync(clientId, today)) continue;
          if (await this.syncTodayAt(clientId, today)) result.updated += 1;
        } catch (error) {
          result.failed += 1;
          this.logger.error(
            `Fee revision sync failed for client ${clientId}: ${error instanceof Error ? error.name : 'unknown error'}`,
          );
        }
      }
      if (page.length < pageSize) break;
      after = page[page.length - 1]?.clientId;
    }
    if (result.failed > 0) {
      this.logger.warn(
        `Fee revision sync: ${result.updated} updated, ${result.failed} failed`,
      );
    }
    return result;
  }

  /** True when the live row already holds the terms in force on `day` (read without a lock; `syncTodayAt` re-checks under it). */
  private async inSync(clientId: string, day: string): Promise<boolean> {
    const due = await this.inForce(clientId, day);
    if (!due || due.revisionId === null || due.decidedById === null)
      return true;
    const live = await this.prisma.client.findUnique({
      where: { id: clientId },
      select: TERMS_SELECT,
    });
    return !live || sameTerms(termsOf(live), due.terms);
  }

  /**
   * Records `terms` as an APPROVED revision starting today and makes them the live terms: the
   * Owner's direct edit (`PUT .../commercial-terms`). The caller holds the client lock.
   */
  async setNow(
    tx: Prisma.TransactionClient,
    clientId: string,
    terms: CommercialTerms,
    caller: Actor,
  ): Promise<void> {
    await this.recordApprovedToday(
      tx,
      clientId,
      terms,
      caller,
      'Set directly by the Owner.',
    );
    await applyTerms(tx, clientId, terms, caller.id);
  }

  /**
   * Records `terms` as an APPROVED revision starting today without touching the `clients` row: for
   * a write that has already changed the row itself (the client edit's flat fee). The caller holds
   * the client lock.
   */
  async recordApprovedToday(
    tx: Prisma.TransactionClient,
    clientId: string,
    terms: CommercialTerms,
    caller: Actor,
    reason: string,
  ): Promise<void> {
    await this.ensureBaseline(tx, clientId);
    await tx.clientFeeRevision.create({
      data: {
        ...this.columns(terms),
        clientId,
        effectiveFrom: toDbDate(indiaDay(new Date())),
        status: 'APPROVED',
        reason,
        requestedById: caller.id,
        decidedById: caller.id,
        decidedAt: new Date(),
        changes: {
          create: {
            fromStatus: null,
            toStatus: 'APPROVED',
            note: reason,
            changedById: caller.id,
          },
        },
      },
      select: { id: true },
    });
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
  async ensureBaseline(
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
      // The service type may have changed since the request (T-2344a).
      if (to === 'APPROVED')
        await this.assertModelFits(tx, found.clientId, termsOf(current));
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
      if (to === 'APPROVED' || to === 'REJECTED') {
        await this.notifyDecided(tx, caller, updated, to);
      }
      const endings = await this.endings(tx, [updated]);
      return { updated, end: endings.get(found.id) ?? OPEN };
    });
    return respond(row.updated, row.end);
  }

  /**
   * Tells the Owners and the client's Manager that a revision waits for a decision (T-1016, D-470): the
   * caller never hears of their own request, an archived person is skipped, and another Manager hears
   * nothing. The message names the client and the day, never a rate. Runs in the request's transaction.
   */
  private async notifyAsked(
    tx: Prisma.TransactionClient,
    caller: Caller,
    clientId: string,
    effectiveFrom: string,
  ): Promise<void> {
    const client = await tx.client.findUniqueOrThrow({
      where: { id: clientId },
      select: { name: true, managerId: true },
    });
    const people = await tx.user.findMany({
      where: {
        ...inAgency(caller),
        archivedAt: null,
        id: { not: caller.id },
        OR: [{ role: 'BOSS' }, { id: client.managerId }],
      },
      select: { id: true },
    });
    await createNotifications(
      tx,
      people.map((p) => ({
        userId: p.id,
        kind: 'FEE_REVISION_ASKED' as const,
        clientId,
        message: `${caller.name} asked to change the fee terms of ${client.name} from ${sentenceDay(effectiveFrom)}.`,
      })),
    );
  }

  /**
   * Tells the requester the decision (T-1016, D-470): nobody when they decided it themselves (a solo
   * Owner), when they are archived, or when they are a Manager who no longer runs the client (it was
   * reassigned, so the notice's link would open a sheet outside their scope). The Owner is always told.
   */
  private async notifyDecided(
    tx: Prisma.TransactionClient,
    caller: Caller,
    revision: Row,
    to: 'APPROVED' | 'REJECTED',
  ): Promise<void> {
    const requesterId = revision.requestedBy.id;
    if (requesterId === caller.id) return;
    const [client, requester] = await Promise.all([
      tx.client.findUniqueOrThrow({
        where: { id: revision.clientId },
        select: { name: true, managerId: true },
      }),
      tx.user.findUniqueOrThrow({
        where: { id: requesterId },
        select: { role: true, archivedAt: true },
      }),
    ]);
    if (requester.archivedAt) return;
    if (!isOwner(requester.role) && client.managerId !== requesterId) return;
    const note = revision.decisionNote ? ` ${revision.decisionNote}` : '';
    await createNotifications(tx, [
      {
        userId: requesterId,
        kind: 'FEE_REVISION_DECIDED' as const,
        clientId: revision.clientId,
        message: `${caller.name} ${to === 'APPROVED' ? 'approved' : 'rejected'} your fee revision for ${client.name} from ${sentenceDay(fromDbDate(revision.effectiveFrom))}.${note}`,
      },
    ]);
  }

  /**
   * For each approved row: the day the next approved revision of the client starts, and whether a
   * later decision for the same day replaced it. The order is `inForce`'s (day, decision time, id),
   * so the list and the lookup agree.
   */
  private async endings(
    tx: Db,
    rows: { id: string; status: FeeRevisionStatus }[],
  ): Promise<Map<string, Ending>> {
    const ids = rows.filter((r) => r.status === 'APPROVED').map((r) => r.id);
    if (ids.length === 0) return new Map();
    const found = await tx.$queryRaw<
      { id: string; nextFrom: string | null; superseded: boolean }[]
    >`
      SELECT r."id",
        (SELECT MIN(n."effectiveFrom") FROM "client_fee_revisions" n
          WHERE n."clientId" = r."clientId" AND n."status" = 'APPROVED'
            AND n."effectiveFrom" > r."effectiveFrom")::text AS "nextFrom",
        EXISTS (SELECT 1 FROM "client_fee_revisions" o
          WHERE o."clientId" = r."clientId" AND o."status" = 'APPROVED'
            AND o."effectiveFrom" = r."effectiveFrom"
            AND (o."decidedAt", o."id") > (r."decidedAt", r."id")) AS "superseded"
      FROM "client_fee_revisions" r
      WHERE r."id" IN (${Prisma.join(ids)})`;
    return new Map(
      found.map((r) => [
        r.id,
        { nextFrom: r.nextFrom, superseded: r.superseded },
      ]),
    );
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

  /** 400 when the fee model is not of the client's service type, as on create (T-2344a, D-22344). */
  private async assertModelFits(
    tx: Pick<Prisma.TransactionClient, 'client'>,
    clientId: string,
    terms: CommercialTerms,
  ): Promise<void> {
    const { serviceType } = await tx.client.findUniqueOrThrow({
      where: { id: clientId },
      select: { serviceType: true },
    });
    const refusal = commercialModelRefusal(terms.model, serviceType);
    if (refusal) throw new BadRequestException(refusal);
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
