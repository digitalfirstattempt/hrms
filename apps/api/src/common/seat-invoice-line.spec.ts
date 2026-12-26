import { describe, expect, it } from 'vitest';
import { MAX_SEAT_LINKS } from './seat-chain.js';
import {
  anyOfSeatWhere,
  earlierLinksOf,
  lineOfJoiningWhere,
  owedSeatLine,
  maybeCreditedLineIds,
  replacementLines,
  seatLine,
  seatLines,
  seatLinksOf,
  type SeatJoining,
} from './seat-invoice-line.js';

const line = (id: string, offsetPaise = 0, totalPaise = 100) => ({
  id,
  archivedAt: null,
  invoice: { totalPaise, offsetPaise, status: 'ISSUED' },
});
type Line = ReturnType<typeof line>;
const placement = (own: Line[] = [], selection: Line[] = []) => ({
  invoiceLines: own,
  submission: { invoiceLines: selection },
});
const replacedBy = (replacement: ReturnType<typeof placement> | null) => ({
  replacementCases: [{ replacementJoining: replacement }],
});

/** A seat held by each of these in turn: the line it was billed on, or null. */
function seat(...lines: (Line | null)[]): SeatJoining<Line> {
  const [own, ...later] = lines;
  return {
    ...placement(own ? [own] : []),
    replacementCases:
      later.length === 0
        ? []
        : [
            {
              status: 'FULFILLED',
              replacementJoining: seat(...later),
            } as SeatJoining<Line>['replacementCases'] extends
              (infer C)[] | undefined
              ? C
              : never,
          ],
  };
}

describe('seatLine (T-2533, D-22533, T-2545)', () => {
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

  it('is the latest billed joining of the seat, over three links', () => {
    expect(seatLine(seat(line('a'), line('c')))?.id).toBe('c');
    expect(seatLine(seat(null, null, null, line('d')))?.id).toBe('d');
    expect(seatLine(seat(line('a'), line('c'), null))?.id).toBe('c');
    expect(seatLine(seat(line('a'), line('c', 100), line('d', 100)))?.id).toBe(
      'a',
    );
  });

  it('passes over an invoice credited in full, and falls back to the latest one with no other', () => {
    expect(seatLine(seat(line('own', 100), line('r')))?.id).toBe('r');
    expect(seatLine(seat(line('own', 100), null))?.id).toBe('own');
    expect(owedSeatLine(seat(line('own', 100), null))).toBeUndefined();
  });

  it('keeps a line part of which is owed, however little, while no credit note covers its fee', () => {
    expect(seatLine(seat(line('own', 99), null))?.id).toBe('own');
  });

  it('passes over a line credited by name on a shared invoice, and never falls back to it', () => {
    const credited = new Set(['own']);
    expect(seatLine(seat(line('own', 50), line('r')), credited)?.id).toBe('r');
    expect(seatLine(seat(line('own', 50), null), credited)).toBeUndefined();
    // Credited by name on an invoice of its own: cleared in full, as any other.
    expect(seatLine(seat(line('own', 100), null), credited)?.id).toBe('own');
  });
});

/** The joining that took the seat after each of these in turn; `own` and `later` as in `seat`. */
function after(
  before: (Line | null)[],
  ...lines: (Line | null)[]
): SeatJoining<Line> {
  const last = before.at(-1);
  return {
    ...seat(...lines),
    replacementFor:
      last === undefined
        ? null
        : { originalJoining: after(before.slice(0, -1), last) },
  };
}

describe('seatLine of a replacement (T-2545)', () => {
  it('is the line of the joining it replaced while nobody later is billed, over the whole chain', () => {
    expect(seatLine(after([line('a')], null))?.id).toBe('a');
    expect(seatLine(after([line('a'), null, null], null))?.id).toBe('a');
    expect(seatLine(after([line('a'), line('c')], null))?.id).toBe('c');
    expect(owedSeatLine(after([line('a')], null))?.id).toBe('a');
  });

  it('is its own or a later line before an earlier one', () => {
    expect(seatLine(after([line('a')], line('c')))?.id).toBe('c');
    expect(seatLine(after([line('a')], null, line('d')))?.id).toBe('d');
  });

  it('passes over an earlier line credited by name', () => {
    expect(
      seatLine(after([line('a', 50)], null), new Set(['a'])),
    ).toBeUndefined();
  });

  it('never falls back to an earlier invoice cleared in full: the replacement is not billed yet', () => {
    expect(seatLine(after([line('a', 100)], null))).toBeUndefined();
    expect(seatLine(after([line('a', 100)], line('c', 100)))?.id).toBe('c');
  });

  it('asks about the credit notes of the earlier lines too, and counts who held the seat before', () => {
    const joining = after([line('a', 1), null], line('d', 2));
    expect(maybeCreditedLineIds(joining)).toEqual(['a', 'd']);
    expect(earlierLinksOf(joining)).toBe(2);
    expect(earlierLinksOf(seat(null, null))).toBe(0);
    expect(seatLinksOf(joining)).toBe(0);
  });
});

