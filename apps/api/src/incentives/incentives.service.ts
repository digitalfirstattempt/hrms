import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import {
  canApproveIncentives,
  canSeeRequirementFee,
  isRecruiter,
  isTeamLead,
  type IncentiveStatus,
} from '@fa/shared';
import type { SessionUser } from '../auth/dto/session-user.response.js';
import { inAgency } from '../common/agency.js';
import { incentiveScope } from '../common/data-scope.js';
import { fromDbDate, indiaDay, toDbDate } from '../common/date-only.js';

import { pageArgs, type PaginationQuery } from '../common/pagination.query.js';
import { PERSON_SELECT } from '../common/person-summary.response.js';
import { READ_TRANSACTION } from '../common/transaction-options.js';
import { FeeRevisionsService } from '../clients/fee-revisions.service.js';
import type { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type { ListIncentivesQuery } from './dto/list-incentives.query.js';
import type { PayIncentiveDto } from './dto/pay-incentive.dto.js';
import type { ExpectedIncentivePage } from './dto/expected-incentive.response.js';
import type {
  IncentivePage,
  IncentiveRefreshResponse,
  IncentiveResponse,
  IncentiveTotals,
} from './dto/incentive.response.js';
import {
  claimSeats,
  expectedIncentivesOf,
  loadExpectedJoiningsWhere,
} from './incentive-expected.js';
import { readsIncentiveOf } from './incentive-price.js';
import {
  INCENTIVE_PAYSLIP_SELECT,
  incentivePayslip,
} from './incentive-payslip.js';
import { joiningStatusOf } from './incentive-joining-status.js';
import { IncentiveRaiseService } from './incentive-raise.service.js';
import {
  applyDropIncentiveRule,
  COUNTED_JOINING,
  INCENTIVE_CHANGED,
} from './incentive-sync.js';
import { restoreAfterSlab, slabIncentiveIdsOf } from './slab-seat.js';
import { createNotifications } from '../common/create-notifications.js';
import type { EarningsSummaryResponse } from '../common/earnings.response.js';
import { ruledDropOf } from '../vendor-payouts/payout-drop-rule.js';
import { emptyBuckets } from '../vendor-payouts/payout-earnings.js';
import {
  addIncentive,
  earningsIncentive,
  INCENTIVE_EARNINGS_SELECT,
  incentivesStanding,
} from './incentive-earnings.js';
import { incentiveApprovedMessage } from '../notifications/incentive-notices.service.js';

type Caller = Pick<SessionUser, 'id' | 'name' | 'role' | 'agencyId'>;

/** Incentives read per batch by `earnings`. */
const EARNINGS_BATCH = 500;

const NOT_FOUND = 'This incentive was not found.';

const OPEN_STATUSES = ['PENDING', 'APPROVED', 'PAID'] as const;

/** The fields of `IncentiveResponse`; the fee a percent incentive was worked out from only for the roles that read fees. */
export function incentiveSelect(caller: Caller) {
  return {
    id: true,
    code: true,
    ruleName: true,
    kind: true,
    recipient: { select: PERSON_SELECT },
    joining: {
      select: {
        // The client's invoice lines of the seat, for `payoutBucket` (T-2563); its `replacementCases` are the FULFILLED
        // ones, which `joiningStatusOf` counts too.
        ...INCENTIVE_EARNINGS_SELECT.joining.select,
        joiningDate: true,
        activeSince: true,
        droppedOn: true,
        submission: {
          select: {
            ...INCENTIVE_EARNINGS_SELECT.joining.select.submission.select,
            candidate: { select: { id: true, code: true, name: true } },
          },
        },
      },
    },
    month: true,
    basisPoints: true,
    ratePaise: true,
    ...(canSeeRequirementFee(caller.role) && { feePaise: true }),
    joiningCount: true,
    topUpSeq: true,
    amountPaise: true,
    amountBeforeDropPaise: true,
    dueOn: true,
    receiptOn: true,
    status: true,
    heldAt: true,
    holdReason: true,
    approvedBy: { select: PERSON_SELECT },
    reason: true,
    paidVia: true,
    paidOn: true,
    method: true,
    reference: true,
    payslip: { select: INCENTIVE_PAYSLIP_SELECT },
    createdAt: true,
  } satisfies Prisma.IncentiveSelect;
}

type IncentiveRow = Prisma.IncentiveGetPayload<{
  select: ReturnType<typeof incentiveSelect>;
}> & { feePaise?: number | null };

/** `today` is the India day (`YYYY-MM-DD`) that `payoutBucket` is read on. */
function toResponse(row: IncentiveRow, today: string): IncentiveResponse {
  const {
    joining,
    month,
    dueOn,
    receiptOn,
    paidOn,
    createdAt,
    feePaise,
    heldAt,
    payslip,
    ...fields
  } = row;
  return {
    ...fields,
    onHold: heldAt !== null,
    candidate: joining?.submission.candidate ?? null,
    joiningDate: joining ? fromDbDate(joining.joiningDate) : null,
    joiningStatus: joining ? joiningStatusOf(joining) : null,
    month: fromDbDate(month).slice(0, 7),
    feePaise: feePaise ?? null,
    dueOn: fromDbDate(dueOn),
    payoutBucket: (OPEN_STATUSES as readonly IncentiveStatus[]).includes(
      row.status,
    )
      ? incentivesStanding([earningsIncentive(row)], today).bucket
      : null,
    receiptOn: fromDbDate(receiptOn),
    paidOn: fromDbDate(paidOn),
    payslip: payslip && incentivePayslip(payslip),
    createdAt: createdAt.toISOString(),
  };
}

/**
 * Incentives as people read and settle them (T-783, D-119). They are raised by
 * `IncentiveRaiseService` and lapsed by `incentive-sync.ts`; the Owner and Managers approve,
 * reject and cancel (a Manager only inside their chain, never their own), the Owner and Accounts
 * pay by hand and reverse a hand payment, and the monthly payroll run pays the rest on the
 * payslip (`incentive-payroll.ts`). Every status change is a guarded update on the old status plus
 * one `incentive_events` row in one transaction, so a race is a 409.
 */
@Injectable()
export class IncentivesService {
  private readonly logger = new Logger(IncentivesService.name);

  /** The read sweeps running now, by agency (an approver's) or agency and recipient (`raiseOnRead`). */
  private readonly sweeps = new Map<string, Promise<void>>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly raiser: IncentiveRaiseService,
    private readonly revisions: FeeRevisionsService,
  ) {}

  /**
   * The caller's own incentives (recipient = the caller, whatever their scope) in five buckets (and a signed adjusted figure, T-2304) tied to the client's
   * receipts (T-2155, Excel FLOW-049, D-22155c, `addIncentive`). Every row is read in id batches so the sums never depend
   * on a page. Nobody else's money is read: a Manager or the Owner gets their own (usually none). Expected also holds
   * what receipts-basis rules will pay on the caller's invoiced joinings not raised yet (T-2222, D-22222). A Team Lead's
   * or Recruiter's read first raises their own matured incentives (`raiseOnRead`, T-2497, D-22497), so the figures never
   * wait for an approver to open Incentives.
   */
  async earnings(
    caller: Pick<Caller, 'id' | 'agencyId' | 'role'>,
    now: Date = new Date(),
  ): Promise<EarningsSummaryResponse> {
    if (isTeamLead(caller.role) || isRecruiter(caller.role)) {
      await this.raiseOnRead(caller, now);
    }
    const today = indiaDay(now);
    const buckets = emptyBuckets();
    let cursor: string | undefined;
    for (;;) {
      const rows = await this.prisma.incentive.findMany({
        where: {
          recipientId: caller.id,
          status: { in: ['PENDING', 'APPROVED', 'PAID'] },
        },
        select: INCENTIVE_EARNINGS_SELECT,
        orderBy: { id: 'asc' },
        take: EARNINGS_BATCH,
        ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
      });
      for (const row of rows)
        addIncentive(buckets, earningsIncentive(row), today);
      if (rows.length < EARNINGS_BATCH) break;
      cursor = rows[rows.length - 1]?.id;
    }
    // Receipts-basis rules raise only on a sweep after the client pays: what they will pay on invoiced joinings counts too.
    await this.raiser.forecastOnReceipts(caller, today, buckets);
    // An incentive cancelled after it was approved is money taken back: the adjusted figure (T-2304, D-22304).
    const reversed = await this.prisma.incentive.aggregate({
      where: {
        recipientId: caller.id,
        status: 'CANCELLED',
        approvedAt: { not: null },
      },
      _sum: { amountPaise: true },
    });
    buckets.adjustedPaise = -(reversed._sum.amountPaise ?? 0);
    return { ...buckets, asOf: today };
  }

  /**
   * Incentives in the caller's scope, latest due day first, with what is pending, approved and paid
   * over every match. The read first raises whatever has matured since (idempotent, `raiseOnRead`): an approver's for
   * the whole agency, a Team Lead's or Recruiter's for their own rows (T-2497, D-22497), Accounts' nothing.
   */
  async list(
    caller: Caller,
    query: ListIncentivesQuery,
    now: Date = new Date(),
  ): Promise<IncentivePage> {
    if (
      canApproveIncentives(caller.role) ||
      isTeamLead(caller.role) ||
      isRecruiter(caller.role)
    ) {
      await this.raiseOnRead(caller, now);
    }
    const filters: Prisma.IncentiveWhereInput[] = [incentiveScope(caller)];
    if (query.month) filters.push({ month: toDbDate(`${query.month}-01`) });
    if (query.status) filters.push({ status: query.status });
    if (query.recipientId) filters.push({ recipientId: query.recipientId });
    if (query.candidateId) {
      // A monthly slab row has no joining: the ones that counted this candidate come as ids (T-2138).
      const slabIds = await slabIncentiveIdsOf(
        this.prisma,
        { id: query.candidateId, ...inAgency(caller) },
        (seats) =>
          claimSeats(
            this.prisma,
            this.revisions,
            caller.agencyId,
            seats,
            indiaDay(now),
          ),
      );
      filters.push({
        OR: [
          { joining: { submission: { candidateId: query.candidateId } } },
          { id: { in: slabIds } },
        ],
      });
    }
    if (query.q) {
      const contains = { contains: query.q, mode: 'insensitive' } as const;
      filters.push({
        OR: [
          { recipient: { name: contains } },
          { ruleName: contains },
          { joining: { submission: { candidate: { name: contains } } } },
        ],
      });
    }
    const where: Prisma.IncentiveWhereInput = { AND: filters };
    const [rows, total, groups] = await this.prisma.$transaction(
      async (tx) =>
        Promise.all([
          tx.incentive.findMany({
            where,
            select: incentiveSelect(caller),
            orderBy: [{ dueOn: 'desc' }, { id: 'asc' }],
            ...pageArgs(query),
          }),
          tx.incentive.count({ where }),
          tx.incentive.groupBy({
            by: ['status'],
            where: { AND: [where, { status: { in: [...OPEN_STATUSES] } }] },
            _sum: { amountPaise: true },
            _count: { _all: true },
          }),
        ]),
      READ_TRANSACTION,
    );
    return {
      items: rows.map((row) => toResponse(row, indiaDay(now))),
      total,
      page: query.page,
      pageSize: query.pageSize,
      totals: totalsOf(groups),
    };
  }

  /**
   * What is still to come (T-2514, D-22514): the joined candidates with an incentive the raise has not written yet for
   * someone the caller reads on this page (`incentiveScope`'s people), oldest joining first, with who, how much and
   * when. Read only and in no total of `list` or `earnings`. What has matured is raised first, so it shows as its real
   * row and not here. `q` matches the candidate, their Recruiter or the Recruiter's Team Lead. Only the page's joinings are priced.
   */
  async expected(
    caller: Caller,
    query: PaginationQuery,
    now: Date = new Date(),
  ): Promise<ExpectedIncentivePage> {
    await this.raiseOnRead(caller, now);
    const contains = { contains: query.q, mode: 'insensitive' } as const;
    const where: Prisma.JoiningWhereInput = {
      AND: [
        await loadExpectedJoiningsWhere(
          this.prisma,
          this.revisions,
          caller,
          now,
        ),
        ...(query.q
          ? [
              {
                OR: [
                  { submission: { candidate: { name: contains } } },
                  { submission: { owner: { name: contains } } },
                  {
                    submission: { owner: { reportsTo: { name: contains } } },
                  },
                ],
              },
            ]
          : []),
      ],
    };
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.joining.findMany({
        where,
        select: {
          id: true,
          joiningDate: true,
          submission: {
            select: {
              candidate: { select: { id: true, code: true, name: true } },
            },
          },
        },
        orderBy: [{ joiningDate: 'asc' }, { id: 'asc' }],
        ...pageArgs(query),
      }),
      this.prisma.joining.count({ where }),
    ]);
    const lines = await expectedIncentivesOf(
      this.prisma,
      this.revisions,
      caller,
      rows.map((row) => row.id),
      now,
      readsIncentiveOf,
    );
    return {
      items: rows.map((row) => ({
        joiningId: row.id,
        candidate: row.submission.candidate,
        joiningDate: fromDbDate(row.joiningDate),
        lines: lines.get(row.id) ?? [],
      })),
      total,
      page: query.page,
      pageSize: query.pageSize,
    };
  }

  /**
   * The sweep a read runs first (T-783, D-119; T-2497, D-22497): an approver's raises for the whole agency, anyone
   * else's only the rows they receive. Reads that arrive while the same sweep (same agency, same recipient) is running
   * wait for it instead of starting another, so the incentives tab's list and earnings, fired together, sweep once and
   * both read what it raised. A failed sweep must not turn the read into a 500: it is logged (the error name only) and
   * the next read or refresh raises what it missed.
   */
  private async raiseOnRead(
    caller: Pick<Caller, 'id' | 'agencyId' | 'role'>,
    now: Date,
  ): Promise<void> {
    const approver = canApproveIncentives(caller.role);
    const key = approver ? caller.agencyId : `${caller.agencyId}|${caller.id}`;
    let sweep = this.sweeps.get(key);
    if (!sweep) {
      sweep = this.sweep(caller, approver, now).finally(() =>
        this.sweeps.delete(key),
      );
      this.sweeps.set(key, sweep);
    }
    await sweep;
  }

  /** One guarded sweep of `raiseOnRead`: it never throws. */
  private async sweep(
    caller: Pick<Caller, 'id' | 'agencyId' | 'role'>,
    approver: boolean,
    now: Date,
  ): Promise<void> {
    try {
      if (approver) {
        await this.raiser.raise(caller.agencyId, now);
      } else {
        await this.raiser.raise(caller.agencyId, now, {
          recipient: { id: caller.id, role: caller.role },
        });
      }
    } catch (error) {
      this.logger.error(
        `Incentive raise failed: ${error instanceof Error ? error.name : 'unknown'}`,
      );
    }
  }

  /** Raises what has matured now (the same sweep a list does) and says how much. Owner and Manager. */
  async refresh(
    caller: Pick<Caller, 'agencyId'>,
    now: Date = new Date(),
  ): Promise<IncentiveRefreshResponse> {
    return this.raiser.raise(caller.agencyId, now);
  }

  /** Approves a pending incentive: the recipient is told. 403 for your own, 409 when it is not pending or its candidate left Joined. */
  async approve(
    caller: Caller,
    id: string,
    now: Date = new Date(),
  ): Promise<IncentiveResponse> {
    const found = await this.find(caller, id);
    this.assertNotOwn(caller, found.recipientId);
    this.assertStatus(found.status, ['PENDING'], 'approved');
    this.assertNotHeld(found.heldAt);
    await this.prisma.$transaction(async (tx) => {
      await this.assertStillCounted(tx, found.joiningId);
      await this.move(tx, id, ['PENDING'], {
        notHeld: true,
        data: {
          status: 'APPROVED',
          approvedById: caller.id,
          approvedAt: now,
        },
        event: { kind: 'APPROVED', to: 'APPROVED', note: null },
        byId: caller.id,
      });
      // The recipient is never the caller (checked above), so this never notifies the approver.
      await createNotifications(tx, [
        {
          userId: found.recipientId,
          kind: 'INCENTIVE_APPROVED',
          month: fromDbDate(found.month).slice(0, 7),
          message: incentiveApprovedMessage({
            approverName: caller.name,
            code: found.code,
            amountPaise: found.amountPaise,
            ruleName: found.ruleName,
            month: fromDbDate(found.month).slice(0, 7),
            candidate: found.joining?.submission.candidate ?? null,
          }),
        },
      ]);
    });
    return this.findOne(caller, id);
  }

  /** Rejects a pending incentive with a reason; it is not raised again. */
  async reject(
    caller: Caller,
    id: string,
    reason: string,
  ): Promise<IncentiveResponse> {
    const found = await this.find(caller, id);
    this.assertNotOwn(caller, found.recipientId);
    this.assertStatus(found.status, ['PENDING'], 'rejected');
    await this.prisma.$transaction(async (tx) => {
      await this.move(tx, id, ['PENDING'], {
        data: {
          status: 'REJECTED',
          reason,
          heldAt: null,
          holdReason: null,
        },
        event: { kind: 'REJECTED', to: 'REJECTED', note: reason },
        byId: caller.id,
      });
      await this.settleAfterSlab(tx, caller, found);
    });
    return this.findOne(caller, id);
  }

  /** Cancels a pending or approved incentive (an early leaver still at Joined, a slab month that no longer holds). A paid one stays paid. */
  async cancel(
    caller: Caller,
    id: string,
    reason: string,
  ): Promise<IncentiveResponse> {
    const found = await this.find(caller, id);
    this.assertNotOwn(caller, found.recipientId);
    this.assertStatus(found.status, ['PENDING', 'APPROVED'], 'cancelled');
    await this.prisma.$transaction(async (tx) => {
      await this.move(tx, id, ['PENDING', 'APPROVED'], {
        data: {
          status: 'CANCELLED',
          reason,
          heldAt: null,
          holdReason: null,
        },
        event: { kind: 'CANCELLED', to: 'CANCELLED', note: reason },
        byId: caller.id,
      });
      await this.settleAfterSlab(tx, caller, found);
    });
    return this.findOne(caller, id);
  }

  /**
   * Pays an approved incentive by hand, outside payroll (D-119): the whole amount, on `paidOn` (not
   * in the future, not before the day it was approved), with the method and a reference. 409 when it is
   * not approved or its candidate left Joined, 403 for your own.
   */
  async pay(
    caller: Caller,
    id: string,
    dto: PayIncentiveDto,
    now: Date = new Date(),
  ): Promise<IncentiveResponse> {
    const today = indiaDay(now);
    if (dto.paidOn > today) {
      throw new BadRequestException("The date paid can't be in the future.");
    }
    const found = await this.find(caller, id);
    this.assertNotOwn(caller, found.recipientId);
    this.assertStatus(found.status, ['APPROVED'], 'paid');
    this.assertNotHeld(found.heldAt);
    const approvedDay = found.approvedAt ? indiaDay(found.approvedAt) : null;
    if (approvedDay && dto.paidOn < approvedDay) {
      throw new BadRequestException(
        "The date paid can't be before the day it was approved.",
      );
    }
    await this.prisma.$transaction(async (tx) => {
      await this.assertStillCounted(tx, found.joiningId);
      await this.move(tx, id, ['APPROVED'], {
        notHeld: true,
        data: {
          status: 'PAID',
          paidVia: 'DIRECT',
          paidOn: toDbDate(dto.paidOn),
          method: dto.method,
          reference: dto.reference ?? null,
          paidById: caller.id,
        },
        event: { kind: 'PAID', to: 'PAID', note: null },
        byId: caller.id,
      });
    });
    return this.findOne(caller, id);
  }

  /**
   * Reverses a payment made by hand (a mistake is reversed and recorded again): back to approved,
   * the payment cleared, the reason on the event. One paid on a payslip is reversed by voiding that
   * payslip, so it is a 409 here.
   */
  async reverse(
    caller: Caller,
    id: string,
    reason: string,
  ): Promise<IncentiveResponse> {
    const found = await this.find(caller, id);
    this.assertNotOwn(caller, found.recipientId);
    this.assertStatus(found.status, ['PAID'], 'reversed');
    if (found.paidVia === 'PAYSLIP') {
      throw new ConflictException(
        'This incentive was paid on a payslip. Void that payslip to take it back.',
      );
    }
    await this.prisma.$transaction((tx) =>
      this.move(tx, id, ['PAID'], {
        data: {
          status: 'APPROVED',
          paidVia: null,
          paidOn: null,
          method: null,
          reference: null,
          paidById: null,
        },
        event: { kind: 'REVERSED', to: 'APPROVED', note: reason },
        byId: caller.id,
      }),
    );
    return this.findOne(caller, id);
  }

  /**
   * A monthly slab row that no longer stands gives the seats it had taken their own incentive back (`restoreAfterSlab`,
   * T-2552a). When the one in such a seat has dropped meanwhile, the client's drop rule decides what of it is kept.
   */
  private async settleAfterSlab(
    tx: Prisma.TransactionClient,
    caller: Caller,
    row: Awaited<ReturnType<IncentivesService['find']>>,
  ): Promise<void> {
    if (row.kind !== 'SLAB' || row.joiningId !== null || !row.month) return;
    if (!row.rule) return;
    const seats = await restoreAfterSlab(
      tx,
      {
        recipientId: row.recipientId,
        month: row.month,
        side: row.rule.roleScope,
      },
      caller.id,
    );
    for (const { latest, earlier } of seats) {
      const drop = await ruledDropOf(tx, latest, {
        id: caller.id,
        agencyId: caller.agencyId,
        now: new Date(),
      });
      if (!drop) continue;
      await applyDropIncentiveRule(tx, {
        ...drop.placement,
        rule: drop.rule,
        joiningId: latest,
        userId: caller.id,
        earlier,
      });
    }
  }

  /** What a write needs to know about an incentive in the caller's scope, or 404. */
  private async find(caller: Caller, id: string) {
    const row = await this.prisma.incentive.findFirst({
      where: { AND: [{ id }, incentiveScope(caller)] },
      select: {
        status: true,
        recipientId: true,
        joiningId: true,
        month: true,
        kind: true,
        rule: { select: { roleScope: true } },
        ruleName: true,
        amountPaise: true,
        approvedAt: true,
        paidVia: true,
        heldAt: true,
        code: true,
        joining: {
          select: {
            submission: {
              select: { candidate: { select: { code: true, name: true } } },
            },
          },
        },
      },
    });
    if (!row) throw new NotFoundException(NOT_FOUND);
    return row;
  }

  /** The re-read after a write. */
  private async findOne(
    caller: Caller,
    id: string,
  ): Promise<IncentiveResponse> {
    const row = await this.prisma.incentive.findFirst({
      where: { AND: [{ id }, incentiveScope(caller)] },
      select: incentiveSelect(caller),
    });
    if (!row) throw new NotFoundException(NOT_FOUND);
    return toResponse(row, indiaDay(new Date()));
  }

  /** A dropped candidate's incentive waits for the replacement (T-1748, FLOW-048): it cannot be approved or paid meanwhile. */
  private assertNotHeld(heldAt: Date | null): void {
    if (heldAt) {
      throw new ConflictException(
        'This incentive is on hold because the candidate was dropped. It goes ahead when a replacement joins.',
      );
    }
  }

  private assertNotOwn(caller: Caller, recipientId: string): void {
    if (recipientId === caller.id) {
      throw new ForbiddenException("You can't decide on your own incentive.");
    }
  }

  private assertStatus(
    status: IncentiveStatus,
    allowed: readonly IncentiveStatus[],
    verb: string,
  ): void {
    if (allowed.includes(status)) return;
    throw new ConflictException(
      `This incentive is ${status.toLowerCase()}, so it can't be ${verb}.`,
    );
  }

  /** A per-joining incentive needs its candidate still at Joined, a dropped seat a replacement filled, or a drop under a paying client rule whose case is open or cancelled (`COUNTED_JOINING`, T-2367aaa); a slab month has no joining. */
  private async assertStillCounted(
    tx: Prisma.TransactionClient,
    joiningId: string | null,
  ): Promise<void> {
    if (joiningId === null) return;
    const counted = await tx.joining.count({
      where: { AND: [{ id: joiningId }, COUNTED_JOINING] },
    });
    if (counted === 0) {
      throw new ConflictException(
        "This candidate is no longer at Joined, so this incentive can't go ahead. Cancel it.",
      );
    }
  }

  /** The one write of a status change: guarded on the old status, then its event; a lost race is a 409. */
  private async move(
    tx: Prisma.TransactionClient,
    id: string,
    from: readonly IncentiveStatus[],
    change: {
      /** Approve and pay refuse a held incentive, also when the hold lands after the read (T-1748). */
      notHeld?: boolean;
      data: Prisma.IncentiveUncheckedUpdateManyInput;
      event: {
        kind: 'APPROVED' | 'REJECTED' | 'PAID' | 'REVERSED' | 'CANCELLED';
        to: IncentiveStatus;
        note: string | null;
      };
      byId: string;
    },
  ): Promise<void> {
    const current = await tx.incentive.findFirst({
      where: {
        id,
        status: { in: [...from] },
        ...(change.notHeld && { heldAt: null }),
      },
      select: { status: true },
    });
    if (!current) throw new ConflictException(INCENTIVE_CHANGED);
    // Guard on the status just read, so the event's fromStatus is the status the update really left.
    const { count } = await tx.incentive.updateMany({
      where: {
        id,
        status: current.status,
        ...(change.notHeld && { heldAt: null }),
      },
      data: change.data,
    });
    if (count === 0) throw new ConflictException(INCENTIVE_CHANGED);
    await tx.incentiveEvent.create({
      data: {
        incentiveId: id,
        kind: change.event.kind,
        fromStatus: current.status,
        toStatus: change.event.to,
        note: change.event.note,
        byId: change.byId,
      },
      select: { id: true },
    });
  }
}

function totalsOf(
  groups: {
    status: IncentiveStatus;
    _sum: { amountPaise: number | null };
    _count: { _all: number };
  }[],
): IncentiveTotals {
  const totals: IncentiveTotals = {
    pendingCount: 0,
    pendingPaise: 0,
    approvedCount: 0,
    approvedPaise: 0,
    paidCount: 0,
    paidPaise: 0,
  };
  for (const group of groups) {
    const paise = group._sum.amountPaise ?? 0;
    const count = group._count._all;
    if (group.status === 'PENDING') {
      totals.pendingCount = count;
      totals.pendingPaise = paise;
    } else if (group.status === 'APPROVED') {
      totals.approvedCount = count;
      totals.approvedPaise = paise;
    } else if (group.status === 'PAID') {
      totals.paidCount = count;
      totals.paidPaise = paise;
    }
  }
  return totals;
}
