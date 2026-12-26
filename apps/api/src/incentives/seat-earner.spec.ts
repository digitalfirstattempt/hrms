import { describe, expect, it, vi } from 'vitest';
import { JOINED_JOINING } from '../common/joined-joining.js';
import { MAX_SEAT_LINKS } from '../common/seat-chain.js';
import { DROPPED_BILLABLE_JOINING } from '../invoices/billable-page.js';
import { CREDITABLE_LINE } from '../invoices/replacement-billing.js';
import {
  coveredByEarlier,
  linkedJoiningsOnInvoices,
  loadLinkedSeats,
  loadReceiptSeats,
} from './seat-earner.js';

type Note = {
  reason?: string;
  subtotalPaise: number;
  invoiceLineId: string | null;
};
type Billed = { id: string; feePaise: number };
type Line = Billed & {
  invoice: {
    totalPaise: number;
    offsetPaise: number;
    creditDebitNotes: Note[];
    lines: Billed[];
  };
};
/** An invoice line `line`, with the credit notes and the other creditable lines of its invoice. */
const line = (
  feePaise: number,
  offsetPaise = 0,
  creditDebitNotes: Note[] = [],
  others: Billed[] = [],
): Line => ({
  id: 'line',
  feePaise,
  invoice: {
    totalPaise: 100,
    offsetPaise,
    creditDebitNotes,
    lines: [{ id: 'line', feePaise }, ...others],
  },
});

/** A tiny database: `links` says who replaced whom (original -> replacement). */
function db(over: {
  links?: Record<string, string>;
  standing?: string[];
  /** The joinings with a standing incentive of the Team Lead's side. */
  standingTl?: string[];
  /** The joinings that are Joined, or dropped with the fee owed. */
  owed?: string[];
  lines?: Record<string, Line>;
  selectionLines?: Record<string, Line>;
  onInvoice?: string[];
}) {
  const rows = Object.entries(over.links ?? {}).map(
    ([originalJoiningId, replacementJoiningId]) => ({
      originalJoiningId,
      replacementJoiningId,
    }),
  );
  type In = { in: string[] };
  const cases = vi.fn(({ where }: { where: { OR: unknown[] } }) => {
    const [first, second] = where.OR as [
      { replacementJoiningId?: In },
      { originalJoiningId?: In },
    ];
    const { replacementJoiningId: later } = first;
    const { originalJoiningId: earlier } = second;
    if (!later || !earlier) {
      return Promise.resolve(
        rows.filter(
          (r) =>
            over.onInvoice?.includes(r.originalJoiningId) ||
            over.onInvoice?.includes(r.replacementJoiningId),
        ),
      );
    }
    return Promise.resolve(
      rows.filter(
        (r) =>
          later.in.includes(r.replacementJoiningId) ||
          earlier.in.includes(r.originalJoiningId),
      ),
    );
  });
  const incentives = vi.fn(({ where }: { where: { joiningId: In } }) =>
    Promise.resolve(
      (
        [
          ['RECRUITER', over.standing],
          ['TL', over.standingTl],
        ] as const
      ).flatMap(([roleScope, ids]) =>
        (ids ?? [])
          .filter((id) => where.joiningId.in.includes(id))
          .map((joiningId) => ({
            joiningId,
            rule: { roleScope },
            recipient: { role: roleScope },
          })),
      ),
    ),
  );
  const joinings = vi.fn(
    ({ where, select }: { where: unknown; select: object }) => {
      if (!('invoiceLines' in select)) {
        const [{ id }] = (where as { AND: [{ id: In }] }).AND;
        return Promise.resolve(
          (over.owed ?? [])
            .filter((each) => id.in.includes(each))
            .map((each) => ({ id: each })),
        );
      }
      const of = (lines: Record<string, Line> | undefined, id: string) => {
        const found = lines?.[id];
        return found ? [found] : [];
      };
      return Promise.resolve(
        (where as { id: In }).id.in.map((id) => ({
          id,
          invoiceLines: of(over.lines, id),
          submission: { invoiceLines: of(over.selectionLines, id) },
        })),
      );
    },
  );
  const client = {
    replacementCase: { findMany: cases },
    incentive: { findMany: incentives },
    joining: { findMany: joinings },
  } as unknown as Parameters<typeof loadReceiptSeats>[0];
  return { client, cases, incentives, joinings };
}

