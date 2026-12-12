import {
  defaultDueDate,
  gstRateFromSetting,
  gstSplit,
  gstinStateCode,
  isInterState,
  standingOf,
} from './gst.js';

describe('gstSplit', () => {
  it('splits 18% into equal CGST and SGST within a state', () => {
    // ₹78,000 fee: ₹7,020 + ₹7,020.
    expect(gstSplit(7_800_000, 18, false)).toEqual({
      cgstPaise: 702_000,
      sgstPaise: 702_000,
      igstPaise: 0,
      totalPaise: 9_204_000,
    });
  });

  it('puts all the tax in IGST between states, the same amount as CGST + SGST', () => {
    const intra = gstSplit(7_800_000, 18, false);
    const inter = gstSplit(7_800_000, 18, true);
    expect(inter).toEqual({
      cgstPaise: 0,
      sgstPaise: 0,
      igstPaise: 1_404_000,
      totalPaise: 9_204_000,
    });
    expect(inter.totalPaise).toBe(intra.totalPaise);
  });

  it('rounds each half to a paisa, half up', () => {
    // 9% of 5 paise = 0.45 -> 0; of 6 paise = 0.54 -> 1; of 50 paise = 4.5 -> 5 (half up).
    expect(gstSplit(5, 18, false).cgstPaise).toBe(0);
    expect(gstSplit(6, 18, false).cgstPaise).toBe(1);
    expect(gstSplit(50, 18, false).cgstPaise).toBe(5);
  });

  it('keeps CGST equal to SGST and the total equal to subtotal + tax, for any amount', () => {
    for (const subtotal of [1, 7, 99, 101, 1_234_567, 2_000_000_000]) {
      for (const inter of [false, true]) {
        const split = gstSplit(subtotal, 18, inter);
        expect(split.cgstPaise).toBe(split.sgstPaise);
        expect(split.totalPaise).toBe(
          subtotal + split.cgstPaise + split.sgstPaise + split.igstPaise,
        );
        // At most 1 paisa away from the full 18% rounded half up.
        const exact = Math.floor((subtotal * 18 + 50) / 100);
        expect(
          Math.abs(split.cgstPaise + split.sgstPaise + split.igstPaise - exact),
        ).toBeLessThanOrEqual(1);
      }
    }
  });
});

describe('GSTIN state codes', () => {
  it('reads the first two digits', () => {
    expect(gstinStateCode('27AAPFU0939F1ZV')).toBe('27');
  });

  it('is inter-state only when the codes differ', () => {
    expect(isInterState('27AAPFU0939F1ZV', '27BBBBB1111B1Z5')).toBe(false);
    expect(isInterState('27AAPFU0939F1ZV', '29BBBBB1111B1Z5')).toBe(true);
  });
});

describe('defaultDueDate', () => {
  it('is the given days after the invoice date, across a month end', () => {
    expect(defaultDueDate('2026-10-13', 30)).toBe('2026-11-12');
    expect(defaultDueDate('2026-12-15', 30)).toBe('2027-01-14');
    expect(defaultDueDate('2026-10-13', 45)).toBe('2026-11-27');
    expect(defaultDueDate('2026-10-13', 1)).toBe('2026-10-14');
  });
});

describe('standingOf', () => {
  const TODAY = '2026-10-13';
  const invoice = (
    over: Partial<Parameters<typeof standingOf>[0]> = {},
  ): Parameters<typeof standingOf>[0] => ({
    status: 'ISSUED',
    dueDate: '2026-11-12',
    totalPaise: 1_000_000,
    settledPaise: 0,
    ...over,
  });

  it('is void for a void invoice, whatever its due date', () => {
    expect(
      standingOf(invoice({ status: 'VOID', dueDate: '2020-01-01' }), TODAY),
    ).toBe('VOID');
  });

  it('is open with nothing paid and the due date ahead', () => {
    expect(standingOf(invoice(), TODAY)).toBe('OPEN');
  });

  it('is overdue the day after the due date, not on it', () => {
    expect(standingOf(invoice({ dueDate: '2026-10-13' }), TODAY)).toBe('OPEN');
    expect(standingOf(invoice({ dueDate: '2026-10-12' }), TODAY)).toBe(
      'OVERDUE',
    );
  });

  it('is part paid when something is settled and the due date is ahead', () => {
    expect(standingOf(invoice({ settledPaise: 1 }), TODAY)).toBe('PART_PAID');
    expect(standingOf(invoice({ settledPaise: 999_999 }), TODAY)).toBe(
      'PART_PAID',
    );
  });

  it('stays overdue when only part of it was paid by the due date', () => {
    expect(
      standingOf(
        invoice({ dueDate: '2026-10-01', settledPaise: 500_000 }),
        TODAY,
      ),
    ).toBe('OVERDUE');
  });

  it('is paid when the payments and the TDS settle the whole total, even past the due date', () => {
    expect(standingOf(invoice({ settledPaise: 1_000_000 }), TODAY)).toBe(
      'PAID',
    );
    expect(
      standingOf(
        invoice({ dueDate: '2026-01-01', settledPaise: 1_000_000 }),
        TODAY,
      ),
    ).toBe('PAID');
  });
});

describe('gstSplit with a pure-agent part (D-1135)', () => {
  it('taxes only the part outside the pure-agent reimbursement and adds the whole subtotal to the total', () => {
    const g = gstSplit(1_000_000, 18, false, 200_000);
    expect(g.cgstPaise).toBe(72_000);
    expect(g.sgstPaise).toBe(72_000);
    expect(g.totalPaise).toBe(1_000_000 + 144_000);
  });

  it('charges no tax when everything is the reimbursement', () => {
    const g = gstSplit(500_000, 18, true, 500_000);
    expect(g.igstPaise).toBe(0);
    expect(g.totalPaise).toBe(500_000);
  });

  it('is the plain split with no exempt part', () => {
    expect(gstSplit(123_457, 18, false, 0)).toEqual(
      gstSplit(123_457, 18, false),
    );
  });
});

describe('gstSplit exempt guard', () => {
  it('rejects an exempt part above the subtotal instead of a negative tax', () => {
    expect(() => gstSplit(100, 18, false, 101)).toThrow(
      'more than the invoice subtotal',
    );
  });
  it('allows exempt equal to the subtotal (no tax)', () => {
    expect(gstSplit(100, 18, false, 100).totalPaise).toBe(100);
  });
});

describe('gstRateFromSetting', () => {
  it.each([
    ['18', 18],
    [' 5 ', 5],
    ['0', 0],
    ['100', 100],
    ['12.5', 12.5],
    [18, 18],
  ])('accepts %s', (raw, out) => {
    expect(gstRateFromSetting(raw)).toBe(out);
  });
  it.each(['', '  ', 'abc', 'NaN', 'Infinity', '-1', '100.1', '101'])(
    'rejects %j with a plain sentence',
    (raw) => {
      expect(() => gstRateFromSetting(raw)).toThrow(
        'GST rate in Settings must be a number from 0 to 100',
      );
    },
  );
});
