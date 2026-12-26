import type { ClientDropPayoutRule, Stage } from '@fa/shared';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ConflictException } from '@nestjs/common';
import type { Prisma } from '../generated/prisma/client.js';
import {
  DROP_DAY_OUTSIDE_NOTE,
  DROP_HOLD_REASON as INCENTIVE_HOLD,
  DROP_RULE_KEPT_WHOLE_NOTE as INCENTIVE_KEPT_WHOLE,
  DROP_RULE_LAPSE_REASON,
  lapseIncentives,
  LEFT_JOINED_REASON,
  releaseIncentiveHold,
  REPLACEMENT_SEAT_REASON as INCENTIVE_SEAT_REASON,
  restoreLeftIncentives,
  SEAT_DROP_RULE_LAPSE_NOTE,
  SLAB_SEAT_REASON,
} from '../incentives/incentive-sync.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { DROP_RULE_KEPT_WHOLE_NOTE } from '../vendor-payouts/commission-engine.js';
import { PayoutLiabilityService } from '../vendor-payouts/payout-liability.service.js';
import {
  DROP_HOLD_REASON,
  HELD_BACK_WHOLE_REASON,
  DROP_RULE_NOTE,
  DROP_UNDONE_NOTE,
  lockSeatOf,
  priceRevenuePayouts,
  releaseDropHold,
  REPLACEMENT_SEAT_REASON,
  restoreLeftPayout,
  SEAT_DROP_RULE_NOTE,
  SEAT_SHARE_REASON,
  syncVendorPayout,
} from '../vendor-payouts/payout-sync.js';
import {
  notifyVendorJoined,
  notifyVendorPayoutChange,
} from '../vendor-payouts/vendor-joined-notices.js';
import {
  applyDropPayoutRule,
  reapplyDropPayoutRule,
} from './drop-after-joining.js';
import { ReplacementCasesService } from './replacement-cases.service.js';

// T-2546 (D-22546): what a whole seat pays when the replacement drops too, over the real incentive and payout writers and
// an in-memory store, so every sum is of real rows. A holds the seat first, C replaces A, D replaces C.
vi.mock('../vendor-payouts/vendor-joined-notices.js', () => ({
  notifyVendorJoined: vi.fn(),
  notifyVendorPayoutChange: vi.fn(),
}));
vi.mock('../vendor-payouts/payout-liability-notices.js', async (original) => ({
  ...(await original<object>()),
  notifyLiabilityClawback: vi.fn(),
}));

type Row = Record<string, unknown>;
const FULL = 3_000_000;
/** C joined on 1 Nov 2026 with 90 days: day 45 is half, day 90 the last one. */
const DAY = { 0: '2026-11-01', 30: '2026-12-01', 45: '2026-12-16' } as const;
const DAY_60 = '2026-12-31';
const LAST_DAY = '2027-01-30';
const LINKED = new Date('2026-11-01T06:00:00.000Z');
const BEFORE = new Date('2026-10-20T06:00:00.000Z');
const AFTER = new Date('2026-11-20T06:00:00.000Z');

/** The part of Prisma's `where` these writers send, over a row with its relations on it. */
function matches(row: Row, where: Row = {}): boolean {
  return Object.entries(where).every(([key, want]) => {
    if (want === undefined) return true;
    if (key === 'OR') return (want as Row[]).some((w) => matches(row, w));
    if (key === 'AND') return (want as Row[]).every((w) => matches(row, w));
    if (key === 'NOT') return !matches(row, want as Row);
    const has = row[key] ?? null;
    if (want === null || typeof want !== 'object') return has === want;
    const test = want as Row;
    if ('in' in test) {
      const day = (v: unknown) => (v instanceof Date ? v.getTime() : v);
      return (test.in as unknown[]).map(day).includes(day(has));
    }
    if ('notIn' in test) return !(test.notIn as unknown[]).includes(has);
    if ('not' in test) return has !== test.not;
    if ('isNot' in test) return has !== test.isNot;
    if ('gt' in test) return (has as number) > (test.gt as number);
    if ('lt' in test) return (has as Date) < (test.lt as Date);
    if ('gte' in test) return (has as Date) >= (test.gte as Date);
    if ('some' in test || 'none' in test) {
      const any = (w: unknown) =>
        (has as Row[]).some((r) => matches(r, w as Row));
      return (!test.some || any(test.some)) && (!test.none || !any(test.none));
    }
    if ('is' in test)
      return has !== null && matches(has as Row, test.is as Row);
    return has !== null && matches(has as Row, test);
  });
}

/** One table: reads give copies, as a database does. */
function table(rows: Row[], fresh: (data: Row) => Row = (data) => data) {
  const find = (where?: Row) => rows.filter((r) => matches(r, where));
  // A relation read with a `where` gives only its rows; the rest of a `select` is not needed here.
  const copy = (r: Row, select: Row = {}): Row => {
    const read: Row = { ...r };
    for (const [key, of] of Object.entries(select)) {
      const where = (of as { where?: Row }).where;
      if (where) read[key] = (r[key] as Row[]).filter((x) => matches(x, where));
    }
    return read;
  };
  const set = (where: Row, data: Row) => {
    const hit = find(where);
    for (const r of hit) Object.assign(r, data);
    return hit.length;
  };
  type Args = {
    where: Row;
    data: Row;
    orderBy?: Row;
    select?: Row;
    _sum?: Row;
    _max?: Row;
  };
  return {
    findMany: ({ where, select }: Args) =>
      Promise.resolve(find(where).map((r) => copy(r, select))),
    findFirst: ({ where, select, orderBy }: Args) => {
      const hit = find(where);
      // The newest first, where a read asks for it.
      if (orderBy?.code === 'desc')
        hit.sort((x, y) => Number(y.code) - Number(x.code));
      return Promise.resolve(hit.map((r) => copy(r, select))[0] ?? null);
    },
    findUniqueOrThrow: ({ where, select }: Args) =>
      Promise.resolve(find(where).map((r) => copy(r, select))[0]),
    findUnique: ({ where, select }: Args) =>
      Promise.resolve(find(where).map((r) => copy(r, select))[0] ?? null),
    count: ({ where }: Args) => Promise.resolve(find(where).length),
    updateMany: ({ where, data }: Args) =>
      Promise.resolve({ count: set(where, data) }),
    update: ({ where, data }: Args) => {
      set(where, data);
      return Promise.resolve({});
    },
    aggregate: ({ where, _sum, _max }: Args) => {
      const hit = find(where);
      const each = (keys: Row = {}, of: (n: number[]) => number) =>
        Object.fromEntries(
          Object.keys(keys).map((k) => [k, of(hit.map((r) => Number(r[k])))]),
        );
      return Promise.resolve({
        _sum: each(_sum, (n) => n.reduce((a, b) => a + b, 0)),
        _max: each(_max, (n) => Math.max(...n)),
      });
    },
    create: ({ data }: Args) => {
      const row = fresh({ id: `n-${rows.length + 1}`, ...data });
      rows.push(row);
      return Promise.resolve({ id: row.id });
    },
  };
}

const RECRUITER = { rule: { roleScope: 'RECRUITER' }, recipientId: 'rec' };
const TL = {
  ruleId: 'r-tl',
  rule: { roleScope: 'TL' },
  recipientId: 'tl',
};

