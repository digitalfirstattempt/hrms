import { describe, expect, it } from 'vitest';
import { buildLedger, type LedgerLine } from './statement-ledger.js';

const candidate = { id: 'c1', code: 1, name: 'Deepa' };
function line(
  date: string,
  kind: LedgerLine['kind'],
  amountPaise: number | null,
  key = `${kind}:${date}`,
  at = 0,
): LedgerLine {
  return {
    key,
    date,
    kind,
    candidate,
    code: null,
    detail: null,
    amountPaise,
    at,
  };
}

describe('buildLedger', () => {
  const lines = [
    line('2026-03-10', 'EARNING', 100_00, 'EARNING:a'),
    line('2026-03-10', 'JOINING', null, 'JOINING:a'),
    line('2026-04-05', 'SUBMISSION', null, 'SUBMISSION:b'),
    line('2026-04-20', 'EARNING', 50_00, 'EARNING:b'),
    line('2026-05-01', 'TDS', -10_00, 'TDS:a'),
    line('2026-05-01', 'PAYMENT', -90_00, 'PAYMENT:a'),
    line('2026-05-09', 'CANCELLATION', -50_00, 'CANCELLATION:b'),
    line('2026-05-12', 'TICKET', null, 'TICKET:a'),
  ];

  it('runs the balance over every line, oldest first, TDS before the payment', () => {
    const { lines: out, totals } = buildLedger(lines, null, null);
    expect(out.map((l) => l.key)).toEqual([
      'JOINING:a',
      'EARNING:a',
      'SUBMISSION:b',
      'EARNING:b',
      'TDS:a',
      'PAYMENT:a',
      'CANCELLATION:b',
      'TICKET:a',
    ]);
    expect(out.map((l) => l.balancePaise)).toEqual([
      0, 100_00, 100_00, 150_00, 140_00, 50_00, 0, 0,
    ]);
    expect(totals).toEqual({
      submissionsCount: 1,
      joiningsCount: 1,
      ticketsCount: 1,
      openingPaise: 0,
      earningsPaise: 150_00,
      deductionsPaise: 60_00,
      paidPaise: 90_00,
      closingPaise: 0,
    });
  });

  it('opens a range with the balance before it and stops after its last day', () => {
    const { lines: out, totals } = buildLedger(
      lines,
      '2026-04-01',
      '2026-05-01',
    );
    expect(out.map((l) => l.key)).toEqual([
      'SUBMISSION:b',
      'EARNING:b',
      'TDS:a',
      'PAYMENT:a',
    ]);
    expect(totals.openingPaise).toBe(100_00);
    expect(totals.earningsPaise).toBe(50_00);
    expect(totals.deductionsPaise).toBe(10_00);
    expect(totals.paidPaise).toBe(90_00);
    expect(totals.closingPaise).toBe(50_00);
    expect(
      totals.openingPaise +
        totals.earningsPaise -
        totals.deductionsPaise -
        totals.paidPaise,
    ).toBe(totals.closingPaise);
  });

  describe('same-day lines of one kind (T-2401)', () => {
    const bonusAt = Date.parse('2026-06-02T05:00:00.000Z');
    const undoAt = Date.parse('2026-06-02T09:30:00.000Z');
    // The keys sort the other way round from creation: 'ADJUSTMENT:a' (undo) < 'ADJUSTMENT:z' (bonus).
    const sameDay = [
      line('2026-06-01', 'EARNING', 100_00, 'EARNING:a', bonusAt - 86_400_000),
      line('2026-06-02', 'ADJUSTMENT', -20_00, 'ADJUSTMENT:a', undoAt),
      line('2026-06-02', 'ADJUSTMENT', 20_00, 'ADJUSTMENT:z', bonusAt),
    ];

    it('follow creation order, so the running balance shows no dip', () => {
      const { lines: out } = buildLedger(sameDay, null, null);
      expect(out.map((l) => l.key)).toEqual([
        'EARNING:a',
        'ADJUSTMENT:z',
        'ADJUSTMENT:a',
      ]);
      expect(out.map((l) => l.balancePaise)).toEqual([100_00, 120_00, 100_00]);
    });

    it('keep creation order whatever order they come in', () => {
      const { lines: out } = buildLedger([...sameDay].reverse(), null, null);
      expect(out.map((l) => l.key)).toEqual([
        'EARNING:a',
        'ADJUSTMENT:z',
        'ADJUSTMENT:a',
      ]);
    });

    it('still put the kind order before creation time (TDS before the payment)', () => {
      const { lines: out } = buildLedger(
        [
          line('2026-06-03', 'PAYMENT', -90_00, 'PAYMENT:a', 1),
          line('2026-06-03', 'TDS', -10_00, 'TDS:a', 2),
        ],
        null,
        null,
      );
      expect(out.map((l) => l.key)).toEqual(['TDS:a', 'PAYMENT:a']);
    });

    it('fall back to the key when made in the same millisecond', () => {
      const { lines: out } = buildLedger(
        [
          line('2026-06-02', 'ADJUSTMENT', 5_00, 'ADJUSTMENT:b', bonusAt),
          line('2026-06-02', 'ADJUSTMENT', 5_00, 'ADJUSTMENT:a', bonusAt),
        ],
        null,
        null,
      );
      expect(out.map((l) => l.key)).toEqual(['ADJUSTMENT:a', 'ADJUSTMENT:b']);
    });

    it('never return the internal creation time', () => {
      const { lines: out } = buildLedger(sameDay, null, null);
      for (const l of out) expect(l).not.toHaveProperty('at');
    });
  });

  it('is empty with a zero balance for no lines', () => {
    const { lines: out, totals } = buildLedger([], '2026-04-01', null);
    expect(out).toEqual([]);
    expect(totals.closingPaise).toBe(0);
  });
});
