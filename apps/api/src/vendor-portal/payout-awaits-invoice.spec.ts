import type { VendorSession } from '../auth/vendor-session.js';
import {
  awaitsInvoiceWhere,
  joiningsAwaitingInvoice,
} from './payout-awaits-invoice.js';

const vendor = {
  id: 'vendor-1',
  userId: 'login-1',
  isMain: true,
} as VendorSession;
const seat = { ...vendor, userId: 'seat-1', isMain: false };

type Row = Record<string, unknown>;

/** Runs a Prisma `where` over a plain row: what this filter uses and nothing more; anything else throws. */
function holds(where: object, row: Row): boolean {
  return Object.entries(where).every(([key, rule]: [string, unknown]) => {
    if (key === 'AND') return (rule as object[]).every((w) => holds(w, row));
    if (key === 'OR') return (rule as object[]).some((w) => holds(w, row));
    if (key === 'NOT') return !holds(rule as object, row);
    if (!(key in row)) throw new Error(`The row has no ${key}.`);
    const value = row[key];
    if (rule === null || typeof rule !== 'object') return value === rule;
    return Object.entries(rule).every(([op, arg]: [string, unknown]) => {
      switch (op) {
        case 'in':
          return (arg as unknown[]).includes(value);
        case 'not':
          return value !== arg;
        case 'gt':
          return typeof value === 'number' && value > (arg as number);
        case 'some':
          return (value as Row[]).some((r) => holds(arg as object, r));
        case 'none':
          return !(value as Row[]).some((r) => holds(arg as object, r));
        case 'every':
          return (value as Row[]).every((r) => holds(arg as object, r));
        default:
          return value !== null && holds({ [op]: arg }, value as Row);
      }
    });
  });
}

const PERCENT = {
  vendorId: 'vendor-1',
  kind: 'PERCENT_OF_REVENUE',
  basisPoints: 850,
};
const line = (status: string, archivedAt: Date | null = null) => ({
  archivedAt,
  invoice: { status },
});

/** A candidate of this vendor at Joined under a percent term, not invoiced, with no payout. */
function joined({
  submission = {},
  terms = [PERCENT],
  dropPayoutRule = 'ZERO',
  ...over
}: Row & { submission?: Row; terms?: Row[]; dropPayoutRule?: string } = {}) {
  return {
    id: 'join-1',
    droppedOn: null,
    replacementCases: [],
    vendorPayouts: [],
    invoiceLines: [],
    submission: {
      archivedAt: null,
      stage: 'JOINED',
      stageChanges: [{ toStage: 'JOINED' }],
      invoiceLines: [],
      joining: { invoiceLines: [] },
      candidate: {
        archivedAt: null,
        vendorId: 'vendor-1',
        submittedByVendorUserId: 'login-1',
      },
      requirement: {
        archivedAt: null,
        payoutTerms: terms,
        client: { archivedAt: null, dropPayoutRule },
      },
      ...submission,
    },
    ...over,
  };
}

const waits = (row: Row, who: VendorSession = vendor) =>
  holds(awaitsInvoiceWhere(who, ['join-1']), row);

const dropped = {
  droppedOn: new Date('2026-12-10T00:00:00Z'),
  submission: { stage: 'DROPPED' },
};