/** The seat A, C (and D once linked), each candidate from the vendor `v-<letter>` or one vendor. */
function seat(opts: {
  rule: ClientDropPayoutRule;
  incentives?: Row[];
  payouts?: Row[];
  /** The stage of the replacement under the link's lock; Joined unless said. */
  stageAtLink?: Stage;
  /** Who replaced whom before the drop; A by C unless said. */
  links?: [string, string, Date][];
  /** A monthly slab row that counted this joining before it dropped (T-2545f). */
  slab?: { joiningId: string; tl?: boolean; status?: string };
  /** Every vendor is paid 10% of the client's fee by a job term (T-2545e). */
  percent?: boolean;
  /** Client invoice lines, newest last: the joining, its fee and the invoice. */
  lines?: { joiningId: string; feePaise: number; invoiceId: string }[];
}) {
  const stages: Record<string, Stage> = {};
  const invoiceLines: Row[] = (opts.lines ?? []).map((line) => ({
    id: `l-${line.invoiceId}`,
    ...line,
    invoice: { status: 'ISSUED', totalPaise: 100, offsetPaise: 0 },
  }));
  /** The newest line in force of a joining, as `SEAT_REVENUE_LINE` reads it. */
  const linesOf = (joiningId: string) =>
    invoiceLines
      .filter(
        (l) =>
          l.joiningId === joiningId && (l.invoice as Row).status === 'ISSUED',
      )
      .slice(-1);
  const incentiveEvents: Row[] = [];
  const payoutEvents: Row[] = [];
  const adjustments: Row[] = [];
  /** Liabilities are recorded one after another, after every link of the past (T-2545b). */
  const CLOCK = Date.parse('2027-06-01T00:00:00.000Z');
  let tick = 0;
  const liabilities: Row[] = [];
  const incentives: Row[] = [];
  const payouts: Row[] = [];
  const cases: Row[] = (opts.links ?? [['a', 'c', LINKED]]).map(
    ([from, to, closedAt]) => ({
      id: `case-${from}`,
      status: 'FULFILLED',
      originalJoiningId: from,
      replacementJoiningId: to,
      closedAt,
    }),
  );
  const addIncentive = (data: Row): Row => {
    const row: Row = {
      status: 'PENDING',
      amountPaise: FULL,
      amountBeforeDropPaise: null,
      ruleId: 'r-1',
      receiptOn: null,
      topUpSeq: 0,
      reason: null,
      heldAt: null,
      holdReason: null,
      approvedAt: null,
      ...RECRUITER,
      ...(data.recipientId === 'tl' ? TL : {}),
      ...data,
    };
    row.recipient = { role: row.recipientId === 'tl' ? 'TL' : 'RECRUITER' };
    Object.defineProperty(row, 'joining', {
      enumerable: true,
      get: () => ({
        id: row.joiningId,
        submissionId: `s-${row.joiningId as string}`,
      }),
    });
    Object.defineProperty(row, 'events', {
      enumerable: true,
      get: () => incentiveEvents.filter((e) => e.incentiveId === row.id),
    });
    return row;
  };
  const addAdjustment = (data: Row): Row => {
    const row: Row = { nettedLiability: null, offset: null, ...data };
    Object.defineProperty(row, 'liability', {
      enumerable: true,
      get: () => liabilities.find((l) => l.adjustmentId === row.id) ?? null,
    });
    return row;
  };
  const addPayout = ({ events: _raised, ...data }: Row): Row => {
    const row: Row = {
      code: payouts.length + 1,
      status: 'DUE',
      amountPaise: FULL,
      adjustmentPaise: 0,
      paidPaise: 0,
      approvedAt: null,
      heldAt: null,
      holdReason: null,
      jdTermKind: null,
      vendor: { agencyId: 'ag', ownerId: 'm' },
      ...data,
    };
    const relation = (key: string, rows: Row[], on = 'payoutId') =>
      Object.defineProperty(row, key, {
        enumerable: true,
        get: () => rows.filter((r) => r[on] === row.id),
      });
    relation('events', payoutEvents);
    relation('liabilities', liabilities);
    relation('adjustments', adjustments);
    Object.defineProperty(row, 'joining', {
      enumerable: true,
      get: () => ({
        id: row.joiningId,
        submissionId: `s-${row.joiningId as string}`,
        submission: { requirementId: 'job' },
      }),
    });
    return row;
  };
  const addLiability = (data: Row): Row => {
    const row: Row = {
      status: 'PROPOSED',
      adjustmentId: null,
      offsets: [],
      createdAt: new Date(CLOCK + (tick += 1)),
      ...data,
    };
    Object.defineProperty(row, 'payout', {
      enumerable: true,
      get: () => payouts.find((p) => p.id === row.payoutId),
    });
    return row;
  };
  for (const row of opts.incentives ?? []) incentives.push(addIncentive(row));
  for (const row of opts.payouts ?? []) payouts.push(addPayout(row));
  if (opts.slab) {
    const month = new Date(`${DAY[0]}T00:00:00.000Z`);
    incentives.push(
      addIncentive({
        id: 'i-slab',
        joiningId: null,
        kind: 'SLAB',
        month,
        status: opts.slab.status ?? 'PENDING',
        recipientId: opts.slab.tl ? 'tl' : 'rec',
        createdAt: LINKED,
        rule: {
          roleScope: opts.slab.tl ? 'TL' : 'RECRUITER',
          clientId: null,
          activeFrom: month,
          changes: [],
        },
      }),
    );
  }

  /** The joining named anywhere in a `where`, as every read here names one. */
  const joiningIn = (where: unknown): string | undefined => {
    if (where === null || typeof where !== 'object') return undefined;
    const w = where as Row;
    if (typeof w.id === 'string') return w.id;
    if (typeof w.submissionId === 'string') return w.submissionId.slice(2);
    for (const part of Object.values(w)) {
      const found = joiningIn(part);
      if (found) return found;
    }
    return undefined;
  };
  const droppedOn: Record<string, Date> = {};
  const joining = (id: string): Row => ({
    id,
    submissionId: `s-${id}`,
    joiningDate: new Date(`${DAY[0]}T00:00:00.000Z`),
    droppedOn: droppedOn[id] ?? null,
    rateSnapshotAt: null,
    annualCtcPaise: null,
    invoiceLines: linesOf(id),
    get replacementFor() {
      const link = cases.find(
        (c) => c.status === 'FULFILLED' && c.replacementJoiningId === id,
      );
      return link
        ? { originalJoining: joining(link.originalJoiningId as string) }
        : null;
    },
    submission: {
      invoiceLines: [],
      stage: stages[id] ?? 'JOINED',
      _count: { stageChanges: 1 },
      stageChanges: [],
      requirementId: 'job',
      candidateId: `cand-${id}`,
      requirement: {
        id: 'job',
        clientId: 'cl',
        replacementDays: 90,
        approvalStatus: 'APPROVED',
        client: {
          replacementDeadlineDays: 30,
          dropPayoutRule: opts.rule,
          agencyId: 'ag',
        },
      },
      candidate: {
        name: 'Deepa',
        vendorId: 'v-1',
        vendor: {
          id: 'v-1',
          name: 'Deepa Staffing',
          payoutKind: 'FLAT',
          payoutFlatPaise: FULL,
          payoutBasisPoints: null,
          payoutDays: 30,
          replacementDays: null,
        },
      },
    },
  });
  const readJoining = ({ where }: { where: Row }) =>
    Promise.resolve(joining(joiningIn(where) as string));
  const tx = {
    $executeRaw: () => Promise.resolve(0),
    $queryRaw: (sql: TemplateStringsArray, value: string | string[]) =>
      Promise.resolve(
        sql.join('').includes('"submissions"')
          ? [
              {
                stage: String(value).startsWith('s-')
                  ? (opts.stageAtLink ?? 'JOINED')
                  : (stages[value as string] ?? 'JOINED'),
              },
            ]
          : sql.join('').includes('"vendor_payouts"') && !Array.isArray(value)
            ? payouts.filter((p) => p.id === value).map((p) => ({ ...p }))
            : [],
      ),
    joining: {
      findFirst: readJoining,
      findUnique: readJoining,
      findUniqueOrThrow: readJoining,
      // `BILLABLE_JOINING`: at Joined, dropped with no case (after the period), or a Full client's drop nobody filled.
      count: ({ where }: { where: Row }) => {
        const id = joiningIn(where) as string;
        const own = cases.filter((c) => c.originalJoiningId === id);
        const stage = stages[id] ?? 'JOINED';
        const owed =
          stage === 'JOINED' ||
          (stage === 'DROPPED' &&
            (own.length === 0 ||
              (opts.rule === 'FULL' &&
                own.every((c) => c.status !== 'FULFILLED'))));
        return Promise.resolve(owed ? 1 : 0);
      },
      // The logs `loadSlabSeats` reads: the one the slab counted was at Joined then, and dropped after it.
      findMany: ({ where }: { where: { id?: { in: string[] } } }) =>
        Promise.resolve(
          (where.id?.in ?? []).map((id) => ({
            id,
            joiningDate: new Date(`${DAY[0]}T00:00:00.000Z`),
            changes: [],
            replacementFor: { closedAt: LINKED },
            replacementCases: [],
            submission: {
              stage: 'DROPPED',
              stageChanges:
                id === opts.slab?.joiningId
                  ? [
                      {
                        createdAt: AFTER,
                        fromStage: 'JOINED',
                        toStage: 'DROPPED',
                      },
                    ]
                  : [],
              owner: { id: 'rec', reportsToId: 'tl', userChanges: [] },
              requirement: {
                clientId: 'cl',
                payoutTerms: [],
                payoutTermChanges: [],
              },
            },
          })),
        ),
    },
    replacementCase: table(cases),
    incentive: table(incentives, addIncentive),
    incentiveEvent: table(incentiveEvents, (e) => ({ createdAt: AFTER, ...e })),
    vendorPayout: table(payouts, addPayout),
    vendorPayoutEvent: table(payoutEvents),
    vendorPayoutAdjustment: table(adjustments, addAdjustment),
    vendorPayoutLiability: table(liabilities, addLiability),
    vendorPayoutPayment: {
      findFirst: () => Promise.resolve({ method: 'UPI' }),
      aggregate: () => Promise.resolve({ _sum: { tdsPaise: 0 } }),
    },
    vendorCommercialAgreement: { findMany: () => Promise.resolve([]) },
    requirementPayoutTerm: {
      findUnique: () =>
        Promise.resolve(
          opts.percent
            ? {
                kind: 'PERCENT_OF_REVENUE',
                amountPaise: null,
                basisPoints: 1_000,
                slabs: null,
              }
            : null,
        ),
    },
    invoiceLine: {
      findFirst: ({ where }: { where: { OR: { joiningId?: string }[] } }) =>
        Promise.resolve(linesOf(where.OR[0]?.joiningId ?? '')[0] ?? null),
      // By invoice for a raise; no credit note covers any line.
      findMany: ({ where }: { where: Row }) =>
        Promise.resolve(
          invoiceLines.filter(
            (l) =>
              where.invoiceId !== undefined && l.invoiceId === where.invoiceId,
          ),
        ),
    },
  };
  const db = tx as unknown as Prisma.TransactionClient;
  const prisma = {
    $transaction: (fn: (t: typeof tx) => Promise<unknown>) => fn(tx),
  };
  const placement = (dropDay: string, joiningId: string) => ({
    joiningId,
    joiningDay: DAY[0],
    dropDay,
    replacementDays: 90,
  });
  const decideAll = async (how: 'approve' | 'reject') => {
    for (const l of liabilities.filter((x) => x.status === 'PROPOSED')) {
      // Deciding one can end another: the rule's own is worked out again on a new amount (T-2545b).
      if (l.status !== 'PROPOSED') continue;
      const service = new PayoutLiabilityService(
        prisma as unknown as PrismaService,
      );
      Object.defineProperty(service, 'find', {
        value: () => Promise.resolve({ payoutId: l.payoutId }),
      });
      Object.defineProperty(service, 'read', {
        value: () => Promise.resolve({}),
      });
      await service[how](
        { id: 'boss', role: 'BOSS', agencyId: 'ag' },
        l.id as string,
        { note: 'Decided.' },
      );
    }
  };
  const sum = (rows: Row[], of: (r: Row) => number) =>
    rows.reduce((total, r) => total + of(r), 0);
  const sideRows = (tl: boolean) =>
    incentives.filter((r) => (r.recipientId === 'tl') === tl);

  return {
    db,
    incentives,
    payouts,
    liabilities,
    incentiveEvents,
    payoutEvents,
    incentive: (id: string) => incentives.find((r) => r.id === id) as Row,
    payout: (id: string) => payouts.find((r) => r.id === id) as Row,
    live: (status: string) => liabilities.filter((l) => l.status === status),
    /** What a side of the seat is paid once every open incentive is paid. */
    earned: (tl = false) =>
      sum(
        sideRows(tl).filter((r) =>
          ['PENDING', 'APPROVED', 'PAID'].includes(r.status as string),
        ),
        (r) => r.amountPaise as number,
      ),
    /** What the vendors keep: what stands, less claw-backs of paid money. */
    vendorKeeps: () =>
      sum(
        payouts.filter((p) => p.status !== 'CANCELLED'),
        (p) => (p.amountPaise as number) + (p.adjustmentPaise as number),
      ) - sum(liabilities, (l) => (l.clawbackPaise as number | undefined) ?? 0),
    /** Nothing waits for ever: no hold is left on the seat. */
    held: () =>
      [...incentives, ...payouts].filter((r) => r.heldAt !== null).length,
    drop: (day: string, who = 'c') => {
      stages[who] = 'DROPPED';
      droppedOn[who] = new Date(`${day}T00:00:00.000Z`);
      if (!cases.some((c) => c.originalJoiningId === who)) {
        cases.push({
          id: `case-${who}`,
          status: 'OPEN',
          originalJoiningId: who,
          replacementJoiningId: null,
        });
      }
      return applyDropPayoutRule(db, placement(day, who), 'u-1', {
        hold: true,
      });
    },
    /** A drop after the period: no case opens and no rule applies. */
    dropAfterPeriod: (who = 'c') => {
      stages[who] = 'DROPPED';
      droppedOn[who] = new Date('2027-02-10T00:00:00.000Z');
    },
    cases,
    correct: (day: string, who = 'c') =>
      reapplyDropPayoutRule(db, placement(day, who), 'u-1'),
    outside: async (who = 'c') => {
      const opts = { note: DROP_DAY_OUTSIDE_NOTE };
      await releaseDropHold(db, { joiningId: who }, 'u-1', opts);
      await releaseIncentiveHold(db, { joiningId: who }, 'u-1', opts.note);
    },
    /** The money side of a move to Joined, from Dropped itself or, step by step, from Selected (T-2547). */
    back: async (who = 'c', from: Stage = 'DROPPED') => {
      stages[who] = 'JOINED';
      const move = { submissionId: `s-${who}`, userId: 'u-1', from };
      await syncVendorPayout(db, { ...move, to: 'JOINED' });
      await lapseIncentives(db, { ...move, to: 'JOINED' });
    },
    /** The money side of a move from Joined back to Selected (T-2549). */
    leave: async (who = 'c') => {
      stages[who] = 'SELECTED';
      const move = { submissionId: `s-${who}`, userId: 'u-1' };
      await syncVendorPayout(db, { ...move, from: 'JOINED', to: 'SELECTED' });
      await lapseIncentives(db, { ...move, from: 'JOINED', to: 'SELECTED' });
    },
    /** The money side of the drop of someone moved back first, in the order `changeStage` runs it (T-2549). */
    dropAfterLeaving: async (day: string, who = 'c') => {
      stages[who] = 'DROPPED';
      await restoreLeftPayout(db, `s-${who}`, 'u-1');
      await restoreLeftIncentives(db, `s-${who}`, 'u-1');
      await applyDropPayoutRule(db, placement(day, who), 'u-1', { hold: true });
    },
    approveAll: () => decideAll('approve'),
    /** Rejects every waiting liability (T-2545b). */
    rejectAll: () => decideAll('reject'),
    /** A liability Accounts records by hand on a payout, so that it keeps `keeps` of ₹30,000 (T-2545b). */
    byHand: async (payoutId: string, taken: number) => {
      await db.vendorPayoutLiability.create({
        data: {
          payoutId,
          note: 'By hand.',
          reason: 'DROPOUT',
          amountPaise: taken,
        } as never,
      });
    },
    /** The client invoice is voided and raised again at another fee (T-2545e). */
    reinvoice: async (joiningId: string, feePaise: number) => {
      for (const l of invoiceLines)
        if (l.joiningId === joiningId) (l.invoice as Row).status = 'VOID';
      const invoiceId = `inv-${invoiceLines.length + 1}`;
      invoiceLines.push({
        id: `l-${invoiceId}`,
        joiningId,
        submissionId: null,
        feePaise,
        invoiceId,
        invoice: { status: 'ISSUED', totalPaise: 100, offsetPaise: 0 },
      });
      await priceRevenuePayouts(db, invoiceId, 'u-1');
    },
    /** The live payouts of one joining. */
    liveOf: (joiningId: string) =>
      payouts.filter(
        (p) => p.joiningId === joiningId && p.status !== 'CANCELLED',
      ),
    link: async (from: string, to: string, at = LINKED) => {
      if (!cases.some((c) => c.id === `case-${from}`)) {
        cases.push({
          id: `case-${from}`,
          status: 'OPEN',
          originalJoiningId: from,
          replacementJoiningId: null,
        });
      }
      stages[from] ??= 'DROPPED';
      const service = new ReplacementCasesService({
        ...prisma,
        joining: { findFirst: () => Promise.resolve(joining(to)) },
      } as unknown as PrismaService);
      Object.defineProperty(service, 'writable', {
        value: () =>
          Promise.resolve({
            status: 'OPEN',
            originalJoiningId: from,
            clientId: 'cl',
            candidateId: `cand-${from}`,
          }),
      });
      Object.defineProperty(service, 'read', {
        value: () => Promise.resolve({}),
      });
      await service.link(
        {
          id: 'u-1',
          role: 'BOSS',
          reportsToId: null,
          agencyId: 'ag',
          recordScope: null,
          branch: null,
        } as unknown as Parameters<ReplacementCasesService['link']>[0],
        `case-${from}`,
        to,
        at,
      );
    },
    /** Pays every open incentive now. */
    payIncentives: (at = AFTER) => {
      for (const r of incentives) {
        if (r.status !== 'PENDING' && r.status !== 'APPROVED') continue;
        r.status = 'PAID';
        incentiveEvents.push({
          incentiveId: r.id,
          kind: 'PAID',
          createdAt: at,
        });
      }
    },
  };
}

const inc = (joiningId: string, over: Row = {}): Row => ({
  id: `i-${joiningId}`,
  joiningId,
  ...over,
});
const pay = (joiningId: string, over: Row = {}): Row => ({
  id: `p-${joiningId}`,
  joiningId,
  ...over,
});
const lapsed = inc('c', { status: 'LAPSED', reason: 'Seat.' });
const cancelled = pay('c', { status: 'CANCELLED' });

beforeEach(() => vi.mocked(notifyVendorPayoutChange).mockClear());

