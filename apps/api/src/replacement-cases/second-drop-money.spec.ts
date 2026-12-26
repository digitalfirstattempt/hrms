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
  restoreLeftIncentives,
  SEAT_DROP_RULE_LAPSE_NOTE,
} from '../incentives/incentive-sync.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { DROP_RULE_KEPT_WHOLE_NOTE } from '../vendor-payouts/commission-engine.js';
import { PayoutLiabilityService } from '../vendor-payouts/payout-liability.service.js';
import {
  DROP_HOLD_REASON,
  releaseDropHold,
  restoreLeftPayout,
  SEAT_DROP_RULE_NOTE,
  SEAT_SHARE_REASON,
  syncVendorPayout,
} from '../vendor-payouts/payout-sync.js';
import { notifyVendorPayoutChange } from '../vendor-payouts/vendor-joined-notices.js';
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
    if ('in' in test) return (test.in as unknown[]).includes(has);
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
  type Args = { where: Row; data: Row; select?: Row; _sum?: Row; _max?: Row };
  return {
    findMany: ({ where, select }: Args) =>
      Promise.resolve(find(where).map((r) => copy(r, select))),
    findFirst: ({ where, select }: Args) =>
      Promise.resolve(find(where).map((r) => copy(r, select))[0] ?? null),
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
}) {
  const incentiveEvents: Row[] = [];
  const payoutEvents: Row[] = [];
  const adjustments: Row[] = [];
  const liabilities: Row[] = [];
  const incentives: Row[] = [];
  const payouts: Row[] = [];
  const cases: Row[] = (opts.links ?? [['a', 'c', LINKED]]).map(
    ([from, to, closedAt]) => ({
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
      }),
    });
    return row;
  };
  const addLiability = (data: Row): Row => {
    const row: Row = { status: 'PROPOSED', adjustmentId: null, ...data };
    Object.defineProperty(row, 'payout', {
      enumerable: true,
      get: () => payouts.find((p) => p.id === row.payoutId),
    });
    return row;
  };
  for (const row of opts.incentives ?? []) incentives.push(addIncentive(row));
  for (const row of opts.payouts ?? []) payouts.push(addPayout(row));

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
  const joining = (id: string) => ({
    id,
    submissionId: `s-${id}`,
    joiningDate: new Date(`${DAY[0]}T00:00:00.000Z`),
    annualCtcPaise: null,
    invoiceLines: [],
    replacementFor: null,
    submission: {
      invoiceLines: [],
      requirementId: 'job',
      candidateId: `cand-${id}`,
      requirement: {
        id: 'job',
        clientId: 'cl',
        replacementDays: 90,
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
          ? [{ stage: opts.stageAtLink ?? 'JOINED' }]
          : sql.join('').includes('"vendor_payouts"') && !Array.isArray(value)
            ? payouts.filter((p) => p.id === value).map((p) => ({ ...p }))
            : [],
      ),
    joining: {
      findFirst: readJoining,
      findUnique: readJoining,
      findUniqueOrThrow: readJoining,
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
    requirementPayoutTerm: { findUnique: () => Promise.resolve(null) },
    invoiceLine: {
      findFirst: () => Promise.resolve(null),
      findMany: () => Promise.resolve([]),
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
    drop: (day: string, who = 'c') =>
      applyDropPayoutRule(db, placement(day, who), 'u-1', { hold: true }),
    correct: (day: string, who = 'c') =>
      reapplyDropPayoutRule(db, placement(day, who), 'u-1'),
    outside: async (who = 'c') => {
      const opts = { note: DROP_DAY_OUTSIDE_NOTE };
      await releaseDropHold(db, { joiningId: who }, 'u-1', opts);
      await releaseIncentiveHold(db, { joiningId: who }, 'u-1', opts.note);
    },
    /** The money side of a move to Joined, from Dropped itself or, step by step, from Selected (T-2547). */
    back: async (who = 'c', from: Stage = 'DROPPED') => {
      const move = { submissionId: `s-${who}`, userId: 'u-1', from };
      await syncVendorPayout(db, { ...move, to: 'JOINED' });
      await lapseIncentives(db, { ...move, to: 'JOINED' });
    },
    /** The money side of a move from Joined back to Selected (T-2549). */
    leave: async (who = 'c') => {
      const move = { submissionId: `s-${who}`, userId: 'u-1' };
      await syncVendorPayout(db, { ...move, from: 'JOINED', to: 'SELECTED' });
      await lapseIncentives(db, { ...move, from: 'JOINED', to: 'SELECTED' });
    },
    /** The money side of the drop of someone moved back first, in the order `changeStage` runs it (T-2549). */
    dropAfterLeaving: async (day: string, who = 'c') => {
      await restoreLeftPayout(db, `s-${who}`, 'u-1');
      await restoreLeftIncentives(db, `s-${who}`, 'u-1');
      await applyDropPayoutRule(db, placement(day, who), 'u-1', { hold: true });
    },
    approveAll: async () => {
      for (const l of liabilities.filter((x) => x.status === 'PROPOSED')) {
        const service = new PayoutLiabilityService(
          prisma as unknown as PrismaService,
        );
        Object.defineProperty(service, 'find', {
          value: () => Promise.resolve({ payoutId: l.payoutId }),
        });
        Object.defineProperty(service, 'read', {
          value: () => Promise.resolve({}),
        });
        await service.approve(
          { id: 'boss', role: 'BOSS', agencyId: 'ag' },
          l.id as string,
          {},
        );
      }
    },
    link: async (from: string, to: string, at = LINKED) => {
      cases.push({
        id: `case-${from}`,
        status: 'OPEN',
        originalJoiningId: from,
        replacementJoiningId: null,
      });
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

  it("A's liability approved: C's payout goes from ₹10,000 to ₹20,000 and is due again, so the seat is ₹30,000", async () => {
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
      status: 'DUE',
      paidPaise: 1_000_000,
      adjustmentPaise: -1_000_000,
      paidOn: null,
      approvedAt: null,
    });
    expect(s.vendorKeeps()).toBe(FULL);
    expect(
      vi.mocked(notifyVendorPayoutChange).mock.lastCall?.slice(1),
    ).toMatchObject([
      'p-c',
      { kind: 'SEAT_REST', fromPaise: 1_000_000, toPaise: 2_000_000 },
    ]);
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
    await own.back('a');
    expect(own.vendorKeeps()).toBe(1_500_000);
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
