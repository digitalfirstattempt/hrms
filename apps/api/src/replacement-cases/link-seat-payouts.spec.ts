import { describe, expect, it, vi } from 'vitest';
import type { PrismaService } from '../prisma/prisma.service.js';
import {
  DROP_HOLD_REASON,
  priceRevenuePayouts,
  REPLACEMENT_SEAT_REASON,
  SEAT_PAID_OUT_REASON,
  SEAT_PAID_REASON,
  SEAT_SHARE_REASON,
} from '../vendor-payouts/payout-sync.js';
import {
  notifyVendorJoined,
  notifyVendorPayoutChange,
} from '../vendor-payouts/vendor-joined-notices.js';
import type { Prisma } from '../generated/prisma/client.js';
import { ReplacementCasesService } from './replacement-cases.service.js';

// T-2545 (D-22545): what a whole seat pays once a replacement is linked, over the real payout writers and a small
// in-memory store, so the sums are of real rows.
vi.mock('../vendor-payouts/vendor-joined-notices.js', () => ({
  notifyVendorJoined: vi.fn(),
  notifyVendorPayoutChange: vi.fn(),
}));
vi.mock('../incentives/incentive-sync.js', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  releaseIncentiveHold: vi.fn(),
  lapseReplacementIncentives: vi.fn(),
}));

const FULL = 3_000_000;
type Row = Record<string, unknown>;

/** Whether a row matches the part of Prisma's `where` the payout writers use. */
function matches(row: Row, where: Row = {}): boolean {
  return Object.entries(where).every(([key, want]) => {
    const has = row[key];
    if (key === 'OR') return (want as Row[]).some((w) => matches(row, w));
    if (want === null || typeof want !== 'object')
      return (has ?? null) === (want ?? null);
    const test = want as Row;
    if ('in' in test) return (test.in as unknown[]).includes(has);
    if ('not' in test) return (has ?? null) !== test.not;
    if ('isNot' in test) return (has ?? null) !== test.isNot;
    if ('gt' in test) return (has as number) > (test.gt as number);
    if ('some' in test)
      return (has as Row[]).some((r) => matches(r, test.some as Row));
    if ('none' in test)
      return !(has as Row[]).some((r) => matches(r, test.none as Row));
    return matches(has as Row, test);
  });
}

type Payout = {
  id: string;
  joiningId: string;
  status: string;
  amountPaise: number;
  adjustmentPaise: number;
  paidPaise: number;
  [key: string]: unknown;
};

const payout = (at: string, over: Row = {}): Payout => ({
  id: `p-${at}`,
  code: at.charCodeAt(0) - 96,
  joiningId: `j-${at}`,
  joining: { id: `j-${at}` },
  status: 'DUE',
  amountPaise: FULL,
  adjustmentPaise: 0,
  paidPaise: 0,
  approvedAt: null,
  heldAt: null,
  holdReason: null,
  jdTermKind: null,
  liabilities: [],
  adjustments: [],
  ...over,
});
const held = { heldAt: new Date(), holdReason: DROP_HOLD_REASON };
const paid = (paise = FULL) => ({
  paidPaise: paise,
  status: paise === FULL ? 'PAID' : 'DUE',
});
/** An approved liability that took `taken` back before anything was paid. */
const cut = (taken: number) => ({
  adjustmentPaise: -taken,
  liabilities: [{ status: 'APPROVED', amountPaise: taken }],
  adjustments: [{ amountPaise: -taken, liability: {}, reason: 'Held back.' }],
});
/** An approved liability on a payout already paid: the money is a claw-back. */
const clawed = (taken: number) => ({
  ...paid(),
  liabilities: [{ status: 'APPROVED', amountPaise: taken }],
});
const line = (id: string, feePaise: number, over: Row = {}) => ({
  id,
  feePaise,
  invoice: { totalPaise: 100, offsetPaise: 0, ...over },
});

/**
 * One seat: `earlier` are the payouts of those before, `seat` who replaced whom already. The case links `j-c` to `j-a`
 * unless `original` says otherwise.
 */