describe('the replacement drops: the incentive that stands on the first candidate (T-2546)', () => {
  it.each([
    ['ZERO', 'PENDING', 0, 'LAPSED'],
    ['ZERO', 'APPROVED', 0, 'LAPSED'],
    ['ZERO', 'PAID', FULL, 'PAID'],
    ['PRO_RATA', 'PENDING', 1_500_000, 'PENDING'],
    ['PRO_RATA', 'APPROVED', 1_500_000, 'PENDING'],
    ['PRO_RATA', 'PAID', FULL, 'PAID'],
    ['FULL', 'PENDING', FULL, 'PENDING'],
    ['FULL', 'APPROVED', FULL, 'PENDING'],
    ['FULL', 'PAID', FULL, 'PAID'],
  ] as const)(
    '%s on day 45 of 90, the row %s: the seat pays %d paise and nothing stays held',
    async (rule, status, paise, after) => {
      const s = seat({ rule, incentives: [inc('a', { status }), lapsed] });
      await s.drop(DAY[45]);
      expect(s.earned()).toBe(paise);
      expect(s.incentive('i-a').status).toBe(after);
      expect(s.held()).toBe(0);
    },
  );

  it.each([
    ['ZERO', 1_000_000],
    ['PRO_RATA', 2_000_000],
    ['FULL', FULL],
  ] as const)(
    '%s: ₹10,000 the first one was paid for its own days stays, and only the ₹20,000 rest gets the rule',
    async (rule, paise) => {
      const s = seat({
        rule,
        incentives: [inc('a', { status: 'PENDING' })],
        links: [],
      });
      await s.drop(DAY[30], 'a');
      if (rule === 'PRO_RATA') {
        expect(s.earned()).toBe(1_000_000);
      } else {
        // The other rules never pay a cut; the row is as Pro rata would have left it before the client's rule changed.
        Object.assign(s.incentive('i-a'), {
          status: 'PENDING',
          amountPaise: 1_000_000,
          amountBeforeDropPaise: FULL,
        });
        s.incentiveEvents.push({ incentiveId: 'i-a', kind: 'REDUCED' });
      }
      s.payIncentives(BEFORE);
      await s.link('a', 'c');
      expect(s.earned()).toBe(FULL);
      await s.drop(DAY[45]);
      expect(s.earned()).toBe(paise);
      expect(s.incentive('i-a')).toMatchObject({
        status: 'PAID',
        amountPaise: 1_000_000,
      });
    },
  );

  it('leaves the settled ₹10,000 alone when its payment was reversed since: not held, not cut', async () => {
    const s = seat({
      rule: 'ZERO',
      incentives: [
        inc('a', { status: 'APPROVED', amountPaise: 1_000_000 }),
        inc('a', { id: 'i-rest', amountPaise: 2_000_000, topUpSeq: 1 }),
      ],
    });
    s.incentiveEvents.push(
      { incentiveId: 'i-a', kind: 'REDUCED' },
      { incentiveId: 'i-a', kind: 'PAID', createdAt: BEFORE },
    );
    await s.drop(DAY[45]);
    expect(s.incentive('i-a')).toMatchObject({
      status: 'APPROVED',
      amountPaise: 1_000_000,
      heldAt: null,
    });
    expect(s.incentive('i-rest').status).toBe('LAPSED');
  });

  it('counts what the one who dropped was paid before the link: ₹15,000 of the ₹30,000 kept, ₹10,000 paid, ₹5,000 open', async () => {
    const s = seat({
      rule: 'PRO_RATA',
      incentives: [
        inc('a', { amountPaise: 2_000_000 }),
        inc('c', { status: 'PAID', amountPaise: 1_000_000 }),
      ],
    });
    await s.drop(DAY[45]);
    expect(s.incentive('i-a').amountPaise).toBe(500_000);
    expect(s.earned()).toBe(1_500_000);
    await s.back();
    expect(s.earned()).toBe(FULL);
    await s.drop(DAY[30]);
    // ₹10,000 of ₹30,000 is kept and it is paid already.
    expect(s.earned()).toBe(1_000_000);
    expect(s.incentive('i-a').status).toBe('LAPSED');
  });

  it('receipts: each receipt day keeps its own share, and an overpaid part comes off the next one once', async () => {
    const receipt = (id: string, day: string, over: Row = {}) =>
      inc('a', { id, receiptOn: new Date(day), amountPaise: 900_000, ...over });
    const s = seat({
      rule: 'PRO_RATA',
      incentives: [
        receipt('r-1', '2026-11-02', { status: 'PAID' }),
        receipt('r-2', '2026-11-05'),
        receipt('r-3', '2026-11-08'),
      ],
    });
    await s.drop(DAY[45]);
    expect(s.incentive('r-1').amountPaise).toBe(900_000);
    expect(s.incentive('r-2').amountPaise).toBe(450_000);
    expect(s.incentive('r-3').amountPaise).toBe(450_000);

    const t = seat({
      rule: 'PRO_RATA',
      incentives: [
        receipt('r-2', '2026-11-05', { amountPaise: 300_000 }),
        receipt('r-3', '2026-11-08'),
        inc('c', { status: 'PAID', amountPaise: 1_000_000 }),
      ],
    });
    await t.drop(DAY[45]);
    // Half of 22,000 is 11,000; 10,000 is paid, so 1,000 is left, on the second receipt.
    expect(t.earned()).toBe(1_100_000);
    expect(t.incentive('r-2').status).toBe('LAPSED');
    expect(t.incentive('r-3').amountPaise).toBe(100_000);
  });

  it('keeps the two sides apart: the Team Lead is paid, the Recruiter is cut', async () => {
    const s = seat({
      rule: 'PRO_RATA',
      incentives: [
        inc('a'),
        inc('a', { id: 'i-tl', status: 'PAID', recipientId: 'tl' }),
        inc('c', { id: 'c-tl', status: 'PAID', recipientId: 'tl' }),
      ],
    });
    await s.drop(DAY[45]);
    expect(s.earned()).toBe(1_500_000);
    expect(s.earned(true)).toBe(2 * FULL);
  });

  it('says who dropped in the events', async () => {
    const cut = seat({ rule: 'PRO_RATA', incentives: [inc('a')] });
    await cut.drop(DAY[45]);
    expect(cut.incentiveEvents.map((e) => [e.kind, e.note])).toEqual([
      ['HELD', INCENTIVE_HOLD],
      [
        'REDUCED',
        "₹30,000 cut to ₹15,000: the replacement dropped on day 45 of the 90-day replacement period, client's drop payout rule pro rata by days served.",
      ],
    ]);
    const zero = seat({ rule: 'ZERO', incentives: [inc('a')] });
    await zero.drop(DAY[45]);
    expect(zero.incentiveEvents.at(-1)?.note).toBe(SEAT_DROP_RULE_LAPSE_NOTE);
    expect(zero.incentive('i-a').reason).toBe(DROP_RULE_LAPSE_REASON);
  });

  it('Pro rata on day 0 keeps nothing', async () => {
    const s = seat({ rule: 'PRO_RATA', incentives: [inc('a')] });
    await s.drop(DAY[0]);
    expect(s.earned()).toBe(0);
    expect(s.incentive('i-a').status).toBe('LAPSED');
  });

  it.each(['ZERO', 'PRO_RATA', 'FULL'] as const)(
    '%s: back to ₹30,000 when they return, when D replaces them or when the day moves outside, never doubled',
    async (rule) => {
      for (const restore of ['back', 'link', 'outside'] as const) {
        for (const status of ['PENDING', 'APPROVED', 'PAID']) {
          const s = seat({
            rule,
            incentives: [inc('a', { status }), lapsed, inc('d')],
          });
          if (restore !== 'link') s.incentives.pop();
          await s.drop(DAY[45]);
          if (restore === 'link') await s.link('c', 'd');
          else await s[restore]();
          expect(s.earned()).toBe(FULL);
          expect(s.held()).toBe(0);
        }
      }
    },
  );

  it('a cut paid before D joins gets only its rest: ₹15,000 paid and ₹15,000 raised, once', async () => {
    const s = seat({ rule: 'PRO_RATA', incentives: [inc('a'), inc('d')] });
    await s.drop(DAY[45]);
    s.payIncentives();
    // D was not raised yet.
    s.incentives.splice(1, 1);
    await s.link('c', 'd');
    expect(s.earned()).toBe(FULL);
    expect(s.incentives.at(-1)).toMatchObject({
      joiningId: 'a',
      status: 'PENDING',
      amountPaise: 1_500_000,
    });
    await s.outside();
    expect(s.earned()).toBe(FULL);
  });

  it('takes what D was paid before the link off once, and never what the first one was paid', async () => {
    const s = seat({
      rule: 'ZERO',
      incentives: [
        inc('a', { status: 'PAID', amountPaise: 1_000_000 }),
        inc('a', { id: 'i-rest', amountPaise: 2_000_000, topUpSeq: 1 }),
        inc('d', { status: 'PAID', amountPaise: 500_000 }),
      ],
    });
    s.incentiveEvents.push(
      { incentiveId: 'i-a', kind: 'REDUCED' },
      { incentiveId: 'i-a', kind: 'PAID', createdAt: BEFORE },
    );
    await s.drop(DAY[45]);
    await s.link('c', 'd');
    expect(s.incentive('i-rest')).toMatchObject({
      status: 'PENDING',
      amountPaise: 1_500_000,
    });
    expect(s.earned()).toBe(FULL);
  });

  it('Full: a row on the first one is lowered by what D was paid before the link', async () => {
    const s = seat({
      rule: 'FULL',
      incentives: [
        inc('a'),
        inc('d', { status: 'PAID', amountPaise: 500_000 }),
      ],
    });
    await s.drop(DAY[45]);
    await s.link('c', 'd');
    expect(s.earned()).toBe(FULL);
  });

  it('A, C, D and D drops too: A keeps ₹10,000, C half of the other ₹20,000, D a third of the last ₹10,000', async () => {
    const s = seat({ rule: 'PRO_RATA', incentives: [inc('a')], links: [] });
    await s.drop(DAY[30], 'a');
    s.payIncentives(BEFORE);
    await s.link('a', 'c', LINKED);
    await s.drop(DAY[45], 'c');
    expect(s.earned()).toBe(2_000_000);
    s.payIncentives(AFTER);
    await s.link('c', 'd', new Date(AFTER.getTime() + 1));
    expect(s.earned()).toBe(FULL);
    await s.drop(DAY[30], 'd');
    // 10,000.00 less two thirds, half up on the part taken off: 3,333.33.
    expect(s.earned()).toBe(2_333_333);
    expect(s.held()).toBe(0);
    await s.back('d');
    expect(s.earned()).toBe(FULL);
  });

  it('the same person dropping twice is one share: ₹15,000 paid at day 45, then day 60 keeps ₹20,000 in all', async () => {
    const s = seat({ rule: 'PRO_RATA', incentives: [inc('a')] });
    await s.drop(DAY[45]);
    s.payIncentives(AFTER);
    await s.back();
    expect(s.earned()).toBe(FULL);
    await s.drop(DAY_60);
    expect(s.earned()).toBe(2_000_000);
  });

  it('a corrected day works the cut out again on the whole amount', async () => {
    const s = seat({ rule: 'PRO_RATA', incentives: [inc('a')] });
    await s.drop(DAY[45]);
    await s.correct(DAY_60);
    expect(s.earned()).toBe(2_000_000);
    await s.correct(LAST_DAY);
    expect(s.earned()).toBe(FULL);
    await s.correct(DAY[30]);
    expect(s.earned()).toBe(1_000_000);
    expect(s.held()).toBe(0);
  });
});

describe('the replacement drops: the vendor payout that stands on the first candidate (T-2546)', () => {
  const paid = (paise: number): Row => ({
    paidPaise: paise,
    status: paise === FULL ? 'PAID' : 'DUE',
  });

  it.each([
    ['ZERO', 'unpaid', {}, 0, 'CANCELLED'],
    ['ZERO', 'approved', { approvedAt: BEFORE }, 0, 'CANCELLED'],
    ['ZERO', 'part paid', paid(1_000_000), 0, 'PAID'],
    ['ZERO', 'paid', paid(FULL), 0, 'PAID'],
    ['PRO_RATA', 'unpaid', {}, 1_500_000, 'DUE'],
    ['PRO_RATA', 'approved', { approvedAt: BEFORE }, 1_500_000, 'DUE'],
    ['PRO_RATA', 'part paid', paid(1_000_000), 1_500_000, 'DUE'],
    ['PRO_RATA', 'paid', paid(FULL), 1_500_000, 'PAID'],
    ['FULL', 'unpaid', {}, FULL, 'DUE'],
    ['FULL', 'approved', { approvedAt: BEFORE }, FULL, 'DUE'],
    ['FULL', 'part paid', paid(1_000_000), FULL, 'DUE'],
    ['FULL', 'paid', paid(FULL), FULL, 'PAID'],
  ] as const)(
    '%s on day 45 of 90, %s: once approved the vendor keeps the rule, and nothing stays held',
    async (rule, _name, over, keeps, after) => {
      const s = seat({ rule, payouts: [pay('a', over), cancelled] });
      await s.drop(DAY[45]);
      if (rule === 'FULL') {
        expect(s.liabilities).toHaveLength(0);
      } else {
        expect(s.liabilities).toMatchObject([
          {
            payoutId: 'p-a',
            status: 'PROPOSED',
            daysServed: 45,
            periodDays: 90,
            amountPaise: rule === 'ZERO' ? FULL : 1_500_000,
            note: SEAT_DROP_RULE_NOTE,
          },
        ]);
        // Held, or with money paid stopped by the open liability.
        const unpaid = !('paidPaise' in over);
        expect(s.payout('p-a').holdReason).toBe(
          unpaid ? DROP_HOLD_REASON : null,
        );
      }
      await s.approveAll();
      expect(s.vendorKeeps()).toBe(keeps);
      expect(s.payout('p-a').status).toBe(after);
      expect(s.held()).toBe(after === 'CANCELLED' ? 1 : 0);
    },
  );

  it('leaves the settled ₹10,000 of the first one alone: only the ₹20,000 of the one who dropped is cut', async () => {
    const s = seat({ rule: 'PRO_RATA', payouts: [pay('a')], links: [] });
    await s.drop(DAY[30], 'a');
    await s.approveAll();
    expect(s.vendorKeeps()).toBe(1_000_000);
    await s.link('a', 'c');
    // C's payout is raised at its move to Joined; raised here on the return, less what A keeps.
    await s.back('c');
    expect(s.vendorKeeps()).toBe(FULL);
    await s.drop(DAY[45], 'c');
    expect(s.payout('p-a').heldAt).toBeNull();
    expect(s.live('PROPOSED')).toMatchObject([{ amountPaise: 1_000_000 }]);
    expect(s.live('PROPOSED')[0]?.payoutId).not.toBe('p-a');
    await s.approveAll();
    expect(s.vendorKeeps()).toBe(2_000_000);
    expect(s.held()).toBe(0);
  });

  it.each([
    ['ZERO', 0],
    ['PRO_RATA', 1_500_000],
  ] as const)(
    '%s: ₹10,000 paid to the one who dropped before the link gets its own liability beside the ₹20,000',
    async (rule, keeps) => {
      const s = seat({
        rule,
        payouts: [
          pay('a', { amountPaise: 2_000_000 }),
          pay('c', {
            amountPaise: 1_000_000,
            paidPaise: 1_000_000,
            status: 'PAID',
          }),
        ],
      });
      await s.drop(DAY[45]);
      expect(s.liabilities).toHaveLength(2);
      await s.approveAll();
      expect(s.vendorKeeps()).toBe(keeps);
    },
  );

  it('leaves a payout alone whose liability is being decided by hand', async () => {
    const s = seat({ rule: 'ZERO', payouts: [pay('a')] });
    await s.db.vendorPayoutLiability.create({
      data: { payoutId: 'p-a', note: 'By hand.' } as never,
    });
    await s.drop(DAY[45]);
    expect(s.payout('p-a').heldAt).toBeNull();
    expect(s.liabilities).toHaveLength(1);
  });

  it.each(['ZERO', 'PRO_RATA', 'FULL'] as const)(
    '%s, not approved yet: back to ₹30,000 on a return, on D and outside the period',
    async (rule) => {
      for (const restore of ['back', 'link', 'outside'] as const) {
        for (const over of [{}, paid(1_000_000), paid(FULL)]) {
          const s = seat({
            rule,
            payouts: [pay('a', over), cancelled, pay('d')],
          });
          if (restore !== 'link') s.payouts.pop();
          await s.drop(DAY[45]);
          if (restore === 'link') await s.link('c', 'd');
          else await s[restore]();
          expect(s.vendorKeeps()).toBe(FULL);
          expect(s.live('PROPOSED')).toHaveLength(0);
          expect(s.payout('p-a').heldAt).toBeNull();
        }
      }
    },
  );

  it.each(['back', 'link'] as const)(
    'approved first, then %s: the ₹15,000 kept stays and the other ₹15,000 is raised for the one in the seat',
    async (restore) => {
      const s = seat({
        rule: 'PRO_RATA',
        payouts: [pay('a'), cancelled, pay('d')],
      });
      if (restore === 'back') s.payouts.pop();
      await s.drop(DAY[45]);
      await s.approveAll();
      if (restore === 'link') await s.link('c', 'd');
      else await s.back();
      expect(s.vendorKeeps()).toBe(FULL);
    },
  );

  it('a corrected day replaces the waiting liability, and an approved one stands', async () => {
    const s = seat({ rule: 'PRO_RATA', payouts: [pay('a')] });
    await s.drop(DAY[45]);
    await s.correct(DAY_60);
    expect(s.live('PROPOSED')).toMatchObject([{ amountPaise: 1_000_000 }]);
    await s.approveAll();
    await s.correct(DAY[30]);
    expect(s.vendorKeeps()).toBe(2_000_000);
    expect(s.held()).toBe(0);
  });

  it('tells the vendor the replacement left, and nothing under Full', async () => {
    const s = seat({ rule: 'ZERO', payouts: [pay('a')] });
    await s.drop(DAY[45]);
    expect(
      vi.mocked(notifyVendorPayoutChange).mock.calls.map((c) => c.slice(1)),
    ).toMatchObject([['p-a', { kind: 'HELD_SEAT' }]]);
    vi.mocked(notifyVendorPayoutChange).mockClear();
    await seat({ rule: 'FULL', payouts: [pay('a')] }).drop(DAY[45]);
    expect(notifyVendorPayoutChange).not.toHaveBeenCalled();
  });

  it('follows the whole chain: D drops and the payout still stands on A', async () => {
    const s = seat({
      rule: 'PRO_RATA',
      payouts: [pay('a')],
      incentives: [inc('a')],
      links: [
        ['a', 'c', BEFORE],
        ['c', 'd', LINKED],
      ],
    });
    await s.drop(DAY[30], 'd');
    await s.approveAll();
    expect(s.vendorKeeps()).toBe(1_000_000);
    expect(s.earned()).toBe(1_000_000);
  });
});

