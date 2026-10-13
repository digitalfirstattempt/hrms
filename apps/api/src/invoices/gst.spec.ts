import {
  defaultDueDate,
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
  it('is 30 days after the invoice date, across a month end', () => {
    expect(defaultDueDate('2026-10-13')).toBe('2026-11-12');
    expect(defaultDueDate('2026-12-15')).toBe('2027-01-14');
  });
});

describe('standingOf', () => {
  it('is void for a void invoice, whatever its due date', () => {
    expect(
      standingOf({ status: 'VOID', dueDate: '2020-01-01' }, '2026-10-13'),
    ).toBe('VOID');
  });

  it('is overdue the day after the due date, not on it', () => {
    expect(
      standingOf({ status: 'ISSUED', dueDate: '2026-10-13' }, '2026-10-13'),
    ).toBe('OPEN');
    expect(
      standingOf({ status: 'ISSUED', dueDate: '2026-10-12' }, '2026-10-13'),
    ).toBe('OVERDUE');
  });
});
