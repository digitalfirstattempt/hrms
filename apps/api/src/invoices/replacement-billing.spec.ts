import { describe, expect, it, vi } from 'vitest';
import { IN_FORCE_INVOICE_LINE } from '../common/in-force-invoice-line.js';
import { findReplacementBilling } from './replacement-billing.js';

/** A line in force as the read returns it: the note subtotals and the fees of the lines a note could be for. */
const line = (
  id: string,
  over: { notes?: number[]; creditableFees?: number[]; number?: string } = {},
) => ({
  id: `line-${id}`,
  candidateName: `Deepa ${id}`,
  invoice: {
    number: over.number ?? `FA/26-27/${id}`,
    creditDebitNotes: (over.notes ?? []).map((subtotalPaise) => ({
      subtotalPaise,
    })),
    lines: (over.creditableFees ?? [1_000_000]).map((feePaise) => ({
      feePaise,
    })),
  },
});
type Line = ReturnType<typeof line>;

type Link = {
  original: string;
  joiningLine?: Line;
  submissionLine?: Line;
};

/** `links` maps a replacement joining to its closed case; the mock answers by the ids asked for. */
function db(links: Record<string, Link>) {
  const findMany = vi.fn(
    (args: { where: { replacementJoiningId: { in: string[] } } }) =>
      Promise.resolve(
        args.where.replacementJoiningId.in.flatMap((id) => {
          const link = links[id];
          return link
            ? [
                {
                  replacementJoiningId: id,
                  originalJoiningId: link.original,
                  originalJoining: {
                    invoiceLines: link.joiningLine ? [link.joiningLine] : [],
                    submission: {
                      invoiceLines: link.submissionLine
                        ? [link.submissionLine]
                        : [],
                    },
                  },
                },
              ]
            : [];
        }),
      ),
  );
  return {
    findMany,
    run: (ids: string[]) =>
      findReplacementBilling(
        { replacementCase: { findMany } } as unknown as Parameters<
          typeof findReplacementBilling
        >[0],
        ids,
      ),
  };
}

/** Whether a plain row meets a Prisma `where` made of equality, nested relations, `some` and `OR`. */
function matches(row: unknown, where: unknown): boolean {
  if (typeof where !== 'object' || where === null) return row === where;
  if (typeof row !== 'object' || row === null) return false;
  return Object.entries(where).every(([key, want]) => {
    if (key === 'OR') return (want as unknown[]).some((w) => matches(row, w));
    if (key === 'some') {
      return (row as unknown[]).some((item) => matches(item, want));
    }
    return matches((row as Record<string, unknown>)[key], want);
  });
}

const markOf = (l: Line) => ({
  originalCandidateName: l.candidateName,
  invoiceNumber: l.invoice.number,
  lineId: l.id,
});