describe('a Pro rata drop on the last day of the period (T-2546)', () => {
  it.each([
    ['the first candidate', 'a', []],
    ['the replacement', 'c', [['a', 'c', LINKED]]],
  ] as [string, string, [string, string, Date][]][])(
    '%s: everything is kept, no hold is left, and the vendor hears of neither the hold nor its lift',
    async (_name, who, links) => {
      const s = seat({
        rule: 'PRO_RATA',
        incentives: [inc('a')],
        payouts: [pay('a')],
        links,
      });
      const done = await s.drop(LAST_DAY, who);
      expect(done).toMatchObject({
        incentives: { lapsed: 0, reduced: 0, released: 1 },
        payoutReleased: 1,
      });
      expect(s.held()).toBe(0);
      expect(s.earned()).toBe(FULL);
      expect(s.vendorKeeps()).toBe(FULL);
      expect(s.liabilities).toHaveLength(0);
      expect(s.incentiveEvents.at(-1)).toMatchObject({
        kind: 'RELEASED',
        note: INCENTIVE_KEPT_WHOLE,
      });
      expect(s.payoutEvents.map((e) => [e.kind, e.note])).toEqual([
        ['HELD', DROP_HOLD_REASON],
        ['RELEASED', DROP_RULE_KEPT_WHOLE_NOTE],
      ]);
      expect(notifyVendorPayoutChange).not.toHaveBeenCalled();
    },
  );

  it('the day before still takes a day off', async () => {
    const s = seat({
      rule: 'PRO_RATA',
      incentives: [inc('a')],
      payouts: [pay('a')],
    });
    await s.drop('2027-01-29');
    expect(s.earned()).toBe(2_966_667);
    expect(s.live('PROPOSED')).toMatchObject([{ amountPaise: 33_333 }]);
  });

  it('Zero on the last day still takes everything', async () => {
    const s = seat({ rule: 'ZERO', payouts: [pay('a')], links: [] });
    await s.drop(LAST_DAY, 'a');
    expect(s.live('PROPOSED')).toMatchObject([{ amountPaise: FULL }]);
  });

  it('a part paid payout and one on a manager hold are marked once, and the manager hold stays', async () => {
    for (const over of [
      { paidPaise: 1_000_000 },
      { heldAt: BEFORE, holdReason: 'Asked by the Owner.' },
    ]) {
      const s = seat({
        rule: 'PRO_RATA',
        payouts: [pay('a', over)],
        links: [],
      });
      await s.drop(LAST_DAY, 'a');
      await s.correct(LAST_DAY, 'a');
      expect(s.payoutEvents).toMatchObject([
        { kind: 'ADJUSTED', note: DROP_RULE_KEPT_WHOLE_NOTE },
      ]);
      expect(s.payout('p-a').holdReason).toBe(
        'holdReason' in over ? over.holdReason : null,
      );
    }
  });

  it('corrected to the last day lifts the hold and tells the vendor; corrected back it holds again', async () => {
    const s = seat({
      rule: 'PRO_RATA',
      incentives: [inc('a')],
      payouts: [pay('a')],
    });
    await s.drop(DAY[45]);
    vi.mocked(notifyVendorPayoutChange).mockClear();
    await s.correct(LAST_DAY);
    expect(s.held()).toBe(0);
    expect(s.live('PROPOSED')).toHaveLength(0);
    expect(s.earned()).toBe(FULL);
    await s.correct(DAY[45]);
    expect(s.payout('p-a').holdReason).toBe(DROP_HOLD_REASON);
    expect(s.live('PROPOSED')).toMatchObject([{ amountPaise: 1_500_000 }]);
    expect(
      vi
        .mocked(notifyVendorPayoutChange)
        .mock.calls.map((c) => (c[2] as { kind: string }).kind),
    ).toEqual(['RELEASED', 'HELD_SEAT']);
  });

  it('writes nothing for a candidate with no payout', async () => {
    const s = seat({ rule: 'PRO_RATA', links: [] });
    await s.drop(LAST_DAY, 'a');
    expect(s.payoutEvents).toHaveLength(0);
  });
});

describe('the way back to Joined through the earlier stages (T-2546, T-2547)', () => {
  it.each([
    ['ZERO', 0],
    ['PRO_RATA', 2_000_000],
    ['FULL', FULL],
  ] as const)(
    '%s: whole again from Selected, on both sides, and a second drop on day 60 gets the rule once',
    async (rule, after) => {
      for (const [who, links] of [
        ['a', []],
        ['c', [['a', 'c', LINKED]]],
      ] as [string, [string, string, Date][]][]) {
        const s = seat({
          rule,
          incentives: [inc('a'), inc('a', { id: 'i-tl', recipientId: 'tl' })],
          payouts: [pay('a', { droppedInPeriodOn: BEFORE })],
          links,
        });
        await s.drop(DAY[45], who);
        await s.back(who, 'SELECTED');
        expect(s.earned()).toBe(FULL);
        expect(s.earned(true)).toBe(FULL);
        expect(s.vendorKeeps()).toBe(FULL);
        expect(s.live('PROPOSED')).toHaveLength(0);
        expect(s.held()).toBe(0);
        // The stamp is the returning person's own.
        if (who === 'a') expect(s.payout('p-a').droppedInPeriodOn).toBeNull();
        await s.drop(DAY_60, who);
        await s.approveAll();
        expect(s.earned()).toBe(after);
        expect(s.earned(true)).toBe(after);
        expect(s.vendorKeeps()).toBe(after);
      }
    },
  );

  it('a first move to Joined restores and raises nothing twice', async () => {
    const s = seat({ rule: 'ZERO', incentives: [inc('c')], links: [] });
    await s.back('c', 'SELECTED');
    expect(s.incentiveEvents).toHaveLength(0);
    expect(s.payouts).toHaveLength(1);
  });

  it('Zero: what the one who dropped was paid while the first row was lapsed is not paid again when D is linked', async () => {
    const s = seat({ rule: 'ZERO', incentives: [inc('a')] });
    await s.drop(DAY[45]);
    // Before this fix C's own could be raised and paid after the return.
    await s.db.incentive.create({
      data: inc('c', { status: 'PAID' }) as never,
    });
    s.incentiveEvents.push({
      incentiveId: 'i-c',
      kind: 'PAID',
      createdAt: AFTER,
    });
    await s.drop(DAY_60);
    await s.link('c', 'd');
    expect(s.earned()).toBe(FULL);
  });
});

describe('the case is opened again after it was cancelled by hand (T-2546)', () => {
  it.each([
    ['a', []],
    ['c', [['a', 'c', LINKED]]],
  ] as [string, [string, string, Date][]][])(
    '%s dropped on day 45, corrected to day 60: the rule is worked out again and no cut row is held',
    async (who, links) => {
      const s = seat({
        rule: 'PRO_RATA',
        incentives: [inc('a')],
        payouts: [pay('a')],
        links,
      });
      await s.drop(DAY[45], who);
      await s.drop(DAY_60, who);
      expect(s.incentives.filter((i) => i.heldAt)).toHaveLength(0);
      expect(s.earned()).toBe(2_000_000);
      expect(s.live('PROPOSED')).toMatchObject([{ amountPaise: 1_000_000 }]);
      await s.approveAll();
      expect(s.vendorKeeps()).toBe(2_000_000);
      expect(s.held()).toBe(0);
    },
  );

  it('an approved cut and an approved liability stand, and are not held again', async () => {
    for (const links of [[], [['a', 'c', LINKED]]] as [
      string,
      string,
      Date,
    ][][]) {
      const who = links.length > 0 ? 'c' : 'a';
      const s = seat({
        rule: 'PRO_RATA',
        incentives: [inc('a')],
        payouts: [pay('a')],
        links,
      });
      await s.drop(DAY[45], who);
      await s.approveAll();
      s.incentive('i-a').status = 'APPROVED';
      await s.drop(DAY_60, who);
      expect(s.incentive('i-a')).toMatchObject({
        status: 'APPROVED',
        amountPaise: 1_500_000,
      });
      expect(s.vendorKeeps()).toBe(1_500_000);
      expect(s.held()).toBe(0);
    }
  });
});

describe('a chain of three with different recruiters (T-2546)', () => {
  it('counts the ₹10,000 C was paid before the link when D drops: the seat keeps ₹15,000', async () => {
    const s = seat({
      rule: 'PRO_RATA',
      incentives: [
        inc('a', { amountPaise: 2_000_000 }),
        inc('c', {
          status: 'PAID',
          amountPaise: 1_000_000,
          recipientId: 'rec-2',
        }),
      ],
      links: [
        ['a', 'c', BEFORE],
        ['c', 'd', LINKED],
      ],
    });
    await s.drop(DAY[45], 'd');
    expect(s.incentive('i-a').amountPaise).toBe(500_000);
    expect(s.earned()).toBe(1_500_000);
  });
});

describe('a replacement that left Joined while it was being linked (T-2546)', () => {
  it('is a 409 under the lock, and nothing is written', async () => {
    const s = seat({
      rule: 'ZERO',
      incentives: [inc('a')],
      payouts: [pay('a')],
      stageAtLink: 'DROPPED',
    });
    await s.drop(DAY[45]);
    const before = s.incentiveEvents.length;
    await expect(s.link('c', 'd')).rejects.toBeInstanceOf(ConflictException);
    expect(s.incentiveEvents).toHaveLength(before);
    expect(s.payout('p-a').holdReason).toBe(DROP_HOLD_REASON);
  });
});

describe('a part-paid payout of the one who returns (T-2546)', () => {
  const partPaid = () =>
    seat({
      rule: 'PRO_RATA',
      payouts: [
        pay('a', { amountPaise: 2_000_000 }),
        pay('c', { status: 'PAID', paidPaise: 1_000_000, paidOn: AFTER }),
      ],
    });
  const share = async (s: ReturnType<typeof seat>) => {
    await s.db.vendorPayoutAdjustment.create({
      data: {
        payoutId: 'p-c',
        amountPaise: -2_000_000,
        reason: SEAT_SHARE_REASON,
      } as never,
    });
    s.payout('p-c').adjustmentPaise = -2_000_000;
  };

  it("the rule's liability on A approved: C's return undoes it, so A is back at ₹20,000 beside C's paid ₹10,000 (T-2545b)", async () => {
    const s = partPaid();
    await share(s);
    await s.drop(DAY[45]);
    const own = s.liabilities.find((l) => l.payoutId === 'p-c') as Row;
    own.status = 'HELD_BY_TEST';
    await s.approveAll();
    own.status = 'PROPOSED';
    vi.mocked(notifyVendorPayoutChange).mockClear();
    await s.back('c', 'SELECTED');
    expect(s.payout('p-c')).toMatchObject({
      status: 'PAID',
      paidPaise: 1_000_000,
      adjustmentPaise: -2_000_000,
    });
    expect(s.payout('p-a')).toMatchObject({
      status: 'DUE',
      amountPaise: 2_000_000,
      adjustmentPaise: 0,
      approvedAt: null,
    });
    expect(s.vendorKeeps()).toBe(FULL);
    expect(
      vi.mocked(notifyVendorPayoutChange).mock.calls[0]?.[2],
    ).toMatchObject({
      kind: 'BACK_AT_JOINED',
      fromPaise: 1_000_000,
      toPaise: 2_000_000,
    });
    await s.back('c', 'SELECTED');
    expect(s.vendorKeeps()).toBe(FULL);
  });

  it("nothing is added while A's payout stands, or when no share was taken off", async () => {
    const s = partPaid();
    await share(s);
    await s.drop(DAY[45]);
    await s.back('c');
    expect(s.payout('p-c').status).toBe('PAID');
    expect(s.vendorKeeps()).toBe(FULL);
    const own = seat({ rule: 'PRO_RATA', payouts: [pay('a')], links: [] });
    await own.drop(DAY[45], 'a');
    await own.approveAll();
    expect(own.vendorKeeps()).toBe(1_500_000);
    // Back at Joined undoes the approved liability too (T-2545b): nobody is gone, so nothing is owed back.
    await own.back('a');
    expect(own.vendorKeeps()).toBe(FULL);
  });
});

