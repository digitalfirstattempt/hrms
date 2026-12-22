import { describe, expect, it, vi } from 'vitest';
import { IN_FORCE_INVOICE_LINE } from '../common/in-force-invoice-line.js';
import { findReplacementBilling } from './replacement-billing.js';

/** A line in force as the read returns it: the note subtotals and the fees of the replaced lines on its invoice. */
const line = (
  id: string,
  over: { notes?: number[]; replacedFees?: number[]; number?: string } = {},
) => ({
  id: `line-${id}`,
  candidateName: `Deepa ${id}`,
  invoice: {
    number: over.number ?? `FA/26-27/${id}`,
    creditDebitNotes: (over.notes ?? []).map((subtotalPaise) => ({
      subtotalPaise,
    })),
    lines: (over.replacedFees ?? [1_000_000]).map((feePaise) => ({ feePaise })),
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
    const replaced = { replacementCases: { some: { status: 'FULFILLED' } } };
    expect(invoice.lines.where).toEqual({
      archivedAt: null,
      OR: [{ joining: replaced }, { submission: { joining: replaced } }],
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
    const marked = async (notes: number[], replacedFees: number[]) =>
      (
        await db({
          b: { original: 'a', joiningLine: line('a', { notes, replacedFees }) },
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

    it('covering one of two replaced candidates of the invoice keeps the mark for both', async () => {
      expect(await marked([1_000_000], [1_000_000, 1_500_000])).toBe(true);
      expect(await marked([2_500_000], [1_000_000, 1_500_000])).toBe(false);
    });

    it('is needed even when no replaced line is read back', async () => {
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
