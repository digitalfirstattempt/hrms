import { clientOwesNothingWhere } from './commission-engine.js';
import {
  creditedSeatLines,
  seatFacts,
  type SeatFactsDb,
  type SeatFactsRow,
} from './payout-seat-facts.js';

// T-2545 (D-22545): what a payout cannot say of its seat by itself.

type Joining = SeatFactsRow['joining'];
const billed = (id: string, offsetPaise = 0) => ({
  id,
  invoice: { totalPaise: 100, offsetPaise },
});
const joining = (
  line: ReturnType<typeof billed> | null,
  next?: Joining,
): Joining => ({
  invoiceLines: line ? [line] : [],
  submission: { invoiceLines: [] },
  replacementCases: next ? [{ replacementJoining: next }] : [],
});
const row = (id: string, over: Partial<SeatFactsRow> = {}): SeatFactsRow => ({
  id,
  status: 'DUE',
  events: [],
  liabilities: [{ status: 'APPROVED' }],
  joining: joining(null),
  ...over,
});
const db = (waived: string[] = [], creditedLines: object[] = []) => {
  const read = {
    vendorPayout: {
      findMany: vi.fn().mockResolvedValue(waived.map((id) => ({ id }))),
    },
    invoiceLine: { findMany: vi.fn().mockResolvedValue(creditedLines) },
  };
  return { read, db: read as unknown as SeatFactsDb };
};
/** A line `creditedLineIds` reads, its whole fee credited by name. */
const creditedLine = (id: string) => ({
  id,
  feePaise: 50,
  invoice: {
    creditDebitNotes: [{ invoiceLineId: id, subtotalPaise: 50 }],
    lines: [{ id, feePaise: 50 }],
  },
});

describe('seatFacts', () => {
  it('asks no fee of payouts that need no more than their own row, and reads the credit notes once', async () => {
    const { read, db: tx } = db();
    const facts = await seatFacts(tx, [
      row('no-liability', { liabilities: [] }),
      row('proposed', { liabilities: [{ status: 'PROPOSED' }] }),
      row('paid', { status: 'PAID' }),
      row('billed', { joining: joining(billed('l-1')) }),
      row('later-billed', { joining: joining(null, joining(billed('l-2'))) }),
      // Its share is not released while the invoice of the candidate it replaced is in force (T-2545).
      row('earlier-billed', {
        joining: {
          ...joining(null),
          replacementFor: { originalJoining: joining(billed('l-3')) },
        },
      }),
    ]);
    expect(facts.waived.size).toBe(0);
    expect(read.vendorPayout.findMany).not.toHaveBeenCalled();
    expect(read.invoiceLine.findMany).toHaveBeenCalledTimes(1);
  });

  it('a cancellation credit ends the line too, as it does for the billing guard and the incentive receipts (T-2545d)', async () => {
    const cancelled = {
      ...creditedLine('l-1'),
      invoice: {
        // Whole invoice, no candidate named; the amount is not what decides.
        creditDebitNotes: [
          { reason: 'CANCELLATION', invoiceLineId: null, subtotalPaise: 1 },
        ],
        lines: [],
      },
    };
    const { db: tx } = db(['p-1'], [cancelled]);
    const facts = await seatFacts(tx, [
      row('p-1', { joining: joining(billed('l-1')) }),
    ]);
    expect(facts.credited).toEqual(new Set(['l-1']));
    expect(facts.waived).toEqual(new Set(['p-1']));
  });

  it('reads no credit notes when nobody of the seats is billed', async () => {
    const { read, db: tx } = db();
    await seatFacts(tx, [row('unbilled', { liabilities: [] })]);
    expect(read.invoiceLine.findMany).not.toHaveBeenCalled();
  });

  it('sees the credit on an invoice paid in full, whose offset stays 0 as the money is held or refunded', async () => {
    const { db: tx } = db(['a'], [creditedLine('l-1')]);
    const facts = await seatFacts(tx, [
      row('a', { joining: joining(billed('l-1', 0)) }),
    ]);
    expect([...facts.credited]).toEqual(['l-1']);
    expect([...facts.waived]).toEqual(['a']);
  });

  it('asks the database once which seats have no client fee owed, as deep as the longest of them', async () => {
    const { read, db: tx } = db(['a']);
    const facts = await seatFacts(tx, [
      row('a'),
      row('b', { joining: joining(null, joining(null)) }),
      row('c', {
        joining: {
          ...joining(null),
          replacementFor: { originalJoining: joining(billed('l-1', 100)) },
        },
      }),
    ]);
    expect([...facts.waived]).toEqual(['a']);
    expect(read.vendorPayout.findMany).toHaveBeenCalledTimes(1);
    expect(read.vendorPayout.findMany.mock.calls[0][0]).toMatchObject({
      where: {
        AND: [{ id: { in: ['a', 'b', 'c'] } }, clientOwesNothingWhere(1, 1)],
      },
      take: 3,
    });
  });

  it('asks about a payout whose drop rule took nothing off, though it has no liability (T-2546)', async () => {
    const { db: tx } = db(['a']);
    const kept = { liabilities: [], events: [{ id: 'e-1' }] };
    const facts = await seatFacts(tx, [row('a', kept)]);
    expect([...facts.waived]).toEqual(['a']);
  });

  it('asks about a seat whose only line is credited by name on a shared invoice', async () => {
    const { db: tx } = db(['a'], [creditedLine('l-1')]);
    const facts = await seatFacts(tx, [
      row('a', { joining: joining(billed('l-1', 50)) }),
    ]);
    expect([...facts.credited]).toEqual(['l-1']);
    expect([...facts.waived]).toEqual(['a']);
  });
});

describe('creditedSeatLines', () => {
  it('reads only the lines of invoices not credited in full, each once', async () => {
    const { read, db: tx } = db([], [creditedLine('part')]);
    const seat = joining(billed('part', 1), joining(billed('all', 100)));
    expect([...(await creditedSeatLines(tx, [seat, seat]))]).toEqual(['part']);
    expect(read.invoiceLine.findMany.mock.calls[0][0].where.AND[0]).toEqual({
      id: { in: ['part'] },
    });
  });
});