describe('Joined, back to Selected, then Dropped: the same money as a drop straight from Joined (T-2549)', () => {
  const RULES = [
    ['ZERO', 0],
    ['PRO_RATA', 1_500_000],
    ['FULL', FULL],
  ] as const;

  it.each(RULES)(
    "%s, the replacement leaves this way: the first candidate's money pays %d paise on every side",
    async (rule, paise) => {
      const s = seat({
        rule,
        incentives: [inc('a'), inc('a', { id: 'i-tl', recipientId: 'tl' })],
        payouts: [pay('a')],
      });
      await s.leave();
      await s.dropAfterLeaving(DAY[45]);
      await s.approveAll();
      expect(s.earned()).toBe(paise);
      expect(s.earned(true)).toBe(paise);
      expect(s.vendorKeeps()).toBe(paise);
      expect(s.incentives.filter((r) => r.heldAt !== null)).toHaveLength(0);
    },
  );

  it.each(RULES)(
    "%s, the person's own money, cancelled by the step back, comes back first and pays %d paise",
    async (rule, paise) => {
      const own = () => ({
        rule,
        links: [],
        incentives: [
          inc('c', { status: 'APPROVED', approvedAt: BEFORE }),
          inc('c', { id: 'i-tl', recipientId: 'tl' }),
        ],
        payouts: [pay('c', { approvedAt: BEFORE })],
      });
      const s = seat(own());
      await s.leave();
      expect(s.earned() + s.vendorKeeps()).toBe(0);
      await s.dropAfterLeaving(DAY[45]);
      const straight = seat(own());
      await straight.drop(DAY[45]);
      for (const each of [s, straight]) {
        await each.approveAll();
        expect(each.earned()).toBe(paise);
        expect(each.earned(true)).toBe(paise);
        expect(each.vendorKeeps()).toBe(paise);
      }
      expect(s.incentive('i-c').approvedAt).toBeNull();
      expect(s.payout('p-c').approvedAt).toBeNull();
    },
  );

  it('gives back one full amount, never two, when the person returns to Joined after such a drop', async () => {
    const s = seat({
      rule: 'PRO_RATA',
      links: [],
      incentives: [inc('c')],
      payouts: [pay('c')],
    });
    await s.leave();
    await s.dropAfterLeaving(DAY[45]);
    await s.back('c');
    expect(s.earned()).toBe(FULL);
    expect(s.vendorKeeps()).toBe(FULL);
    expect(s.held()).toBe(0);
  });

  it('leaves money already paid as it is and puts back nothing beside it', async () => {
    const s = seat({
      rule: 'ZERO',
      links: [],
      incentives: [
        inc('c', { status: 'PAID' }),
        inc('c', {
          id: 'i-old',
          status: 'LAPSED',
          reason: LEFT_JOINED_REASON,
        }),
      ],
      payouts: [
        pay('c', { status: 'PAID', paidPaise: FULL }),
        pay('c', {
          id: 'p-old',
          status: 'CANCELLED',
          cancelledReason: LEFT_JOINED_REASON,
        }),
      ],
    });
    await s.dropAfterLeaving(DAY[45]);
    expect(s.incentive('i-c').status).toBe('PAID');
    expect(s.incentive('i-old').status).toBe('LAPSED');
    expect(s.payout('p-old').status).toBe('CANCELLED');
  });

  it('never puts back what was lapsed or cancelled for another reason', async () => {
    const s = seat({
      rule: 'FULL',
      incentives: [lapsed],
      payouts: [pay('c', { status: 'CANCELLED', cancelledReason: 'By hand.' })],
    });
    await s.dropAfterLeaving(DAY[45]);
    expect(s.earned()).toBe(0);
    expect(s.vendorKeeps()).toBe(0);
    expect(s.payoutEvents).toHaveLength(0);
  });

  it('refuses with 409 when the cancelled payout changed at the same moment', async () => {
    const db = {
      joining: { findUnique: vi.fn().mockResolvedValue(null) },
      vendorPayout: {
        findFirst: vi
          .fn()
          .mockResolvedValueOnce(null)
          .mockResolvedValueOnce({ id: 'p-c' }),
        updateMany: vi.fn().mockResolvedValue({ count: 0 }),
      },
    } as unknown as Prisma.TransactionClient;
    await expect(restoreLeftPayout(db, 's-c', 'u-1')).rejects.toThrow(
      ConflictException,
    );
  });
});

/** ₹10,000 of ₹30,000 paid to C before the link; the payout waits to be brought down by it. */
const cPaidTen = () => pay('c', { paidPaise: 1_000_000 });

describe('a liability recorded by hand on the first candidate while the replacement has the seat (T-2545b)', () => {
  it.each([
    ['₹10,000', 2_000_000, 1_000_000],
    ['nothing', FULL, 0],
    ['₹29,999.99', 1, 2_999_999],
  ])(
    'A keeps %s: the replacement is raised the rest, so the seat pays ₹30,000, to be approved again',
    async (_name, taken, keeps) => {
      const s = seat({ rule: 'PRO_RATA', payouts: [pay('a'), cancelled] });
      await s.byHand('p-a', taken);
      expect(s.vendorKeeps()).toBe(FULL);
      expect(s.liveOf('c')).toHaveLength(0);
      vi.mocked(notifyVendorJoined).mockClear();
      await s.approveAll();
      expect(s.vendorKeeps()).toBe(FULL);
      const own = s.liveOf('c');
      expect(own).toHaveLength(1);
      expect(own[0]).toMatchObject({
        status: 'DUE',
        amountPaise: FULL,
        adjustmentPaise: keeps === 0 ? 0 : -keeps,
        approvedAt: null,
      });
      // The vendor heard of the joining long ago: this is the priced notice, with the rest.
      expect(vi.mocked(notifyVendorJoined).mock.lastCall?.[1]).toMatchObject({
        joiningId: 'c',
        priced: true,
        payout: { amountPaise: FULL - keeps },
      });
    },
  );

  it('counts a claw-back of paid money as not kept: ₹30,000 paid on A, ₹20,000 to recover, ₹20,000 for C', async () => {
    const s = seat({
      rule: 'PRO_RATA',
      payouts: [pay('a', { status: 'PAID', paidPaise: FULL }), cancelled],
    });
    await s.byHand('p-a', 2_000_000);
    await s.approveAll();
    expect(s.liabilities[0]).toMatchObject({ clawbackPaise: 2_000_000 });
    expect(s.payout('p-a')).toMatchObject({ status: 'PAID', paidPaise: FULL });
    expect(s.liveOf('c')).toMatchObject([
      { amountPaise: FULL, adjustmentPaise: -1_000_000 },
    ]);
    expect(s.vendorKeeps()).toBe(FULL);
  });

  it('gives the rest on the payout C was paid ₹10,000 of before the link, never a second one', async () => {
    const s = seat({
      rule: 'PRO_RATA',
      payouts: [pay('a'), cPaidTen()],
      links: [],
    });
    await s.link('a', 'c');
    expect(s.payout('p-a').adjustmentPaise).toBe(-1_000_000);
    await s.byHand('p-a', 1_500_000);
    await s.approveAll();
    // A keeps ₹5,000, so C goes from ₹10,000 to ₹25,000 and is due again.
    expect(s.liveOf('c')).toMatchObject([
      {
        id: 'p-c',
        status: 'DUE',
        paidPaise: 1_000_000,
        adjustmentPaise: -500_000,
        approvedAt: null,
      },
    ]);
    expect(s.vendorKeeps()).toBe(FULL);
  });

  it('counts everyone of the chain: C was paid ₹10,000, A is left ₹5,000, so D gets ₹15,000', async () => {
    const s = seat({
      rule: 'PRO_RATA',
      payouts: [pay('a'), cPaidTen(), pay('d')],
      links: [],
    });
    await s.link('a', 'c');
    await s.link('c', 'd');
    expect(s.liveOf('d')).toHaveLength(0);
    await s.byHand('p-a', 1_500_000);
    await s.approveAll();
    expect(s.vendorKeeps()).toBe(FULL);
    expect(s.liveOf('d')).toMatchObject([
      { amountPaise: FULL, adjustmentPaise: -1_500_000 },
    ]);
  });

  it('the same when the liability was approved before D was linked: D’s own payout goes down to the ₹15,000', async () => {
    const s = seat({
      rule: 'ZERO',
      payouts: [pay('a'), cPaidTen(), pay('d')],
      links: [],
    });
    await s.link('a', 'c');
    await s.drop(DAY[45]);
    // The rule waits on C's own ₹10,000 and on A; a person settles A at ₹5,000 instead, and D joins.
    await s.rejectAll();
    await s.byHand('p-a', 1_500_000);
    await s.approveAll();
    await s.link('c', 'd');
    expect(s.payout('p-d')).toMatchObject({
      status: 'DUE',
      adjustmentPaise: -1_500_000,
    });
    expect(s.vendorKeeps()).toBe(FULL);
  });

  it('a liability on C, whose own payout is the rest, leaves D what both do not keep', async () => {
    const s = seat({ rule: 'PRO_RATA', payouts: [pay('a'), cancelled] });
    await s.byHand('p-a', 2_000_000);
    await s.approveAll();
    await s.drop(DAY[45]);
    await s.link('c', 'd');
    const [c] = s.liveOf('c');
    await s.byHand(c?.id as string, 1_500_000);
    await s.approveAll();
    expect(s.liveOf('d')).toMatchObject([
      { amountPaise: FULL, adjustmentPaise: -1_500_000 },
    ]);
    expect(s.vendorKeeps()).toBe(FULL);
  });

  it('a proposed or rejected one changes nothing while C is at Joined', async () => {
    const s = seat({ rule: 'ZERO', payouts: [pay('a'), cancelled] });
    await s.byHand('p-a', FULL);
    await s.rejectAll();
    expect(s.liveOf('c')).toHaveLength(0);
    expect(s.payout('p-a').heldAt).toBeNull();
    expect(s.liabilities).toHaveLength(1);
    expect(s.vendorKeeps()).toBe(FULL);
  });

  it('nobody else in the seat: nothing is raised for the one who was cut', async () => {
    const s = seat({ rule: 'PRO_RATA', payouts: [pay('a')], links: [] });
    await s.byHand('p-a', 2_000_000);
    await s.approveAll();
    expect(s.payouts).toHaveLength(1);
    expect(s.vendorKeeps()).toBe(1_000_000);
  });

  it('approved, then C drops on day 45: half of the ₹20,000 rest stays, and all of it is back when C returns', async () => {
    const s = seat({ rule: 'PRO_RATA', payouts: [pay('a'), cancelled] });
    await s.byHand('p-a', 2_000_000);
    await s.approveAll();
    await s.drop(DAY[45]);
    expect(s.live('PROPOSED')).toMatchObject([{ amountPaise: 1_000_000 }]);
    await s.back();
    expect(s.vendorKeeps()).toBe(FULL);
    await s.drop(DAY[45]);
    await s.approveAll();
    expect(s.vendorKeeps()).toBe(2_000_000);
  });

  it.each(['ZERO', 'PRO_RATA', 'FULL'] as const)(
    '%s, it still waits when C drops: approved, C is raised the rest under the rule, and its return or replacement ends at ₹30,000',
    async (rule) => {
      for (const next of ['back', 'link'] as const) {
        const s = seat({
          rule,
          payouts: [pay('a'), cancelled, pay('d')],
        });
        if (next === 'back') s.payouts.pop();
        await s.byHand('p-a', 2_000_000);
        await s.drop(DAY[45]);
        await s.approveAll();
        expect(s.liveOf('c')).toHaveLength(1);
        expect(s.payout('p-a')).toMatchObject({
          adjustmentPaise: -2_000_000,
          heldAt: null,
        });
        if (next === 'back') await s.back();
        else await s.link('c', 'd');
        // C's payout stands for the seat, so D gets none of its own beside it.
        expect(s.liveOf('c')).toHaveLength(1);
        expect(s.liveOf('d')).toHaveLength(0);
        expect(s.vendorKeeps()).toBe(FULL);
      }
    },
  );

  it.each([
    ['ZERO', DAY[45], 0],
    ['PRO_RATA', DAY[45], 1_500_000],
    ['PRO_RATA', LAST_DAY, FULL],
    ['FULL', DAY[45], FULL],
  ] as const)(
    '%s, it still waits when C drops on %s: rejected, the client rule that stepped aside for it is applied, %d paise',
    async (rule, dropDay, keeps) => {
      const s = seat({ rule, payouts: [pay('a'), cancelled] });
      await s.byHand('p-a', 2_000_000);
      await s.drop(dropDay);
      expect(s.liabilities).toHaveLength(1);
      await s.rejectAll();
      const waits = keeps !== FULL;
      expect(s.live('PROPOSED')).toHaveLength(waits ? 1 : 0);
      if (waits) {
        expect(s.live('PROPOSED')[0]).toMatchObject({
          payoutId: 'p-a',
          note: SEAT_DROP_RULE_NOTE,
        });
      }
      expect(s.payout('p-a').holdReason).toBe(waits ? DROP_HOLD_REASON : null);
      await s.approveAll();
      expect(s.vendorKeeps()).toBe(keeps);
      expect(s.liveOf('c')).toHaveLength(0);
    },
  );

  it("the rule's own rejected liability is not proposed again, nor is one once D has the seat", async () => {
    const s = seat({ rule: 'ZERO', payouts: [pay('a'), cancelled] });
    await s.drop(DAY[45]);
    await s.rejectAll();
    expect(s.liabilities).toHaveLength(1);
    const t = seat({ rule: 'ZERO', payouts: [pay('a'), cancelled, pay('d')] });
    await t.byHand('p-a', FULL);
    await t.drop(DAY[45]);
    await t.link('c', 'd');
    await t.rejectAll();
    expect(t.liabilities).toHaveLength(1);
    expect(t.vendorKeeps()).toBe(FULL);
  });

  it('is a 409 when a link finished while the seat was being locked', async () => {
    const s = seat({ rule: 'ZERO', payouts: [pay('a')], links: [] });
    const taken = { replacementJoiningId: 'c' };
    const reads = vi
      .fn()
      .mockResolvedValue(null)
      .mockResolvedValueOnce(null) // nobody has the seat yet
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(taken);
    const db = { ...s.db, replacementCase: { findFirst: reads } };
    await expect(
      lockSeatOf(db as unknown as Prisma.TransactionClient, 'p-a'),
    ).rejects.toThrow(ConflictException);
  });
});