function setUp(opts: {
  payouts: Payout[];
  seat?: { originalJoiningId: string; replacementJoiningId: string }[];
  original?: string;
  replacement?: string;
  /** The replacement's vendor has a 10% of revenue job term. */
  percent?: boolean;
  /** The client line of the first joining. */
  firstLine?: ReturnType<typeof line> | null;
  creditedLines?: object[];
}) {
  const { payouts } = opts;
  const original = opts.original ?? 'j-a';
  const replacement = opts.replacement ?? 'j-c';
  const cases = (opts.seat ?? []).map((c) => ({ ...c, status: 'FULFILLED' }));
  const events: Row[] = [];
  const locks: string[] = [];
  const invoiced: { line: { feePaise: number } | null } = { line: null };
  const placed = {
    id: replacement,
    submissionId: 's-c',
    joiningDate: new Date('2026-11-03T00:00:00.000Z'),
    annualCtcPaise: null,
    submission: {
      requirementId: 'r-1',
      candidateId: 'c-2',
      requirement: {
        id: 'r-1',
        clientId: 'cl',
        replacementDays: null,
        client: { replacementDeadlineDays: null },
      },
      candidate: {
        name: 'Deepa',
        vendorId: 'v-1',
        vendor: { id: 'v-1', name: 'Deepa Staffing', payoutKind: null },
      },
    },
  };
  const find = (where: Row) => payouts.filter((p) => matches(p, where));
  const tx = {
    $queryRaw: vi.fn(
      (sql: TemplateStringsArray, first: string | string[]): Promise<Row[]> => {
        const text = sql.join('?');
        locks.push(text);
        if (text.includes('"submissions"'))
          return Promise.resolve([{ stage: 'JOINED' }]);
        if (text.includes('"vendors"')) return Promise.resolve([]);
        return Promise.resolve(
          Array.isArray(first)
            ? payouts.filter((p) => first.includes(p.joiningId))
            : payouts.filter((p) => p.id === first).map((p) => ({ ...p })),
        );
      },
    ),
    replacementCase: {
      updateMany: vi.fn(() => {
        cases.push({
          originalJoiningId: original,
          replacementJoiningId: replacement,
          status: 'FULFILLED',
        });
        return Promise.resolve({ count: 1 });
      }),
      findFirst: vi.fn(({ where }: { where: Row }) =>
        Promise.resolve(cases.find((c) => matches(c, where)) ?? null),
      ),
      // Nobody on the new invoice was replaced, unless a test says so.
      findMany: vi.fn().mockResolvedValue([]),
    },
    incentive: { count: vi.fn().mockResolvedValue(0) },
    joining: {
      findFirst: vi.fn().mockResolvedValue(placed),
      findUnique: vi.fn().mockResolvedValue({
        invoiceLines: [],
        submission: { invoiceLines: [], candidate: { vendorId: 'v-1' } },
        replacementFor: {
          originalJoining: {
            invoiceLines: opts.firstLine ? [opts.firstLine] : [],
            submission: { invoiceLines: [] },
          },
        },
      }),
    },
    invoiceLine: {
      findFirst: vi.fn(() => Promise.resolve(invoiced.line)),
      findMany: vi.fn().mockResolvedValue(opts.creditedLines ?? []),
    },
    vendorCommercialAgreement: { findMany: vi.fn().mockResolvedValue([]) },
    requirementPayoutTerm: {
      findUnique: vi.fn().mockResolvedValue(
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
    vendorPayout: {
      findMany: vi.fn(({ where }: { where: Row }) =>
        Promise.resolve(find(where)),
      ),
      findFirst: vi.fn(({ where }: { where: Row }) =>
        Promise.resolve(find(where)[0] ?? null),
      ),
      count: vi.fn(({ where }: { where: Row }) =>
        Promise.resolve(find(where).length),
      ),
      create: vi.fn(({ data }: { data: Row }) => {
        const { events: created, ...row } = data;
        expect(created).toBeDefined();
        payouts.push(payout('c', row));
        return Promise.resolve({ id: 'p-c' });
      }),
      update: vi.fn(({ where, data }: { where: Row; data: Row }) => {
        for (const p of find(where)) Object.assign(p, data);
        return Promise.resolve({});
      }),
      updateMany: vi.fn(({ where, data }: { where: Row; data: Row }) => {
        const rows = find(where);
        for (const p of rows) Object.assign(p, data);
        return Promise.resolve({ count: rows.length });
      }),
    },
    vendorPayoutAdjustment: {
      aggregate: vi.fn(({ where }: { where: { payoutId: string } & Row }) => {
        const { payoutId, ...rest } = where;
        const rows = payouts
          .filter((p) => p.id === payoutId)
          .flatMap((p) => p.adjustments as Row[])
          .filter((a) => matches(a, rest));
        return Promise.resolve({
          _sum: {
            amountPaise: rows.reduce(
              (s, a) => s + (a.amountPaise as number),
              0,
            ),
          },
        });
      }),
      create: vi.fn(({ data }: { data: Row }) => {
        for (const p of find({ id: data.payoutId }))
          (p.adjustments as Row[]).push(data);
        return Promise.resolve({ id: 'x' });
      }),
    },
    vendorPayoutLiability: {
      findMany: vi.fn().mockResolvedValue([]),
      findFirst: vi.fn().mockResolvedValue(null),
    },
    vendorPayoutPayment: {
      findFirst: vi.fn().mockResolvedValue({ method: 'UPI' }),
      aggregate: vi.fn().mockResolvedValue({ _sum: { tdsPaise: 0 } }),
    },
    vendorPayoutEvent: {
      create: vi.fn(({ data }: { data: Row }) => {
        events.push(data);
        return Promise.resolve({ id: `e-${events.length}` });
      }),
    },
  };
  const service = new ReplacementCasesService({
    replacementCase: {
      findFirst: vi.fn().mockResolvedValue({
        status: 'OPEN',
        originalJoiningId: original,
        originalJoining: {
          submission: { candidateId: 'c-1', requirement: { clientId: 'cl' } },
        },
      }),
    },
    joining: { findFirst: vi.fn().mockResolvedValue(placed) },
    $transaction: (fn: (t: typeof tx) => Promise<unknown>) => fn(tx),
  } as unknown as PrismaService);
  // What the case reads as afterwards is not asked here.
  Object.defineProperty(service, 'read', { value: () => Promise.resolve({}) });
  vi.mocked(notifyVendorJoined).mockClear();
  vi.mocked(notifyVendorPayoutChange).mockClear();
  const owed = (id: string) => {
    const live = payouts.filter((p) => p.id === id && p.status !== 'CANCELLED');
    return live.reduce((s, p) => s + p.amountPaise + p.adjustmentPaise, 0);
  };
  return {
    tx,
    events,
    locks,
    invoiced,
    owed,
    row: (id: string) => payouts.find((p) => p.id === id),
    link: () =>
      service.link(
        {
          id: 'u-1',
          role: 'BOSS',
          reportsToId: null,
          agencyId: 'ag',
          recordScope: null,
          branch: null,
        } as unknown as Parameters<ReplacementCasesService['link']>[0],
        'case-1',
        replacement,
      ),
  };
}

describe('a replacement on a percent-of-revenue term with no client line of its own (T-2545)', () => {
  const firstLine = line('l-a', 30_000_000);

  it('Pro rata: priced when linked on the line the seat is billed on, less the ₹10,000 kept: ₹30,000 in total', async () => {
    const seat = setUp({
      payouts: [payout('a', clawed(2_000_000))],
      percent: true,
      firstLine,
    });
    await seat.link();
    expect(seat.row('p-c')).toMatchObject({
      status: 'DUE',
      amountPaise: FULL,
      jdTermKind: 'PERCENT_OF_REVENUE',
    });
    expect(seat.owed('p-c')).toBe(2_000_000);
    // The joined notice was sent at Joined with no amount, so this is the priced one.
    expect(notifyVendorJoined).toHaveBeenCalledTimes(1);
    expect(vi.mocked(notifyVendorJoined).mock.calls[0][1]).toMatchObject({
      priced: true,
      payout: { amountPaise: 2_000_000, waitsForClient: true },
    });
  });

  it('Zero: the first keeps nothing, so the replacement gets the full ₹30,000', async () => {
    const seat = setUp({
      payouts: [payout('a', clawed(FULL))],
      percent: true,
      firstLine,
    });
    await seat.link();
    expect(seat.owed('p-c')).toBe(FULL);
  });

  it('invoiced later: the same payout is priced on its own line, never a second one', async () => {
    const seat = setUp({
      payouts: [payout('a', clawed(2_000_000))],
      percent: true,
      firstLine,
    });
    await seat.link();
    seat.tx.invoiceLine.findMany.mockResolvedValue([
      { joiningId: 'j-c', submissionId: null, feePaise: 36_000_000 },
    ]);
    await priceRevenuePayouts(
      seat.tx as unknown as Prisma.TransactionClient,
      'inv-2',
      'u-1',
    );
    expect(seat.tx.vendorPayout.create).toHaveBeenCalledTimes(1);
    // 10% of ₹3,60,000 less the ₹10,000 the first keeps.
    expect(seat.owed('p-c')).toBe(2_600_000);
  });

  it.each([
    ['no line of the seat is owed: never billed', null, []],
    [
      'the first line is credited in full',
      line('l-a', 30_000_000, { offsetPaise: 100 }),
      [],
    ],
    [
      'a replacement credit note gave the paid fee back',
      firstLine,
      [
        {
          id: 'l-a',
          feePaise: 30_000_000,
          invoice: {
            creditDebitNotes: [
              {
                reason: 'REPLACEMENT',
                invoiceLineId: 'l-a',
                subtotalPaise: 30_000_000,
              },
            ],
            lines: [{ id: 'l-a', feePaise: 30_000_000 }],
          },
        },
      ],
    ],
  ])(
    'waits for its own invoice when %s, and tells nothing twice',
    async (_label, first, creditedLines) => {
      const seat = setUp({
        payouts: [payout('a', clawed(FULL))],
        percent: true,
        firstLine: first,
        creditedLines,
      });
      await seat.link();
      expect(seat.row('p-c')).toBeUndefined();
      expect(notifyVendorJoined).not.toHaveBeenCalled();
    },
  );

  it('raises nothing for a vendor with no percent term, nor when the first payout stands', async () => {
    const other = setUp({ payouts: [payout('a', clawed(FULL))], firstLine });
    await other.link();
    expect(other.row('p-c')).toBeUndefined();
    const stands = setUp({
      payouts: [payout('a', held)],
      percent: true,
      firstLine,
    });
    await stands.link();
    expect(stands.row('p-c')).toBeUndefined();
    expect(stands.owed('p-a')).toBe(FULL);
  });

  it('raises nothing on a line of its own: that invoice priced it, or it was cancelled by hand', async () => {
    const seat = setUp({
      payouts: [
        payout('a', clawed(FULL)),
        payout('c', { status: 'CANCELLED' }),
      ],
      percent: true,
      firstLine,
    });
    seat.invoiced.line = { feePaise: 30_000_000 };
    await seat.link();
    expect(seat.tx.vendorPayout.create).not.toHaveBeenCalled();
  });
});

describe('a replacement paid before it was linked (T-2545): the seat never pays more than one full amount', () => {
  it('paid in full: the held first payout is cancelled, with an event and the vendor notice', async () => {
    const seat = setUp({ payouts: [payout('a', held), payout('c', paid())] });
    await seat.link();
    expect(seat.row('p-a')).toMatchObject({
      status: 'CANCELLED',
      cancelledReason: SEAT_PAID_OUT_REASON,
    });
    expect(seat.owed('p-a') + seat.owed('p-c')).toBe(FULL);
    expect(seat.row('p-c')).toMatchObject(paid());
    expect(seat.events.at(-1)).toMatchObject({
      payoutId: 'p-a',
      kind: 'CANCELLED',
      note: SEAT_PAID_OUT_REASON,
    });
    expect(
      vi.mocked(notifyVendorPayoutChange).mock.lastCall?.slice(1),
    ).toMatchObject(['p-a', { kind: 'CANCELLED_SEAT_PAID' }]);
  });

  it('paid in part: ₹10,000 stays with the replacement, whose rest is taken off, and the first is restored to ₹20,000', async () => {
    const seat = setUp({
      payouts: [payout('a', held), payout('c', paid(1_000_000))],
    });
    await seat.link();
    expect(seat.row('p-c')).toMatchObject({
      status: 'PAID',
      paidPaise: 1_000_000,
      adjustmentPaise: -2_000_000,
      adjustments: [{ reason: SEAT_SHARE_REASON }],
    });
    expect(seat.row('p-a')).toMatchObject({
      status: 'DUE',
      heldAt: null,
      adjustmentPaise: -1_000_000,
      adjustments: [{ reason: SEAT_PAID_REASON }],
    });
    expect(seat.owed('p-a') + seat.owed('p-c')).toBe(FULL);
    expect(
      vi.mocked(notifyVendorPayoutChange).mock.lastCall?.slice(1),
    ).toMatchObject([
      'p-a',
      { kind: 'SEAT_PAID', fromPaise: FULL, toPaise: 2_000_000 },
    ]);
  });

  it('a Pro rata cut payout still unpaid keeps nothing beside the full amount paid', async () => {
    const seat = setUp({
      payouts: [payout('a', cut(2_000_000)), payout('c', paid())],
    });
    await seat.link();
    expect(seat.row('p-a')?.status).toBe('CANCELLED');
    expect(seat.owed('p-c')).toBe(FULL);
  });

  it('a cut payout keeps what the replacement leaves: ₹25,000 paid there, ₹5,000 here', async () => {
    const seat = setUp({
      payouts: [payout('a', cut(2_000_000)), payout('c', paid(2_500_000))],
    });
    await seat.link();
    expect(seat.owed('p-c')).toBe(2_500_000);
    expect(seat.owed('p-a')).toBe(500_000);
  });

  it('a cut payout is left alone while the replacement can still be reduced', async () => {
    const seat = setUp({
      payouts: [payout('a', cut(2_000_000)), payout('c', paid(1_000_000))],
    });
    await seat.link();
    expect(seat.owed('p-c')).toBe(2_000_000);
    expect(seat.owed('p-a')).toBe(1_000_000);
  });

  it('both paid already: what was paid stays paid, and the event says so', async () => {
    const seat = setUp({ payouts: [payout('a', paid()), payout('c', paid())] });
    await seat.link();
    expect(seat.owed('p-a')).toBe(FULL);
    expect(seat.owed('p-c')).toBe(FULL);
    expect(seat.events).toHaveLength(1);
    expect(seat.events[0]).toMatchObject({ payoutId: 'p-a', kind: 'ADJUSTED' });
    expect(seat.events[0].note).toContain(
      '₹30,000 could not be taken off, because it is already paid.',
    );
    expect(notifyVendorPayoutChange).not.toHaveBeenCalled();
  });

  it('the first part paid before the drop: it goes down to what is paid', async () => {
    const seat = setUp({
      payouts: [payout('a', paid(1_000_000)), payout('c', paid())],
    });
    await seat.link();
    expect(seat.row('p-a')).toMatchObject({
      status: 'PAID',
      adjustmentPaise: -2_000_000,
    });
  });

  it('nothing paid on the replacement: the first is restored in full and the replacement cancelled, as before', async () => {
    const seat = setUp({ payouts: [payout('a', held), payout('c')] });
    await seat.link();
    expect(seat.row('p-a')).toMatchObject({ status: 'DUE', heldAt: null });
    expect(seat.owed('p-a')).toBe(FULL);
    expect(seat.row('p-c')?.cancelledReason).toBe(REPLACEMENT_SEAT_REASON);
  });

  it('counts the whole chain: A keeps ₹10,000, C holds the other ₹20,000, and D was paid ₹30,000', async () => {
    const payouts = [
      payout('a', cut(2_000_000)),
      payout('c', {
        ...held,
        adjustmentPaise: -1_000_000,
        adjustments: [{ amountPaise: -1_000_000, reason: SEAT_SHARE_REASON }],
      }),
      payout('d', paid()),
    ];
    const seat = setUp({
      payouts,
      seat: [{ originalJoiningId: 'j-a', replacementJoiningId: 'j-c' }],
      original: 'j-c',
      replacement: 'j-d',
    });
    await seat.link();
    expect(seat.owed('p-a') + seat.owed('p-c') + seat.owed('p-d')).toBe(FULL);
  });

  it('caps again over an earlier cap: C paid ₹10,000, D paid ₹5,000, so A is left ₹15,000', async () => {
    const payouts = [
      payout('a', {
        adjustmentPaise: -1_000_000,
        adjustments: [{ amountPaise: -1_000_000, reason: SEAT_PAID_REASON }],
      }),
      payout('c', {
        status: 'PAID',
        paidPaise: 1_000_000,
        adjustmentPaise: -2_000_000,
        adjustments: [{ amountPaise: -2_000_000, reason: SEAT_SHARE_REASON }],
      }),
      payout('d', paid(500_000)),
    ];
    const seat = setUp({
      payouts,
      seat: [{ originalJoiningId: 'j-a', replacementJoiningId: 'j-c' }],
      original: 'j-c',
      replacement: 'j-d',
    });
    await seat.link();
    expect(seat.owed('p-a')).toBe(1_500_000);
    expect(seat.owed('p-c')).toBe(1_000_000);
    expect(seat.owed('p-d')).toBe(500_000);
  });
});

describe('the locks of a link', () => {
  it('takes the vendor row before any payout, in a mode a notice insert of a running payment does not wait for', async () => {
    const seat = setUp({ payouts: [payout('a', held), payout('c', paid())] });
    await seat.link();
    // The replacement's submission first, as a stage move takes it (T-2546).
    expect(seat.locks[0]).toContain('FROM "submissions"');
    expect(seat.locks[1]).toContain('FROM "vendors"');
    expect(seat.locks[1]).toContain('FOR NO KEY UPDATE');
    expect(seat.tx.$queryRaw.mock.invocationCallOrder[1]).toBeLessThan(
      seat.tx.vendorPayout.updateMany.mock.invocationCallOrder[0],
    );
  });
});