/** a was replaced by c, and c by d. */
const CHAIN = { a: 'c', c: 'd' };

describe('loadLinkedSeats (T-2544)', () => {
  it('reads one query and no incentive for a page nobody was replaced on', async () => {
    const { client, cases, incentives } = db({});
    expect((await loadLinkedSeats(client, ['x', 'y'])).size).toBe(0);
    expect(cases).toHaveBeenCalledTimes(1);
    expect(incentives).not.toHaveBeenCalled();
    expect((await loadLinkedSeats(client, [])).size).toBe(0);
    expect(cases).toHaveBeenCalledTimes(1);
  });

  it('follows only fulfilled cases', async () => {
    const { client, cases } = db({ links: CHAIN });
    await loadLinkedSeats(client, ['d']);
    for (const [args] of cases.mock.calls) {
      expect(args.where).toMatchObject({ status: 'FULFILLED' });
    }
  });

  it.each(['a', 'c', 'd'])(
    'gives the whole seat in order from any of its joinings: %s',
    async (id) => {
      const { client } = db({ links: CHAIN });
      const seats = await loadLinkedSeats(client, [id]);
      expect(seats.get(id)?.joiningIds).toEqual(['a', 'c', 'd']);
    },
  );

  it('reads once per link of the chain, not per joining of the page', async () => {
    const links = Object.fromEntries(
      Array.from({ length: 40 }, (_, i) => [`o${i}`, `r${i}`]),
    );
    const { client, cases, incentives } = db({ links });
    const seats = await loadLinkedSeats(client, Object.values(links));
    expect(seats.size).toBe(40);
    expect(cases).toHaveBeenCalledTimes(2);
    expect(incentives).toHaveBeenCalledTimes(1);
  });

  it('is bounded: a chain longer than the maximum ends the walk', async () => {
    const links = Object.fromEntries(
      Array.from({ length: 12 }, (_, i) => [`${i}`, `${i + 1}`]),
    );
    const { client, cases } = db({ links });
    const seats = await loadLinkedSeats(client, ['12']);
    expect(cases).toHaveBeenCalledTimes(MAX_SEAT_LINKS);
    expect(seats.get('12')?.joiningIds).toHaveLength(MAX_SEAT_LINKS + 1);
  });

  it('a cycle ends, and every joining of it sees the same order', async () => {
    const { client } = db({ links: { c: 'a', a: 'c' }, standing: ['a'] });
    const seats = await loadLinkedSeats(client, ['c', 'a']);
    expect(seats.get('a')?.joiningIds).toEqual(['a', 'c']);
    expect(seats.get('c')?.joiningIds).toEqual(['a', 'c']);
    expect(coveredByEarlier(seats, 'a', 'RECRUITER')).toBe(false);
    expect(coveredByEarlier(seats, 'c', 'RECRUITER')).toBe(true);
  });
});