describe('links made in reverse order: C to D first, then A to C (T-2545e)', () => {
  const REVERSE: [string, string, Date][] = [['c', 'd', BEFORE]];
  const held = { heldAt: BEFORE, holdReason: DROP_HOLD_REASON };
  /** An approved liability by hand that left a payout `keeps`. */
  const settle = async (
    s: ReturnType<typeof seat>,
    id: string,
    keeps: number,
  ) => {
    const taken = FULL - keeps;
    s.liabilities.push({
      id: `li-${id}`,
      payoutId: id,
      status: 'APPROVED',
      amountPaise: taken,
      adjustmentId: `ad-${id}`,
    });
    await s.db.vendorPayoutAdjustment.create({
      data: {
        id: `ad-${id}`,
        payoutId: id,
        amountPaise: -taken,
        reason: 'Held back.',
      } as never,
    });
    s.payout(id).adjustmentPaise =
      (s.payout(id).adjustmentPaise as number) - taken;
  };
  /** The share C kept, taken off D when C to D was linked. */
  const share = async (
    s: ReturnType<typeof seat>,
    id: string,
    paise: number,
  ) => {
    await s.db.vendorPayoutAdjustment.create({
      data: {
        payoutId: id,
        amountPaise: -paise,
        reason: SEAT_SHARE_REASON,
      } as never,
    });
    s.payout(id).adjustmentPaise =
      (s.payout(id).adjustmentPaise as number) - paise;
  };

  it('A stands: D, never weighed against A before, is cancelled, and so is an unpaid one of C', async () => {
    for (const own of [[], [pay('c')]]) {
      const s = seat({
        rule: 'PRO_RATA',
        payouts: [pay('a', held), ...own, pay('d', { approvedAt: BEFORE })],
        links: REVERSE,
      });
      await s.link('a', 'c');
      expect(s.payout('p-d').status).toBe('CANCELLED');
      expect(s.liveOf('c')).toHaveLength(0);
      expect(s.payout('p-a').heldAt).toBeNull();
      expect(s.vendorKeeps()).toBe(FULL);
    }
  });

  it('A was settled at ₹10,000: D goes down to ₹20,000', async () => {
    const s = seat({
      rule: 'PRO_RATA',
      payouts: [pay('a'), pay('d')],
      links: REVERSE,
    });
    await settle(s, 'p-a', 1_000_000);
    await s.link('a', 'c');
    expect(s.payout('p-d')).toMatchObject({
      status: 'DUE',
      adjustmentPaise: -1_000_000,
    });
    expect(s.vendorKeeps()).toBe(FULL);
  });

  it.each([
    [1_000_000, 2_000_000],
    [FULL, 0],
  ])(
    'what D was paid (%d paise) stays, and A gives it up',
    async (paidPaise, left) => {
      const s = seat({
        rule: 'PRO_RATA',
        payouts: [
          pay('a', held),
          pay('d', { paidPaise, status: paidPaise === FULL ? 'PAID' : 'DUE' }),
        ],
        links: REVERSE,
      });
      await s.link('a', 'c');
      expect(s.vendorKeeps()).toBe(FULL);
      expect(s.liveOf('d')).toHaveLength(1);
      expect(
        s
          .liveOf('a')
          .map(
            (p) => (p.amountPaise as number) + (p.adjustmentPaise as number),
          ),
      ).toEqual(left === 0 ? [] : [left]);
    },
  );

  it('A and C both settled at ₹10,000: C keeps its own, D is left the last ₹10,000', async () => {
    const s = seat({
      rule: 'PRO_RATA',
      payouts: [pay('a'), pay('c'), pay('d')],
      links: REVERSE,
    });
    await settle(s, 'p-a', 1_000_000);
    await settle(s, 'p-c', 1_000_000);
    await share(s, 'p-d', 1_000_000);
    await s.link('a', 'c');
    expect(s.payout('p-c')).toMatchObject({ adjustmentPaise: -2_000_000 });
    expect(s.payout('p-d')).toMatchObject({ adjustmentPaise: -2_000_000 });
    expect(s.vendorKeeps()).toBe(FULL);
  });

  it('A settled at ₹10,000, C stands and D was paid ₹10,000: C gives up the difference', async () => {
    const s = seat({
      rule: 'PRO_RATA',
      payouts: [
        pay('a'),
        pay('c', { amountPaise: FULL }),
        pay('d', { status: 'PAID', paidPaise: 1_000_000 }),
      ],
      links: REVERSE,
    });
    await settle(s, 'p-a', 1_000_000);
    await share(s, 'p-d', 2_000_000);
    await s.link('a', 'c');
    expect(s.vendorKeeps()).toBe(FULL);
    expect(s.payout('p-a').adjustmentPaise).toBe(-2_000_000);
    expect(s.payout('p-c').adjustmentPaise).toBe(-2_000_000);
  });

  it('everything was paid already: it stays, and the event is written once', async () => {
    const paid = { status: 'PAID', paidPaise: FULL };
    const s = seat({
      rule: 'PRO_RATA',
      payouts: [pay('a', paid), pay('d', paid)],
      links: REVERSE,
    });
    await s.link('a', 'c');
    expect(s.vendorKeeps()).toBe(2 * FULL);
    expect(s.payoutEvents).toHaveLength(0);
  });
});

describe("the invoice a replacement's percent of revenue was priced on is raised again (T-2545e)", () => {
  /** 10% of ₹3,00,000 is ₹30,000. */
  const FEE = 30_000_000;
  const term = { jdTermKind: 'PERCENT_OF_REVENUE' };
  const priced = (over: Row = {}, links?: [string, string, Date][]) =>
    seat({
      rule: 'PRO_RATA',
      percent: true,
      lines: [{ joiningId: 'a', feePaise: FEE, invoiceId: 'inv-1' }],
      payouts: [pay('c', { ...term, vendorId: 'v-1', ...over })],
      links,
    });

  it('moves the payout to the new line and keeps the share cut: ₹36,000 less ₹10,000', async () => {
    const s = priced({ adjustmentPaise: -1_000_000 });
    await s.reinvoice('a', 36_000_000);
    expect(s.payout('p-c')).toMatchObject({
      status: 'DUE',
      amountPaise: 3_600_000,
      flatPaise: 3_600_000,
      adjustmentPaise: -1_000_000,
    });
    expect(s.payoutEvents).toMatchObject([
      { payoutId: 'p-c', kind: 'REPRICED', toAmountPaise: 3_600_000 },
    ]);
    // Only the seat's own line moves it: raised again at the same fee it writes nothing more.
    await s.reinvoice('a', 36_000_000);
    expect(s.payoutEvents).toHaveLength(1);
  });

  it('follows the line of any earlier joining of the chain', async () => {
    const s = seat({
      rule: 'PRO_RATA',
      percent: true,
      lines: [{ joiningId: 'a', feePaise: FEE, invoiceId: 'inv-1' }],
      payouts: [pay('d', { ...term, vendorId: 'v-1' })],
      links: [
        ['a', 'c', BEFORE],
        ['c', 'd', LINKED],
      ],
    });
    await s.reinvoice('a', 24_000_000);
    expect(s.payout('p-d').amountPaise).toBe(2_400_000);
  });

  it.each([
    ['approved', { approvedAt: BEFORE }],
    ['part paid', { paidPaise: 1_000_000 }],
    ['paid', { status: 'PAID', paidPaise: FULL }],
    ['cancelled', { status: 'CANCELLED' }],
    ['priced by the vendor terms', { jdTermKind: null }],
  ])('leaves a payout that is %s as it is', async (_name, over) => {
    const s = priced(over);
    await s.reinvoice('a', 36_000_000);
    expect(s.payout('p-c').amountPaise).toBe(FULL);
    expect(s.payoutEvents).toHaveLength(0);
  });

  it('leaves one billed on its own line, and one in another seat', async () => {
    const s = seat({
      rule: 'PRO_RATA',
      percent: true,
      lines: [
        { joiningId: 'a', feePaise: FEE, invoiceId: 'inv-1' },
        { joiningId: 'c', feePaise: FEE, invoiceId: 'inv-2' },
      ],
      payouts: [pay('c', { ...term, vendorId: 'v-1' })],
    });
    await s.reinvoice('a', 36_000_000);
    expect(s.payout('p-c').amountPaise).toBe(FULL);
    const other = priced({}, []);
    await other.reinvoice('a', 36_000_000);
    expect(other.payout('p-c').amountPaise).toBe(FULL);
  });
});

describe('the order of deciding a liability by hand and of the drop does not change what the seat pays (T-2545b)', () => {
  type Seat = ReturnType<typeof seat>;
  const drops = {
    'after the period': (s: Seat) => s.dropAfterPeriod(),
    'on day 30': (s: Seat) => s.drop(DAY[30]),
    'on day 45': (s: Seat) => s.drop(DAY[45]),
    'on the last day': (s: Seat) => s.drop(LAST_DAY),
  };
  type When = keyof typeof drops;
  /** A decided, then C dropped; and C dropped, then A decided. What the rule proposes for C is left waiting. */
  const both = async (
    rule: ClientDropPayoutRule,
    when: When,
    how: 'approveAll' | 'rejectAll',
    payouts: () => Row[] = () => [pay('a'), cancelled],
    taken = 2_000_000,
  ) => {
    const run = async (first: 'decided' | 'dropped') => {
      const s = seat({ rule, payouts: payouts(), links: [] });
      await s.link('a', 'c');
      await s.byHand('p-a', taken);
      if (first === 'decided') await s[how]();
      await drops[when](s);
      if (first === 'dropped') await s[how]();
      return s;
    };
    return [await run('decided'), await run('dropped')] as const;
  };
  /** D joins with a payout of its own and takes the seat. */
  const linkD = async (s: Seat) => {
    await s.db.vendorPayout.create({ data: pay('d') as never });
    await s.link('c', 'd');
  };
  /** The seat's rows without ids and events: what each live payout is worth, and its hold. */
  const shape = (s: Seat) => ({
    seat: ['a', 'c'].map((id) =>
      s.liveOf(id).map((p) => ({
        status: p.status,
        worth: (p.amountPaise as number) + (p.adjustmentPaise as number),
        paid: p.paidPaise,
        hold: p.holdReason,
      })),
    ),
    waiting: s.live('PROPOSED').map((l) => l.amountPaise),
    keeps: s.vendorKeeps(),
  });

  it.each([
    ['PRO_RATA', 'after the period', FULL],
    ['ZERO', 'after the period', FULL],
    ['PRO_RATA', 'on day 45', 2_000_000],
    ['PRO_RATA', 'on the last day', FULL],
    ['FULL', 'on day 45', FULL],
    ['ZERO', 'on day 45', 1_000_000],
  ] as [ClientDropPayoutRule, When, number][])(
    'A keeps ₹10,000, %s, C dropped %s: %d paise in both orders, with the same rows',
    async (rule, when, paise) => {
      const orders = await both(rule, when, 'approveAll');
      expect(shape(orders[1])).toEqual(shape(orders[0]));
      for (const s of orders) {
        expect(s.liveOf('c')).toHaveLength(1);
        await s.approveAll();
        expect(s.vendorKeeps()).toBe(paise);
      }
    },
  );

  it.each([
    ['PRO_RATA', 'on day 45'],
    ['PRO_RATA', 'on the last day'],
    ['FULL', 'on day 45'],
    ['ZERO', 'on day 45'],
  ] as [ClientDropPayoutRule, When][])(
    '%s, C dropped %s: D linked or C back ends at ₹30,000 in both orders, the rule waiting or approved',
    async (rule, when) => {
      for (const next of ['link', 'back'] as const) {
        for (const approved of [false, true]) {
          for (const s of await both(rule, when, 'approveAll')) {
            if (approved) await s.approveAll();
            if (next === 'link') await linkD(s);
            else await s.back();
            expect(s.vendorKeeps()).toBe(FULL);
            for (const id of ['a', 'c', 'd'])
              expect(s.liveOf(id).length).toBeLessThanOrEqual(1);
            expect(s.live('PROPOSED')).toHaveLength(0);
          }
        }
      }
    },
  );

  it('dropped after the period, C back at Joined: still ₹30,000 on one payout each', async () => {
    for (const s of await both('PRO_RATA', 'after the period', 'approveAll')) {
      await s.back();
      expect(s.liveOf('c')).toHaveLength(1);
      expect(s.vendorKeeps()).toBe(FULL);
    }
  });

  it.each([
    ['PRO_RATA', 'after the period', FULL],
    ['PRO_RATA', 'on day 45', 1_500_000],
    ['PRO_RATA', 'on the last day', FULL],
    ['FULL', 'on day 45', FULL],
    ['ZERO', 'on day 45', 0],
  ] as [ClientDropPayoutRule, When, number][])(
    'rejected instead, %s, C dropped %s: %d paise in both orders',
    async (rule, when, paise) => {
      for (const next of ['none', 'link', 'back'] as const) {
        if (next === 'link' && when === 'after the period') continue;
        const orders = await both(rule, when, 'rejectAll');
        expect(shape(orders[1])).toEqual(shape(orders[0]));
        for (const s of orders) {
          if (next === 'link') await linkD(s);
          if (next === 'back') await s.back();
          await s.approveAll();
          expect(s.vendorKeeps()).toBe(next === 'none' ? paise : FULL);
        }
      }
    },
  );

  it.each([
    ['PRO_RATA', 'after the period', FULL],
    ['PRO_RATA', 'on day 45', 2_000_000],
    ['FULL', 'on day 45', FULL],
    ['ZERO', 'on day 45', 1_000_000],
  ] as [ClientDropPayoutRule, When, number][])(
    'A was paid ₹30,000 and ₹20,000 is clawed back, %s, C dropped %s: %d paise in both orders',
    async (rule, when, paise) => {
      const orders = await both(rule, when, 'approveAll', () => [
        pay('a', { status: 'PAID', paidPaise: FULL }),
        cancelled,
      ]);
      expect(shape(orders[1])).toEqual(shape(orders[0]));
      for (const s of orders) {
        expect(s.payout('p-a').paidPaise).toBe(FULL);
        await s.approveAll();
        expect(s.vendorKeeps()).toBe(paise);
        await s.back();
        expect(s.vendorKeeps()).toBe(FULL);
      }
    },
  );

  // C was paid ₹10,000 before the link and A is left ₹5,000, so the rest makes C's payout ₹25,000.
  it.each([
    ['PRO_RATA', 'after the period', FULL],
    ['PRO_RATA', 'on day 45', 1_750_000],
    ['FULL', 'on day 45', FULL],
    ['ZERO', 'on day 45', 500_000],
  ] as [ClientDropPayoutRule, When, number][])(
    'C was paid ₹10,000 before the link, %s, C dropped %s: %d paise in both orders',
    async (rule, when, paise) => {
      const paidC = () => [pay('a'), cPaidTen()];
      const orders = await both(rule, when, 'approveAll', paidC, 1_500_000);
      expect(shape(orders[1])).toEqual(shape(orders[0]));
      for (const s of orders) {
        await s.approveAll();
        expect(s.vendorKeeps()).toBe(paise);
        await s.back();
        expect(s.vendorKeeps()).toBe(FULL);
      }
    },
  );

  it.each([
    ['PRO_RATA', 1_750_000],
    ['ZERO', 500_000],
  ] as const)(
    "%s: C's own share was settled before A's liability is approved, so only what the rule leaves of the rest is added",
    async (rule, paise) => {
      const s = seat({ rule, payouts: [pay('a'), cPaidTen()], links: [] });
      await s.link('a', 'c');
      await s.byHand('p-a', 1_500_000);
      await s.drop(DAY[45]);
      const byHand = s.liabilities[0] as Row;
      byHand.status = 'HELD_BY_TEST';
      await s.approveAll();
      byHand.status = 'PROPOSED';
      await s.approveAll();
      expect(s.vendorKeeps()).toBe(paise);
      await s.back();
      expect(s.vendorKeeps()).toBe(FULL);
    },
  );

  it('C drops on day 30, the rule is approved and C is back: ₹30,000, also where more is missing than the share cut', async () => {
    for (const keeps of [1_000_000, 0]) {
      const orders = await both(
        'PRO_RATA',
        'on day 30',
        'approveAll',
        undefined,
        FULL - keeps,
      );
      for (const s of orders) {
        await s.approveAll();
        // A third of the rest: ₹6,666.67 of ₹20,000, ₹10,000 of ₹30,000.
        expect(s.vendorKeeps()).toBe(keeps === 0 ? 1_000_000 : 1_666_667);
        await s.back();
        expect(s.vendorKeeps()).toBe(FULL);
        expect(s.liveOf('c')).toHaveLength(1);
      }
    }
  });

  it('the case was cancelled by hand after the drop: the rule still holds, approved or rejected late', async () => {
    for (const [how, paise] of [
      ['approveAll', 2_000_000],
      ['rejectAll', 1_500_000],
    ] as const) {
      const s = seat({ rule: 'PRO_RATA', payouts: [pay('a'), cancelled] });
      await s.byHand('p-a', 2_000_000);
      await s.drop(DAY[45]);
      const own = s.cases.find((c) => c.originalJoiningId === 'c') as Row;
      own.status = 'CANCELLED';
      await s[how]();
      await s.approveAll();
      expect(s.vendorKeeps()).toBe(paise);
    }
  });

  it('Zero, then the drop day is corrected to outside the period: ₹30,000 in both orders', async () => {
    for (const s of await both('ZERO', 'on day 45', 'approveAll')) {
      await s.outside();
      expect(s.vendorKeeps()).toBe(FULL);
      expect(s.held()).toBe(0);
    }
  });

  it.each([
    ['ZERO', 1_000_000],
    ['PRO_RATA', 2_000_000],
    ['FULL', FULL],
  ] as const)(
    '%s, approved while C was back at Selected, then C is dropped on day 45: %d paise',
    async (rule, paise) => {
      const s = seat({
        rule,
        payouts: [
          pay('a'),
          pay('c', {
            status: 'CANCELLED',
            cancelledReason: REPLACEMENT_SEAT_REASON,
          }),
        ],
      });
      await s.byHand('p-a', 2_000_000);
      await s.leave();
      await s.approveAll();
      expect(s.liveOf('c')).toHaveLength(0);
      await s.dropAfterLeaving(DAY[45]);
      expect(s.liveOf('c')).toHaveLength(1);
      await s.approveAll();
      expect(s.vendorKeeps()).toBe(paise);
    },
  );

  it('a payout of C cancelled by hand does not come back when C is dropped from Selected', async () => {
    const s = seat({
      rule: 'FULL',
      payouts: [pay('a'), pay('c', { status: 'CANCELLED' })],
    });
    await s.byHand('p-a', 2_000_000);
    await s.leave();
    await s.approveAll();
    await s.dropAfterLeaving(DAY[45]);
    expect(s.liveOf('c')).toHaveLength(0);
  });

  it("the rule's own liability on A settles C's drop, and so does one by hand after a person rejected it: no rest", async () => {
    const s = seat({ rule: 'PRO_RATA', payouts: [pay('a'), cancelled] });
    await s.drop(DAY[45]);
    await s.approveAll();
    expect(s.liveOf('c')).toHaveLength(0);
    expect(s.vendorKeeps()).toBe(1_500_000);
    const t = seat({ rule: 'PRO_RATA', payouts: [pay('a'), cancelled] });
    await t.drop(DAY[45]);
    await t.rejectAll();
    await t.byHand('p-a', 1_800_000);
    await t.approveAll();
    expect(t.liveOf('c')).toHaveLength(0);
    expect(t.vendorKeeps()).toBe(1_200_000);
  });
});