describe('findReplacementBilling (T-2506, D-22506)', () => {
  it('reads nothing for no joinings', async () => {
    const { run, findMany } = db({});
    expect((await run([])).size).toBe(0);
    expect(findMany).not.toHaveBeenCalled();
  });

  it('has no entry for a joining that replaces nobody', async () => {
    const { run, findMany } = db({});
    expect((await run(['b'])).size).toBe(0);
    expect(findMany).toHaveBeenCalledTimes(1);
  });

  it('follows only a case closed by a linked replacement, never an open or cancelled one', async () => {
    const { run, findMany } = db({});
    await run(['b']);
    expect(findMany.mock.calls[0]?.[0].where).toEqual({
      status: 'FULFILLED',
      replacementJoiningId: { in: ['b'] },
    });
  });

  it('counts only a line in force (void invoice or archived line = not billed) and only REPLACEMENT credit notes', async () => {
    const { run, findMany } = db({});
    await run(['b']);
    const { select } = findMany.mock.calls[0]?.[0] as unknown as {
      select: {
        originalJoining: {
          select: {
            invoiceLines: {
              where: unknown;
              select: {
                invoice: {
                  select: {
                    creditDebitNotes: { where: unknown };
                    lines: { where: unknown };
                  };
                };
              };
            };
            submission: { select: { invoiceLines: { where: unknown } } };
          };
        };
      };
    };
    const original = select.originalJoining.select;
    expect(original.invoiceLines.where).toEqual({
      archivedAt: null,
      invoice: { status: { not: 'VOID' } },
    });
    expect(original.submission.select.invoiceLines.where).toEqual(
      IN_FORCE_INVOICE_LINE,
    );
    const invoice = original.invoiceLines.select.invoice.select;
    // A CORRECTION or CANCELLATION credit and any debit note are not read, so they never clear the mark.
    expect(invoice.creditDebitNotes.where).toEqual({
      kind: 'CREDIT',
      reason: 'REPLACEMENT',
    });
    // Every line such a note could be for: dropped, or with a case in any status, billed per joining or per selection.
    const couldBeCredited = {
      OR: [
        { stage: 'DROPPED' },
        { joining: { replacementCases: { some: {} } } },
      ],
    };
    expect(invoice.lines.where).toEqual({
      archivedAt: null,
      OR: [
        { joining: { submission: couldBeCredited } },
        { submission: couldBeCredited },
      ],
    });
  });

  it('has no entry when the original was never billed (or its invoice is void)', async () => {
    expect((await db({ b: { original: 'a' } }).run(['b'])).size).toBe(0);
  });

  it('names the billed original, its invoice and its line', async () => {
    const a = line('a');
    const found = await db({ b: { original: 'a', joiningLine: a } }).run(['b']);
    expect(found).toEqual(new Map([['b', markOf(a)]]));
  });

  it('finds an original billed per selection, on its submission', async () => {
    const a = line('a');
    const found = await db({ b: { original: 'a', submissionLine: a } }).run([
      'b',
    ]);
    expect(found.get('b')).toEqual(markOf(a));
  });

  describe('a REPLACEMENT credit note', () => {
    const marked = async (notes: number[], creditableFees: number[]) =>
      (
        await db({
          b: {
            original: 'a',
            joiningLine: line('a', { notes, creditableFees }),
          },
        }).run(['b'])
      ).has('b');

    it('clears the mark once it reaches the fee, to the paisa', async () => {
      expect(await marked([1_000_000], [1_000_000])).toBe(false);
      expect(await marked([1_000_001], [1_000_000])).toBe(false);
      expect(await marked([999_999], [1_000_000])).toBe(true);
    });

    it('adds several notes up', async () => {
      expect(await marked([400_000, 600_000], [1_000_000])).toBe(false);
    });

    it('covering one of two such candidates of the invoice keeps the mark for both', async () => {
      expect(await marked([1_000_000], [1_000_000, 1_500_000])).toBe(true);
      expect(await marked([2_500_000], [1_000_000, 1_500_000])).toBe(false);
    });

    describe('on an invoice of Rs 10,000 each for A1 (replaced by b) and A2', () => {
      type Placement = { stage: string; cases: string[] };
      /** Whether b is marked; A1's and A2's lines count only when the read's own `where` selects them. */
      const markedWith = async (
        notes: number[],
        a2: Placement,
        perSelection = false,
      ) => {
        const row = (placement: Placement) => {
          const joining = {
            replacementCases: placement.cases.map((status) => ({ status })),
          };
          const submission = { stage: placement.stage, joining };
          return {
            archivedAt: null,
            feePaise: 1_000_000,
            joining: perSelection ? null : { ...joining, submission },
            submission: perSelection ? submission : null,
          };
        };
        const rows = [row({ stage: 'DROPPED', cases: ['FULFILLED'] }), row(a2)];
        const findMany = vi.fn(
          (args: {
            select: {
              originalJoining: {
                select: {
                  invoiceLines: {
                    select: {
                      invoice: { select: { lines: { where: unknown } } };
                    };
                  };
                };
              };
            };
          }) => {
            const { where } =
              args.select.originalJoining.select.invoiceLines.select.invoice
                .select.lines;
            const a1 = line('a1', {
              notes,
              creditableFees: rows
                .filter((r) => matches(r, where))
                .map((r) => r.feePaise),
            });
            return Promise.resolve([
              {
                replacementJoiningId: 'b',
                originalJoiningId: 'a1',
                originalJoining: {
                  invoiceLines: perSelection ? [] : [a1],
                  submission: { invoiceLines: perSelection ? [a1] : [] },
                },
              },
            ]);
          },
        );
        const found = await findReplacementBilling(
          { replacementCase: { findMany } } as unknown as Parameters<
            typeof findReplacementBilling
          >[0],
          ['b'],
        );
        return found.has('b');
      };

      it.each([
        ['has an open case', { stage: 'DROPPED', cases: ['OPEN'] }],
        ['has a cancelled case', { stage: 'DROPPED', cases: ['CANCELLED'] }],
        ['is replaced too', { stage: 'DROPPED', cases: ['FULFILLED'] }],
        ['dropped with no case', { stage: 'DROPPED', cases: [] }],
        [
          'is back at Joined after a cancelled case',
          { stage: 'JOINED', cases: ['CANCELLED'] },
        ],
      ])(
        'one fee never clears the mark when A2 %s; both fees do',
        async (_, a2) => {
          for (const perSelection of [false, true]) {
            expect(await markedWith([1_000_000], a2, perSelection)).toBe(true);
            expect(
              await markedWith([1_000_000, 1_000_000], a2, perSelection),
            ).toBe(false);
          }
        },
      );

      it('one fee clears it when A2 is still working and never had a case', async () => {
        const a2 = { stage: 'JOINED', cases: [] };
        expect(await markedWith([1_000_000], a2)).toBe(false);
        expect(await markedWith([1_000_000], a2, true)).toBe(false);
      });
    });

    it('is needed even when no such line is read back', async () => {
      expect(await marked([], [])).toBe(true);
    });
  });

  describe('a chain: c replaces b, b replaces a', () => {
    const chain = (a?: Line, b?: Line) =>
      db({
        c: { original: 'b', joiningLine: b },
        b: { original: 'a', joiningLine: a },
      });

    it('reaches a billed first placement past an unbilled one', async () => {
      const a = line('a');
      expect((await chain(a).run(['c'])).get('c')).toEqual(markOf(a));
    });

    it('takes the nearest when both are billed, and stops there', async () => {
      const b = line('b');
      const { run, findMany } = chain(line('a'), b);
      expect((await run(['c'])).get('c')).toEqual(markOf(b));
      expect(findMany).toHaveBeenCalledTimes(1);
    });

    it('falls through a credited nearest to the first one', async () => {
      const a = line('a');
      const found = await chain(a, line('b', { notes: [1_000_000] })).run([
        'c',
      ]);
      expect(found.get('c')).toEqual(markOf(a));
    });

    it('has no entry when every earlier placement is unbilled or credited', async () => {
      const found = await chain(line('a', { notes: [1_000_000] })).run(['c']);
      expect(found.size).toBe(0);
    });

    it('asks for both links at once and answers each joining for itself', async () => {
      const a = line('a');
      const { run, findMany } = chain(a);
      const found = await run(['b', 'c', 'x']);
      expect(found).toEqual(
        new Map([
          ['b', markOf(a)],
          ['c', markOf(a)],
        ]),
      );
      // One read per level, whatever the number of joinings.
      expect(
        findMany.mock.calls.map((call) => call[0].where.replacementJoiningId),
      ).toEqual([{ in: ['b', 'c', 'x'] }, { in: ['b'] }]);
    });
  });

  it('stops on a loop in the data', async () => {
    const { run, findMany } = db({
      a: { original: 'b' },
      b: { original: 'a' },
    });
    expect((await run(['a'])).size).toBe(0);
    expect(findMany.mock.calls.length).toBeLessThanOrEqual(3);
  });
});