describe('coveredByEarlier (T-2544)', () => {
  it('covers the third joining of a seat whose first incentive stands, never the first', async () => {
    const { client } = db({ links: CHAIN, standing: ['a'] });
    const seats = await loadLinkedSeats(client, ['a', 'c', 'd', 'x']);
    expect(
      ['a', 'c', 'd', 'x'].map((id) =>
        coveredByEarlier(seats, id, 'RECRUITER'),
      ),
    ).toEqual([false, true, true, false]);
  });

  it('covers nobody by a later or an own incentive, or when none stands', async () => {
    const own = db({ links: CHAIN, standing: ['d'] });
    expect(
      coveredByEarlier(
        await loadLinkedSeats(own.client, ['d']),
        'd',
        'RECRUITER',
      ),
    ).toBe(false);
    expect(
      coveredByEarlier(
        await loadLinkedSeats(own.client, ['c']),
        'c',
        'RECRUITER',
      ),
    ).toBe(false);
    const none = db({ links: CHAIN });
    expect(
      coveredByEarlier(
        await loadLinkedSeats(none.client, ['d']),
        'd',
        'RECRUITER',
      ),
    ).toBe(false);
  });

  it('covers a side by its own incentive only: the Recruiter’s never takes the Team Lead’s', async () => {
    const { client } = db({ links: CHAIN, standing: ['a'], standingTl: ['c'] });
    const seats = await loadLinkedSeats(client, ['a', 'c', 'd']);
    const covered = (side: 'RECRUITER' | 'TL') =>
      ['a', 'c', 'd'].map((id) => coveredByEarlier(seats, id, side));
    expect(covered('RECRUITER')).toEqual([false, true, true]);
    expect(covered('TL')).toEqual([false, false, true]);
  });

  it('asks only for incentives that stand: open or paid', async () => {
    const { client, incentives } = db({ links: CHAIN });
    await loadLinkedSeats(client, ['d']);
    expect(incentives.mock.calls[0]?.[0].where).toMatchObject({
      status: { in: ['PENDING', 'APPROVED', 'PAID'] },
    });
  });
});