describe('the incentives of a seat linked in reverse order: C to D first, then A to C (T-2545f)', () => {
  const REVERSE: [string, string, Date][] = [['c', 'd', BEFORE]];
  const held = { heldAt: BEFORE, holdReason: INCENTIVE_HOLD };
  const cut = { amountPaise: 1_000_000, amountBeforeDropPaise: FULL };
  const zero = { status: 'LAPSED', reason: DROP_RULE_LAPSE_REASON };
  const paid = (paise: number, over: Row = {}): Row => ({
    status: 'PAID',
    amountPaise: paise,
    ...over,
  });
  const reverse = async (
    rule: ClientDropPayoutRule,
    incentives: Row[],
    links = REVERSE,
  ) => {
    const s = seat({ rule, incentives, links });
    await s.link('a', 'c');
    return s;
  };
  const openOn = (s: ReturnType<typeof seat>) =>
    s.incentives
      .filter((r) => r.status === 'PENDING' || r.status === 'APPROVED')
      .map((r) => [r.joiningId, r.amountPaise]);

  it.each([
    ['held', 'PRO_RATA', inc('a', held)],
    ['open at a Full client', 'FULL', inc('a', { status: 'APPROVED' })],
    ['cut to ₹10,000 and unpaid', 'PRO_RATA', inc('a', cut)],
    ['lapsed at a Zero client', 'ZERO', inc('a', zero)],
  ] as const)(
    'A %s: it has the ₹30,000, and the open one of D lapses, and so does one of C',
    async (_name, rule, first) => {
      for (const later of [
        [inc('d')],
        [inc('d', { status: 'APPROVED' })],
        [inc('c'), inc('d')],
      ]) {
        const s = await reverse(rule, [{ ...first }, ...later]);
        expect(s.earned()).toBe(FULL);
        expect(openOn(s)).toEqual([['a', FULL]]);
        expect(s.incentive('i-d')).toMatchObject({
          status: 'LAPSED',
          reason: INCENTIVE_SEAT_REASON,
        });
        expect(s.held()).toBe(0);
      }
    },
  );

  it('A settled and paid at ₹10,000: the other ₹20,000 is raised once on A, and D earns none', async () => {
    const s = await reverse('PRO_RATA', [
      inc('a', { ...cut, status: 'PAID' }),
      inc('d'),
    ]);
    expect(openOn(s)).toEqual([['a', 2_000_000]]);
    expect(s.earned()).toBe(FULL);
  });

  it.each([
    [1_000_000, [['a', 2_000_000]]],
    [FULL, []],
  ])(
    'what D was paid (%d paise) stays, and A gives it up',
    async (paise, open) => {
      for (const [rule, first] of [
        ['PRO_RATA', inc('a', held)],
        ['FULL', inc('a')],
        ['ZERO', inc('a', zero)],
      ] as const) {
        const s = await reverse(rule, [{ ...first }, inc('d', paid(paise))]);
        expect(openOn(s)).toEqual(open);
        expect(s.earned()).toBe(FULL);
      }
    },
  );

  it('C settled at ₹10,000 with its rest open: A takes the ₹20,000 and C keeps what it was paid', async () => {
    const s = await reverse('PRO_RATA', [
      inc('a', held),
      inc('c', paid(1_000_000)),
      inc('c', { id: 'i-c2', amountPaise: 2_000_000, topUpSeq: 1 }),
    ]);
    expect(openOn(s)).toEqual([['a', 2_000_000]]);
    expect(s.earned()).toBe(FULL);
  });

  it('C and D were both paid ₹10,000: A is left the last ₹10,000', async () => {
    const s = await reverse('PRO_RATA', [
      inc('a', held),
      inc('c', paid(1_000_000)),
      inc('d', paid(1_000_000)),
      inc('d', { id: 'i-d2', amountPaise: 1_000_000, topUpSeq: 1 }),
    ]);
    expect(openOn(s)).toEqual([['a', 1_000_000]]);
    expect(s.earned()).toBe(FULL);
  });

  it('everything was paid already: it stays, and nothing is raised beside it', async () => {
    const s = await reverse('PRO_RATA', [
      inc('a', paid(FULL)),
      inc('d', paid(FULL)),
    ]);
    expect(s.earned()).toBe(2 * FULL);
    expect(s.incentives).toHaveLength(2);
  });

  it('A never earned: D, or C, keeps its own', async () => {
    const d = await reverse('PRO_RATA', [inc('d')]);
    expect(openOn(d)).toEqual([['d', FULL]]);
    const c = await reverse('PRO_RATA', [inc('c')]);
    expect(openOn(c)).toEqual([['c', FULL]]);
    // A row rejected or cancelled by hand holds no seat.
    const no = await reverse('PRO_RATA', [
      inc('a', { status: 'REJECTED' }),
      inc('d'),
    ]);
    expect(openOn(no)).toEqual([['d', FULL]]);
  });

  it('keeps the two sides apart: the Recruiter on A does not take the Team Lead of D', async () => {
    const s = await reverse('PRO_RATA', [
      inc('a', held),
      inc('d'),
      inc('d', { id: 'i-tl', recipientId: 'tl' }),
    ]);
    expect(s.earned()).toBe(FULL);
    expect(s.earned(true)).toBe(FULL);
    expect(openOn(s)).toEqual([
      ['a', FULL],
      ['d', FULL],
    ]);
  });

  it('a chain of four linked last to first, and one linked in the middle, ends at ₹30,000', async () => {
    for (const order of [
      ['c-d', 'b-c', 'a-b'],
      ['c-d', 'a-b', 'b-c'],
      ['b-c', 'a-b', 'c-d'],
      ['a-b', 'b-c', 'c-d'],
    ]) {
      const s = seat({
        rule: 'PRO_RATA',
        links: [],
        incentives: [inc('a', held), inc('b'), inc('c'), inc('d')],
      });
      for (const link of order) {
        const [from, to] = link.split('-') as [string, string];
        await s.link(from, to);
      }
      expect(openOn(s)).toEqual([['a', FULL]]);
    }
  });

  it.each([
    ['lapsed at a Zero client', 'ZERO', zero, FULL],
    [
      'settled and paid at ₹10,000',
      'PRO_RATA',
      { ...cut, status: 'PAID' },
      FULL,
    ],
  ] as const)(
    'D had dropped, its own %s: when E takes the seat it does not come back beside A',
    async (_name, rule, own, total) => {
      const s = await reverse(rule, [inc('a', held), inc('d', { ...own })]);
      expect(s.earned()).toBe(total);
      await s.link('d', 'e');
      expect(s.earned()).toBe(total);
      expect(openOn(s).map(([who]) => who)).toEqual(['a']);
    },
  );

  it('C joined, was moved back and joined again before the link: a later drop does not bring its first row back', async () => {
    const s = await reverse(
      'FULL',
      [inc('a'), inc('c', { status: 'LAPSED', reason: LEFT_JOINED_REASON })],
      [],
    );
    await s.leave('c');
    await s.dropAfterLeaving(DAY[45], 'c');
    expect(s.earned()).toBe(FULL);
  });
});

describe('a link beside a monthly slab that counted the first candidate (T-2545f)', () => {
  const linkTo = async (
    slab: NonNullable<Parameters<typeof seat>[0]['slab']>,
    incentives: Row[],
    links: [string, string, Date][] = [],
  ) => {
    const s = seat({ rule: 'ZERO', links, slab, incentives });
    await s.link('a', 'c');
    return s;
  };

  it.each(['PENDING', 'APPROVED', 'PAID'])(
    'the %s slab row stays, and what C has open per joining lapses',
    async (status) => {
      const s = await linkTo({ joiningId: 'a', status }, [inc('c')]);
      expect(s.incentive('i-c')).toMatchObject({
        status: 'LAPSED',
        reason: SLAB_SEAT_REASON,
      });
      expect(s.incentive('i-slab').status).toBe(status);
      expect(s.earned()).toBe(FULL);
    },
  );

  it('so does what D has, who took the seat after C already', async () => {
    const s = await linkTo(
      { joiningId: 'a' },
      [inc('d')],
      [['c', 'd', BEFORE]],
    );
    expect(s.incentive('i-d').status).toBe('LAPSED');
    expect(s.earned()).toBe(FULL);
  });

  it('a paid one stays, and so does the other side', async () => {
    const s = await linkTo({ joiningId: 'a' }, [
      inc('c', { status: 'PAID' }),
      inc('c', { id: 'i-tl', recipientId: 'tl' }),
    ]);
    expect(s.incentive('i-c').status).toBe('PAID');
    expect(s.incentive('i-tl').status).toBe('PENDING');
  });

  it.each([
    ['of the first one was rejected', { joiningId: 'a', status: 'REJECTED' }],
    ['counted somebody else', { joiningId: 'x' }],
  ])('C keeps its own when the slab row %s', async (_name, slab) => {
    const s = await linkTo(slab, [inc('c')]);
    expect(s.incentive('i-c').status).toBe('PENDING');
  });
});

