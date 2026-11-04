import { describe, expect, it } from 'vitest';
import { buildLedger, type LedgerLine } from './statement-ledger.js';

const candidate = { id: 'c1', code: 1, name: 'Deepa' };
function line(
  date: string,
  kind: LedgerLine['kind'],
  amountPaise: number | null,
  key = `${kind}:${date}`,
): LedgerLine {
  return { key, date, kind, candidate, code: null, detail: null, amountPaise };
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

  it('is empty with a zero balance for no lines', () => {
    const { lines: out, totals } = buildLedger([], '2026-04-01', null);
    expect(out).toEqual([]);
    expect(totals.closingPaise).toBe(0);
  });
});