describe('loadReceiptSeats (T-2544)', () => {
  const seatOf = async (over: Parameters<typeof db>[0], id = 'd') =>
    (await loadReceiptSeats(db(over).client, [id])).get(id)?.receipts.RECRUITER;

  it.each([
    ['the first, when its incentive stands', ['a'], 'a'],
    ['the earliest that stands, when several do', ['c', 'd'], 'c'],
    ['the one in the seat now, when none stands', [], 'd'],
  ])('one joining earns: %s', async (_name, standing, earner) => {
    for (const id of ['a', 'c', 'd']) {
      const seat = await seatOf({ links: CHAIN, standing, owed: ['d'] }, id);
      expect(seat?.earner).toBe(earner);
    }
  });

  it('each side has its own earner, on its own line', async () => {
    const { client } = db({
      links: CHAIN,
      standing: ['a'],
      owed: ['d'],
      lines: { a: line(1), d: line(3) },
    });
    const seat = (await loadReceiptSeats(client, ['a'])).get('a');
    expect(seat?.receipts).toMatchObject({
      RECRUITER: { earner: 'a', line: { feePaise: 1 } },
      TL: { earner: 'd', line: { feePaise: 3 } },
    });
  });

  it('nobody earns while the one in the seat is neither Joined nor owed its fee', async () => {
    const over = { links: CHAIN, standing: ['a'], lines: { a: line(1) } };
    const seat = await seatOf(over);
    expect(seat).toMatchObject({ earner: null, line: undefined });
  });

  it('asks whether the last joining is Joined or billable', async () => {
    const { client, joinings } = db({ links: CHAIN });
    await loadReceiptSeats(client, ['a']);
    expect(joinings.mock.calls[0]?.[0].where).toEqual({
      AND: [
        { id: { in: ['d'] } },
        { OR: [JOINED_JOINING, DROPPED_BILLABLE_JOINING] },
      ],
    });
  });

  it.each([
    ['its own', { a: line(1), d: line(3) }, 1],
    ['the replacement’s when it was never billed', { d: line(3) }, 3],
    ['the middle one’s', { c: line(2) }, 2],
    [
      'another when its own was credited in full',
      { a: line(1, 100), c: line(2) },
      2,
    ],
    ['the latest of two others', { c: line(2), d: line(3) }, 3],
  ])('prices the earner on %s', async (_name, lines, feePaise) => {
    const seat = await seatOf({
      links: CHAIN,
      standing: ['a'],
      owed: ['d'],
      lines: lines as Record<string, Line>,
    });
    expect(seat?.line?.feePaise).toBe(feePaise);
  });

  // The original's fee is 80 on an invoice of 100. A note on a part-paid invoice offsets only what was still owed.
  const note = (subtotalPaise: number, invoiceLineId: string | null) => ({
    subtotalPaise,
    invoiceLineId,
  });
  const other = { id: 'other', feePaise: 20 };
  it.each([
    [
      'the replacement’s when its own invoice was cancelled, whatever the note says of lines and amounts (T-2545d)',
      line(80, 0, [{ ...note(1, null), reason: 'CANCELLATION' }], [other]),
      3,
    ],
    [
      'the replacement’s when its own was part-paid, then credited in full',
      line(80, 50, [note(80, 'line')]),
      3,
    ],
    [
      'the replacement’s when a note that names no line covers it',
      line(80, 50, [note(80, null)]),
      3,
    ],
    [
      'the replacement’s when its own is the credited line of an invoice with other candidates',
      line(80, 80, [note(80, 'line')], [other]),
      3,
    ],
    [
      'its own when another candidate of the invoice was credited',
      line(80, 20, [note(20, 'other')], [other]),
      80,
    ],
    [
      'its own while the note is one paisa below its fee',
      line(80, 79, [note(79, 'line')]),
      80,
    ],
  ])('prices the earner on %s', async (_name, own, feePaise) => {
    const seat = await seatOf({
      links: CHAIN,
      standing: ['a'],
      owed: ['d'],
      lines: { a: own, d: line(3) },
    });
    expect(seat).toMatchObject({ earner: 'a', line: { feePaise } });
  });

  it('reads the replacement and cancellation credit notes of each line’s invoice, and the lines they could be for', async () => {
    const { client, joinings } = db({ links: CHAIN });
    await loadReceiptSeats(client, ['a']);
    const select = joinings.mock.calls[1]?.[0].select as {
      invoiceLines: { select: { invoice: { select: object } } };
      submission: { select: { invoiceLines: unknown } };
    };
    expect(select.invoiceLines.select.invoice.select).toMatchObject({
      creditDebitNotes: {
        where: {
          kind: 'CREDIT',
          reason: { in: ['REPLACEMENT', 'CANCELLATION'] },
        },
      },
      lines: { where: CREDITABLE_LINE },
    });
    expect(select.submission.select.invoiceLines).toEqual(select.invoiceLines);
  });

  it('prices a replacement that earns on the original’s invoice when only that was billed, per selection too', async () => {
    const seat = await seatOf({
      links: CHAIN,
      owed: ['d'],
      selectionLines: { a: line(1) },
    });
    expect(seat).toMatchObject({ earner: 'd', line: { feePaise: 1 } });
  });

  it('has no line when every invoice of the seat was credited, or there is none', async () => {
    const base = { links: CHAIN, owed: ['d'] };
    expect((await seatOf(base))?.line).toBeUndefined();
    expect(
      (await seatOf({ ...base, lines: { a: line(1, 100) } }))?.line,
    ).toBeUndefined();
  });

  it('reads nothing more for a page with no filled seat', async () => {
    const { client, joinings } = db({});
    expect((await loadReceiptSeats(client, ['x'])).size).toBe(0);
    expect(joinings).not.toHaveBeenCalled();
  });
});

describe('linkedJoiningsOnInvoices (T-2544)', () => {
  it('gives every joining of a seat billed on the invoice, whichever of them it bills', async () => {
    const { client, cases } = db({
      links: { ...CHAIN, p: 'q' },
      onInvoice: ['d'],
    });
    expect(await linkedJoiningsOnInvoices(client, ['inv-1'])).toEqual([
      'a',
      'c',
      'd',
    ]);
    expect(JSON.stringify(cases.mock.calls[0]?.[0].where)).toContain(
      '{"archivedAt":null,"invoiceId":{"in":["inv-1"]}}',
    );
  });

  it('is empty when no seat is billed there', async () => {
    const { client } = db({ links: CHAIN });
    expect(await linkedJoiningsOnInvoices(client, ['inv-1'])).toEqual([]);
  });
});