describe('the same person drops, returns and drops again: every drop ends at what the rule gives for that drop (T-2545b)', () => {
  type Seat = ReturnType<typeof seat>;
  const paid = (paise: number): Row =>
    paise === 0
      ? {}
      : { paidPaise: paise, status: paise === FULL ? 'PAID' : 'DUE' };
  /** What the rule keeps of ₹30,000 on each day used below. */
  const KEEPS = {
    ZERO: { [DAY[30]]: 0, [DAY[45]]: 0, [DAY_60]: 0 },
    PRO_RATA: {
      [DAY[30]]: 1_000_000,
      [DAY[45]]: 1_500_000,
      [DAY_60]: 2_000_000,
    },
    FULL: { [DAY[30]]: FULL, [DAY[45]]: FULL, [DAY_60]: FULL },
  } as Record<ClientDropPayoutRule, Record<string, number>>;
  /** Where the seat's ₹30,000 stands before the first drop. */
  const SEATS = {
    'their own first seat': (over: Row) => ({
      payouts: [pay('c', over)],
      links: [],
    }),
    "a replacement whose own payout has the seat, A's cancelled": (
      over: Row,
    ) => ({
      payouts: [pay('a', { status: 'CANCELLED' }), pay('c', over)],
    }),
    "a replacement while the seat's payout stands on A": (over: Row) => ({
      payouts: [pay('a', over), cancelled],
    }),
  } satisfies Record<
    string,
    (over: Row) => { payouts: Row[]; links?: [string, string, Date][] }
  >;
  /** Settles a drop: held and proposed while the rule takes something, then approved. */
  const round = async (s: Seat, rule: ClientDropPayoutRule, day: string) => {
    await s.drop(day);
    const takes = FULL - (KEEPS[rule][day] as number);
    expect(
      s.live('PROPOSED').reduce((sum, l) => sum + (l.amountPaise as number), 0),
    ).toBe(takes);
    for (const p of [...s.liveOf('a'), ...s.liveOf('c')]) {
      // An unpaid one is on the drop's hold until then; one with money paid is stopped by the open liability.
      expect(p.holdReason).toBe(
        takes > 0 && p.paidPaise === 0 ? DROP_HOLD_REASON : null,
      );
    }
    await s.approveAll();
    expect(s.vendorKeeps()).toBe(KEEPS[rule][day]);
    // At most one live liability per payout: the partial unique index.
    for (const p of s.payouts) {
      expect(
        s.liabilities.filter(
          (l) => l.payoutId === p.id && l.status !== 'REJECTED',
        ).length,
      ).toBeLessThanOrEqual(1);
    }
  };
  const linkD = async (s: Seat) => {
    await s.db.vendorPayout.create({ data: pay('d') as never });
    await s.link('c', 'd');
  };

  for (const rule of ['ZERO', 'PRO_RATA', 'FULL'] as const) {
    for (const [name, build] of Object.entries(SEATS)) {
      it.each([
        ['unpaid', 0],
        ['₹10,000 paid', 1_000_000],
        ['paid', FULL],
      ])(
        `${rule}, ${name}, %s: two and three rounds, then D`,
        async (_n, p) => {
          for (const days of [
            [DAY[45], DAY[45]],
            [DAY[45], DAY_60],
            [DAY_60, DAY[30]],
            [DAY[45], DAY_60, DAY[45]],
            [DAY[30], DAY[45], DAY_60],
          ]) {
            const s = seat({ rule, ...build(paid(p)) });
            for (const [i, day] of days.entries()) {
              if (i > 0) {
                await s.back();
                expect(s.vendorKeeps()).toBe(FULL);
                expect(s.live('APPROVED')).toHaveLength(
                  // A cancelled payout keeps the liability that took all of it; a new payout is raised.
                  s
                    .live('APPROVED')
                    .filter(
                      (l) =>
                        s.payout(l.payoutId as string).status === 'CANCELLED',
                    ).length,
                );
              }
              await round(s, rule, day);
            }
            await linkD(s);
            expect(s.vendorKeeps()).toBe(FULL);
          }
        },
      );
    }
  }

  it('paid in full after each return: the next drop claws back its own share, never less', async () => {
    const s = seat({ rule: 'PRO_RATA', payouts: [pay('c')], links: [] });
    await round(s, 'PRO_RATA', DAY[45]);
    await s.back();
    Object.assign(s.payout('p-c'), { status: 'PAID', paidPaise: FULL });
    await s.drop(DAY_60);
    await s.approveAll();
    expect(s.live('APPROVED')).toMatchObject([
      { amountPaise: 1_000_000, reducedPaise: 0, clawbackPaise: 1_000_000 },
    ]);
    expect(s.vendorKeeps()).toBe(2_000_000);
  });

  it.each([
    ['received by hand', { recoveredAt: AFTER, recoveredById: 'acc' }],
    ['netted into another payout', { offsets: [{ offsetPaise: 1_500_000 }] }],
  ])(
    'a claw-back %s is given back on the return, and the next drop is still worked out on ₹30,000',
    async (_name, cleared) => {
      const s = seat({
        rule: 'PRO_RATA',
        payouts: [pay('c', paid(FULL))],
        links: [],
      });
      await s.drop(DAY[45]);
      await s.approveAll();
      Object.assign(s.live('APPROVED')[0] as Row, cleared);
      await s.back();
      // The vendor gave ₹15,000 back, so it is owed again on top of the ₹30,000 paid.
      expect(s.payout('p-c')).toMatchObject({
        status: 'DUE',
        paidPaise: FULL,
        adjustmentPaise: 1_500_000,
      });
      await s.drop(DAY[45]);
      expect(s.live('PROPOSED')).toMatchObject([{ amountPaise: 1_500_000 }]);
      await s.approveAll();
      // Held back from what was owed again: ₹30,000 paid less the ₹15,000 given back before.
      expect(s.payout('p-c')).toMatchObject({
        status: 'PAID',
        adjustmentPaise: 0,
      });
      expect(s.live('APPROVED')).toMatchObject([{ clawbackPaise: 0 }]);
    },
  );

  it('a claw-back netted in part: only that part is owed again', async () => {
    const s = seat({
      rule: 'ZERO',
      payouts: [pay('c', paid(FULL))],
      links: [],
    });
    await s.drop(DAY[45]);
    await s.approveAll();
    Object.assign(s.live('APPROVED')[0] as Row, {
      offsets: [{ offsetPaise: 400_000 }],
    });
    await s.back();
    expect(s.payout('p-c')).toMatchObject({
      status: 'DUE',
      adjustmentPaise: 400_000,
    });
    await s.drop(DAY[45]);
    await s.approveAll();
    expect(s.live('APPROVED')).toMatchObject([
      { amountPaise: FULL, reducedPaise: 400_000, clawbackPaise: 2_600_000 },
    ]);
  });

  it.each([
    ['ZERO', 1_000_000, 1_000_000],
    ['PRO_RATA', 2_000_000, 2_333_333],
    ['FULL', FULL, FULL],
  ] as const)(
    "%s, A keeps ₹10,000 by hand, approved before or after C's first drop: day 45 %d paise, then day 60 %d",
    async (rule, first, second) => {
      for (const early of [true, false]) {
        const s = seat({ rule, payouts: [pay('a'), cancelled] });
        await s.byHand('p-a', 2_000_000);
        if (early) await s.approveAll();
        await s.drop(DAY[45]);
        await s.approveAll();
        await s.approveAll();
        expect(s.vendorKeeps()).toBe(first);
        await s.back();
        expect(s.vendorKeeps()).toBe(FULL);
        // A's own settlement is no drop of C's.
        expect(s.payout('p-a').adjustmentPaise).toBe(-2_000_000);
        await s.drop(DAY_60);
        await s.approveAll();
        expect(s.vendorKeeps()).toBe(second);
        await s.back();
        await s.drop(DAY[45]);
        await s.approveAll();
        expect(s.vendorKeeps()).toBe(first);
        await linkD(s);
        expect(s.vendorKeeps()).toBe(FULL);
      }
    },
  );

  it("a person's own answer to C's first drop, by hand on A, ends with C's return as the rule's does", async () => {
    const s = seat({ rule: 'PRO_RATA', payouts: [pay('a'), cancelled] });
    await s.drop(DAY[45]);
    await s.rejectAll();
    await s.byHand('p-a', 1_800_000);
    await s.approveAll();
    expect(s.vendorKeeps()).toBe(1_200_000);
    await s.back();
    expect(s.payout('p-a').adjustmentPaise).toBe(0);
    expect(s.vendorKeeps()).toBe(FULL);
    await s.drop(DAY[45]);
    await s.approveAll();
    expect(s.vendorKeeps()).toBe(1_500_000);
  });

  it('a liability by hand on A while C is back leaves C a rest of its own: a later return does not undo it beside that rest', async () => {
    const s = seat({ rule: 'PRO_RATA', payouts: [pay('a'), cancelled] });
    await s.drop(DAY[45]);
    await s.rejectAll();
    await s.back();
    // A person cuts A for A's own drop, so C is raised the ₹20,000 rest.
    await s.byHand('p-a', 2_000_000);
    await s.approveAll();
    expect(s.vendorKeeps()).toBe(FULL);
    for (const day of [DAY[45], DAY_60]) {
      await s.drop(day);
      await s.approveAll();
      expect(s.vendorKeeps()).toBe(day === DAY[45] ? 2_000_000 : 2_333_333);
      await s.back();
      expect(s.payout('p-a').adjustmentPaise).toBe(-2_000_000);
      expect(s.vendorKeeps()).toBe(FULL);
    }
  });

  it("C's settled drop stands once D has the seat: only D's own drops are undone by D's return", async () => {
    const s = seat({ rule: 'PRO_RATA', payouts: [pay('a'), cancelled] });
    await s.drop(DAY[45]);
    await s.approveAll();
    await s.db.vendorPayout.create({ data: pay('d') as never });
    // Linked after C's liability was recorded.
    await s.link('c', 'd', new Date('2027-07-01T00:00:00.000Z'));
    expect(s.vendorKeeps()).toBe(FULL);
    await s.drop(DAY[45], 'd');
    await s.approveAll();
    expect(s.vendorKeeps()).toBe(2_250_000);
    await s.back('d');
    expect(s.payout('p-a').adjustmentPaise).toBe(-1_500_000);
    expect(s.vendorKeeps()).toBe(FULL);
    // C back at Joined while D has the seat changes nothing.
    await s.back('c');
    expect(s.vendorKeeps()).toBe(FULL);
    await s.drop(DAY_60, 'd');
    await s.approveAll();
    expect(s.vendorKeeps()).toBe(2_500_000);
  });

  it('dropped, moved to Selected and dropped again on another day: that day decides', async () => {
    const s = seat({ rule: 'PRO_RATA', payouts: [pay('c')], links: [] });
    await round(s, 'PRO_RATA', DAY[45]);
    await s.dropAfterLeaving(DAY_60);
    expect(s.live('PROPOSED')).toMatchObject([{ amountPaise: 1_000_000 }]);
    expect(s.payout('p-c').holdReason).toBe(DROP_HOLD_REASON);
    await s.approveAll();
    expect(s.vendorKeeps()).toBe(2_000_000);
  });

  it('the next drop is after the period: the client owes the fee, so all ₹30,000 stay', async () => {
    const s = seat({
      rule: 'ZERO',
      payouts: [pay('c', paid(FULL))],
      links: [],
    });
    await s.drop(DAY[45]);
    await s.approveAll();
    await s.back();
    s.dropAfterPeriod();
    expect(s.vendorKeeps()).toBe(FULL);
    expect(s.live('APPROVED')).toHaveLength(0);
  });

  it('closes the undone liability with its reason and event, and is a 409 when it changed meanwhile', async () => {
    const s = seat({
      rule: 'PRO_RATA',
      payouts: [pay('c', { approvedAt: BEFORE })],
      links: [],
    });
    await s.drop(DAY[45]);
    await s.approveAll();
    vi.mocked(notifyVendorPayoutChange).mockClear();
    await s.back();
    expect(s.liabilities).toMatchObject([
      {
        status: 'REJECTED',
        decisionNote: DROP_UNDONE_NOTE,
        reducedPaise: null,
        clawbackPaise: null,
        recoveredAt: null,
      },
    ]);
    expect(s.payoutEvents.slice(-2)).toMatchObject([
      { kind: 'LIABILITY_REJECTED', note: DROP_UNDONE_NOTE },
      { kind: 'ADJUSTED', toStatus: 'DUE' },
    ]);
    expect(
      vi.mocked(notifyVendorPayoutChange).mock.calls.map((c) => c[2]),
    ).toMatchObject([
      { kind: 'BACK_AT_JOINED', fromPaise: 1_500_000, toPaise: FULL },
    ]);
    await s.drop(DAY[45]);
    await s.approveAll();
    s.db.vendorPayoutLiability.updateMany = (() =>
      Promise.resolve({ count: 0 })) as never;
    await expect(s.back()).rejects.toThrow(ConflictException);
  });
});

describe('dropped on the joining day, moved back and dropped again without a return (T-2551a)', () => {
  it.each([
    ['PRO_RATA', DAY[45], 1_500_000],
    ['PRO_RATA', DAY[30], 1_000_000],
    ['ZERO', DAY[45], 0],
  ] as const)(
    "%s: the payout the first drop cancelled comes back and the second drop's day decides",
    async (rule, day, paise) => {
      const s = seat({
        rule,
        incentives: [inc('c'), inc('c', { id: 'i-tl', recipientId: 'tl' })],
        payouts: [pay('c')],
        links: [],
      });
      await s.drop(DAY[0]);
      await s.approveAll();
      expect(s.payout('p-c').status).toBe('CANCELLED');
      expect(s.vendorKeeps()).toBe(0);
      await s.dropAfterLeaving(day);
      expect(s.payout('p-c')).toMatchObject({
        status: 'DUE',
        cancelledReason: null,
        holdReason: DROP_HOLD_REASON,
      });
      expect(s.live('PROPOSED')).toMatchObject([{ amountPaise: FULL - paise }]);
      await s.approveAll();
      expect(s.vendorKeeps()).toBe(paise);
      expect(s.earned()).toBe(paise);
      expect(s.earned(true)).toBe(paise);
      expect(s.payouts).toHaveLength(1);
      await s.back();
      expect(s.vendorKeeps()).toBe(FULL);
    },
  );

  it('the seat’s payout on the first candidate, cancelled by the replacement’s first drop: the second one decides too', async () => {
    const s = seat({
      rule: 'PRO_RATA',
      payouts: [
        pay('a'),
        pay('c', {
          status: 'CANCELLED',
          cancelledReason: REPLACEMENT_SEAT_REASON,
        }),
      ],
    });
    await s.drop(DAY[0]);
    await s.approveAll();
    expect(s.vendorKeeps()).toBe(0);
    await s.dropAfterLeaving(DAY[45]);
    await s.approveAll();
    expect(s.vendorKeeps()).toBe(1_500_000);
  });

  it('stays cancelled once somebody else has the seat', async () => {
    const s = seat({
      rule: 'PRO_RATA',
      payouts: [pay('c'), pay('d')],
      links: [],
    });
    await s.drop(DAY[0]);
    await s.approveAll();
    await s.link('c', 'd', new Date('2027-07-01T00:00:00.000Z'));
    await s.dropAfterLeaving(DAY[45]);
    expect(s.payout('p-c').status).toBe('CANCELLED');
    expect(s.vendorKeeps()).toBe(FULL);
  });

  it('an old one stays cancelled when a newer payout took its place: linked behind A since, the seat pays once', async () => {
    const s = seat({ rule: 'ZERO', payouts: [pay('a'), pay('c')], links: [] });
    await s.drop(DAY[45]);
    await s.approveAll();
    expect(s.payout('p-c').status).toBe('CANCELLED');
    await s.back();
    expect(s.payouts).toHaveLength(3);
    // C, back at Joined, is linked behind A, whose payout stands: C's new one is cancelled.
    await s.link('a', 'c');
    expect(s.vendorKeeps()).toBe(FULL);
    await restoreLeftPayout(s.db, 's-c', 'u-1');
    expect(s.payout('p-c').status).toBe('CANCELLED');
    expect(s.vendorKeeps()).toBe(FULL);
  });

  it('the newest one stays cancelled too while an earlier payout pays the seat in full: the return raised none', async () => {
    const s = seat({
      rule: 'ZERO',
      payouts: [
        pay('a'),
        pay('c', {
          status: 'CANCELLED',
          adjustmentPaise: -FULL,
          cancelledReason: HELD_BACK_WHOLE_REASON,
        }),
      ],
    });
    await s.db.vendorPayoutLiability.create({
      data: {
        id: 'l-c',
        payoutId: 'p-c',
        status: 'APPROVED',
        note: DROP_RULE_NOTE,
        amountPaise: FULL,
        reducedPaise: FULL,
        clawbackPaise: 0,
        offsets: [],
        createdAt: AFTER,
      } as never,
    });
    await restoreLeftPayout(s.db, 's-c', 'u-1');
    expect(s.payout('p-c').status).toBe('CANCELLED');
    expect(s.vendorKeeps()).toBe(FULL);
  });

  it('one a person cancelled by hand after the cut stays cancelled', async () => {
    const s = seat({ rule: 'PRO_RATA', payouts: [pay('c')], links: [] });
    await s.drop(DAY[45]);
    await s.approveAll();
    Object.assign(s.payout('p-c'), {
      status: 'CANCELLED',
      cancelledReason: 'By hand.',
    });
    await s.dropAfterLeaving(DAY_60);
    expect(s.payout('p-c').status).toBe('CANCELLED');
    expect(s.vendorKeeps()).toBe(0);
  });

  it('one a person cancelled with a liability by hand stays cancelled', async () => {
    const s = seat({ rule: 'PRO_RATA', payouts: [pay('c')], links: [] });
    await s.byHand('p-c', FULL);
    await s.approveAll();
    expect(s.payout('p-c').status).toBe('CANCELLED');
    await s.dropAfterLeaving(DAY[45]);
    expect(s.payout('p-c').status).toBe('CANCELLED');
    expect(s.live('PROPOSED')).toHaveLength(0);
  });
});
