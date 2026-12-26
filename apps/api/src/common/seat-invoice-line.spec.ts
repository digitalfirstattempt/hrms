import { describe, expect, it } from 'vitest';
import {
  replacementLines,
  seatLine,
  seatLineWhere,
} from './seat-invoice-line.js';

const line = (id: string, offsetPaise = 0, totalPaise = 100) => ({
  id,
  invoice: { totalPaise, offsetPaise },
});
type Line = ReturnType<typeof line>;
const placement = (own: Line[] = [], selection: Line[] = []) => ({
  invoiceLines: own,
  submission: { invoiceLines: selection },
});
const replacedBy = (replacement: ReturnType<typeof placement> | null) => ({
  replacementCases: [{ replacementJoining: replacement }],
});

describe('seatLine (T-2533, D-22533)', () => {
  it('is the joining line, else the selection line, of the placement itself', () => {
    expect(seatLine(placement([line('own')], [line('sel')]))?.id).toBe('own');
    expect(seatLine(placement([], [line('sel')]))?.id).toBe('sel');
  });

  it('is undefined when nobody of the seat was billed', () => {
    expect(seatLine(placement())).toBeUndefined();
    expect(seatLine({ ...placement(), replacementCases: [] })).toBeUndefined();
    expect(seatLine({ ...placement(), ...replacedBy(null) })).toBeUndefined();
  });

  it('is the replacement line when the dropped placement was never billed', () => {
    expect(
      seatLine({ ...placement(), ...replacedBy(placement([line('r')])) })?.id,
    ).toBe('r');
    expect(
      seatLine({ ...placement(), ...replacedBy(placement([], [line('rs')])) })
        ?.id,
    ).toBe('rs');
  });

  it('keeps the own line while any of it is owed, however little', () => {
    expect(
      seatLine({
        ...placement([line('own', 99)]),
        ...replacedBy(placement([line('r')])),
      })?.id,
    ).toBe('own');
  });

  it('passes over an own invoice credited in full, and falls back to it with no other', () => {
    const credited = placement([line('own', 100)]);
    expect(
      seatLine({ ...credited, ...replacedBy(placement([line('r')])) })?.id,
    ).toBe('r');
    expect(seatLine({ ...credited, ...replacedBy(placement()) })?.id).toBe(
      'own',
    );
  });
});

describe('the seat line reads', () => {
  it('select the lines of the replacement of a fulfilled case only', () => {
    const own = { where: { archivedAt: null }, take: 1 };
    expect(replacementLines(own)).toEqual({
      where: { status: 'FULFILLED' },
      select: {
        replacementJoining: {
          select: {
            invoiceLines: own,
            submission: { select: { invoiceLines: own } },
          },
        },
      },
      take: 1,
    });
  });

  it('match a line of the placement or of its linked replacement', () => {
    const some = { some: { archivedAt: null } };
    const own = [
      { invoiceLines: some },
      { submission: { invoiceLines: some } },
    ];
    expect(seatLineWhere({ archivedAt: null })).toEqual({
      OR: [
        ...own,
        {
          replacementCases: {
            some: { status: 'FULFILLED', replacementJoining: { OR: own } },
          },
        },
      ],
    });
  });
});