describe('seatLinksOf', () => {
  it('counts who took the seat after the joining', () => {
    expect(seatLinksOf(placement())).toBe(0);
    expect(seatLinksOf({ ...placement(), ...replacedBy(null) })).toBe(0);
    expect(seatLinksOf(seat(null))).toBe(0);
    expect(seatLinksOf(seat(line('a'), null, line('d')))).toBe(2);
  });
});

describe('maybeCreditedLineIds', () => {
  it('names every line not credited in full: a credit on a paid invoice leaves its offset at 0 (T-2545)', () => {
    expect(
      maybeCreditedLineIds(
        seat(
          line('none', 0),
          line('part', 1),
          line('all', 100),
          line('p2', 99),
        ),
      ),
    ).toEqual(['none', 'part', 'p2']);
    expect(maybeCreditedLineIds(seat(null))).toEqual([]);
  });
});

describe('the seat line reads', () => {
  it('select the lines of everyone who took the seat, by fulfilled cases only, to the maximum depth', () => {
    const own = { where: { archivedAt: null }, take: 1 };
    let level: unknown = replacementLines(own);
    let links = 0;
    while (level) {
      links += 1;
      const { where, take, select } = level as {
        where: unknown;
        take: number;
        select: { replacementJoining: { select: Record<string, unknown> } };
      };
      expect(where).toEqual({ status: 'FULFILLED' });
      expect(take).toBe(1);
      const joining = select.replacementJoining.select;
      expect(joining.invoiceLines).toBe(own);
      expect(joining.submission).toEqual({ select: { invoiceLines: own } });
      level = joining.replacementCases;
    }
    expect(links).toBe(MAX_SEAT_LINKS);
  });

  it('select the lines of everyone who held the seat before, as deep', () => {
    const own = { where: { archivedAt: null }, take: 1 };
    const read = seatLines(own);
    expect(read.replacementCases).toEqual(replacementLines(own));
    let level: unknown = read.replacementFor;
    let links = 0;
    while (level) {
      links += 1;
      const joining = (
        level as {
          select: { originalJoining: { select: Record<string, unknown> } };
        }
      ).select.originalJoining.select;
      expect(joining.invoiceLines).toBe(own);
      expect(joining.submission).toEqual({ select: { invoiceLines: own } });
      level = joining.replacementFor;
    }
    expect(links).toBe(MAX_SEAT_LINKS);
  });

  it('anyOfSeatWhere asks those before the joining too, when told how many', () => {
    const match = { id: 'x' };
    expect(anyOfSeatWhere(match, 0, 2)).toEqual({
      OR: [
        match,
        {
          replacementFor: {
            originalJoining: {
              OR: [match, { replacementFor: { originalJoining: match } }],
            },
          },
        },
      ],
    });
  });

  it('anyOfSeatWhere asks each joiner of the seat in turn, by fulfilled cases only', () => {
    const match = { id: 'x' };
    expect(anyOfSeatWhere(match, 1)).toEqual({
      OR: [
        match,
        {
          replacementCases: {
            some: { status: 'FULFILLED', replacementJoining: match },
          },
        },
      ],
    });
    const depth = JSON.stringify(anyOfSeatWhere(match, 5)).split('FULFILLED');
    expect(depth).toHaveLength(6);
  });

  it('lineOfJoiningWhere asks the joining line and the selection line', () => {
    const line = { archivedAt: null };
    expect(lineOfJoiningWhere(line)).toEqual({
      OR: [
        { invoiceLines: { some: line } },
        { submission: { invoiceLines: { some: line } } },
      ],
    });
  });
});