describe('awaitsInvoiceWhere (T-2561, D-22561)', () => {
  it('is a joined candidate on a percent-of-fee term with no invoice and no payout', () => {
    expect(waits(joined())).toBe(true);
    expect(waits(joined({ id: 'join-other' }))).toBe(false);
  });

  it.each([
    ['no term', []],
    ['a flat term', [{ ...PERCENT, kind: 'FLAT_PER_JOINING' }]],
    ['a closure slab', [{ ...PERCENT, kind: 'CLOSURE_SLAB' }]],
    ['a term of 0%', [{ ...PERCENT, basisPoints: 0 }]],
    ['another vendor’s percent term', [{ ...PERCENT, vendorId: 'vendor-2' }]],
  ])('is not one with %s', (_name, terms) => {
    expect(waits(joined({ terms }))).toBe(false);
  });

  it('is not another vendor’s candidate', () => {
    const candidate = {
      archivedAt: null,
      vendorId: 'vendor-2',
      submittedByVendorUserId: null,
    };
    expect(waits(joined({ submission: { candidate } }))).toBe(false);
  });

  it.each(['DUE', 'PAID', 'CANCELLED'])(
    'is not one with a %s payout',
    (status) => {
      expect(waits(joined({ vendorPayouts: [{ status }] }))).toBe(false);
    },
  );

  it('is not one already invoiced, on the joining or on the selection', () => {
    expect(waits(joined({ invoiceLines: [line('ISSUED')] }))).toBe(false);
    expect(
      waits(joined({ submission: { invoiceLines: [line('ISSUED')] } })),
    ).toBe(false);
  });

  it('waits again once its invoice was voided or its line archived', () => {
    expect(
      waits(
        joined({ invoiceLines: [line('VOID'), line('ISSUED', new Date())] }),
      ),
    ).toBe(true);
  });

  it('is not one before Joined, or whose job was archived', () => {
    expect(waits(joined({ submission: { stage: 'SELECTED' } }))).toBe(false);
    expect(waits(joined({ submission: { archivedAt: new Date() } }))).toBe(
      false,
    );
  });

  it('is not a drop with nothing owed: inside the replacement period, or before joining', () => {
    const open = [{ status: 'OPEN', note: null }];
    expect(waits(joined({ ...dropped, replacementCases: open }))).toBe(false);
    expect(
      waits(
        joined({
          ...dropped,
          submission: { stage: 'DROPPED', stageChanges: [] },
        }),
      ),
    ).toBe(false);
  });

  it('is a drop the client still pays for: outside the period, or under a Full drop rule', () => {
    expect(waits(joined(dropped))).toBe(true);
    const open = [{ status: 'OPEN', note: null }];
    expect(
      waits(
        joined({ ...dropped, replacementCases: open, dropPayoutRule: 'FULL' }),
      ),
    ).toBe(true);
  });
});

describe('joiningsAwaitingInvoice (T-2561)', () => {
  const findMany = vi.fn();
  const db = { joining: { findMany } } as never;
  beforeEach(() => findMany.mockReset());

  it('returns the ids alone, one bounded read plus the seat check', async () => {
    findMany
      .mockResolvedValueOnce([{ id: 'join-1' }, { id: 'join-2' }])
      .mockResolvedValueOnce([{ id: 'join-2' }]);
    const ids = await joiningsAwaitingInvoice(db, vendor, [
      'join-1',
      'join-2',
      'join-3',
    ]);
    // join-2 replaced a candidate whose payout stands: the seat is paid once.
    expect([...ids]).toEqual(['join-1']);
    expect(findMany.mock.calls[0][0]).toEqual({
      where: awaitsInvoiceWhere(vendor, ['join-1', 'join-2', 'join-3']),
      select: { id: true },
      take: 3,
    });
    expect(findMany.mock.calls[1][0]).toMatchObject({
      where: { AND: [{ id: { in: ['join-1', 'join-2'] } }, {}] },
      select: { id: true },
      take: 2,
    });
  });

  it('asks the whole seat, before and after, for a payout not cancelled', async () => {
    findMany.mockResolvedValue([{ id: 'join-1' }]);
    await joiningsAwaitingInvoice(db, vendor, ['join-1']);
    const where = findMany.mock.calls[1][0].where;
    const paid = { vendorPayouts: [{ status: 'DUE' }] };
    const cancelled = { vendorPayouts: [{ status: 'CANCELLED' }] };
    const row = (before: Row | null, after: Row | null): Row => ({
      id: 'join-1',
      vendorPayouts: [],
      replacementFor: before && {
        originalJoining: {
          replacementFor: null,
          replacementCases: [],
          ...before,
        },
      },
      replacementCases: after
        ? [
            {
              status: 'FULFILLED',
              replacementJoining: { replacementCases: [], ...after },
            },
          ]
        : [],
    });
    expect(holds(where, row(null, null))).toBe(false);
    expect(holds(where, row(paid, null))).toBe(true);
    expect(holds(where, row(null, paid))).toBe(true);
    expect(holds(where, row(cancelled, cancelled))).toBe(false);
  });

  it('reads no seat when nothing waits, and nothing for a seat login or no joining', async () => {
    findMany.mockResolvedValueOnce([]);
    expect(await joiningsAwaitingInvoice(db, vendor, ['join-1'])).toEqual(
      new Set(),
    );
    expect(findMany).toHaveBeenCalledTimes(1);
    findMany.mockClear();
    expect(await joiningsAwaitingInvoice(db, seat, ['join-1'])).toEqual(
      new Set(),
    );
    expect(await joiningsAwaitingInvoice(db, vendor, [])).toEqual(new Set());
    expect(findMany).not.toHaveBeenCalled();
  });
});
