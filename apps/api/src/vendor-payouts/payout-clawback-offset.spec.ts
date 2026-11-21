import { describe, expect, it } from 'vitest';
import {
  offsetAmountPaise,
  offsetRoomPaise,
  openClawbackPaise,
  remainingClawbackPaise,
} from './payout-clawback-offset.js';

describe('claw-back offset money', () => {
  it('works out what is left after the steps taken', () => {
    expect(remainingClawbackPaise(1_000_000, [])).toBe(1_000_000);
    expect(
      remainingClawbackPaise(1_000_000, [
        { offsetPaise: 400_000 },
        { offsetPaise: 100_000 },
      ]),
    ).toBe(500_000);
    expect(
      remainingClawbackPaise(1_000_000, [{ offsetPaise: 1_000_000 }]),
    ).toBe(0);
    expect(remainingClawbackPaise(null, [])).toBe(0);
  });

  it('shows no open claw-back once recovered', () => {
    const base = { clawbackPaise: 900, offsets: [{ offsetPaise: 300 }] };
    expect(openClawbackPaise({ ...base, recoveredAt: null })).toBe(600);
    expect(openClawbackPaise({ ...base, recoveredAt: new Date() })).toBe(0);
  });

  it('leaves a payout owing one paisa more than it has paid', () => {
    expect(
      offsetRoomPaise({
        amountPaise: 500_000,
        adjustmentPaise: 0,
        paidPaise: 0,
      }),
    ).toBe(499_999);
    expect(
      offsetRoomPaise({
        amountPaise: 500_000,
        adjustmentPaise: -100_000,
        paidPaise: 150_000,
      }),
    ).toBe(249_999);
    expect(
      offsetRoomPaise({ amountPaise: 100, adjustmentPaise: 0, paidPaise: 100 }),
    ).toBe(0);
    expect(
      offsetRoomPaise({ amountPaise: 100, adjustmentPaise: 0, paidPaise: 99 }),
    ).toBe(0);
  });

  it('takes the smaller of what is left and what fits', () => {
    expect(offsetAmountPaise(300_000, 499_999)).toBe(300_000);
    expect(offsetAmountPaise(900_000, 499_999)).toBe(499_999);
    expect(offsetAmountPaise(900_000, 0)).toBe(0);
    const room = offsetRoomPaise({
      amountPaise: 700_000,
      adjustmentPaise: 0,
      paidPaise: 200_000,
    });
    expect(700_000 - 200_000 - offsetAmountPaise(10_000_000, room)).toBe(1);
  });
});
