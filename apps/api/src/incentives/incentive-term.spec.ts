import { describe, expect, it, vi } from 'vitest';
import type { PayoutTermValues } from '@fa/shared';
import {
  isReceiptTerm,
  loadRecruiterTerms,
  termJoiningPrice,
  termKey,
  termReceiptPaise,
} from './incentive-term.js';

const flat: PayoutTermValues = {
  kind: 'FLAT_PER_JOINING',
  amountPaise: 300_000,
  basisPoints: null,
  slabs: null,
};
const slab: PayoutTermValues = {
  kind: 'CLOSURE_SLAB',
  amountPaise: null,
  basisPoints: null,
  slabs: [
    { fromJoinings: 1, amountPaise: 100_000 },
    { fromJoinings: 3, amountPaise: 150_000 },
  ],
};
const percent: PayoutTermValues = {
  kind: 'PERCENT_OF_REVENUE',
  amountPaise: null,
  basisPoints: 500,
  slabs: null,
};

describe('termJoiningPrice (T-2307)', () => {
  it('prices a flat term per joining', () => {
    expect(termJoiningPrice(flat, 1)).toEqual({
      ratePaise: 300_000,
      amountPaise: 300_000,
    });
  });

  it("prices a closure slab at the tier the person's month reaches, per joining", () => {
    expect(termJoiningPrice(slab, 1)?.ratePaise).toBe(100_000);
    expect(termJoiningPrice(slab, 2)?.ratePaise).toBe(100_000);
    expect(termJoiningPrice(slab, 3)?.ratePaise).toBe(150_000);
  });

  it('is null below the first tier, and for a percent term (raised on receipts)', () => {
    expect(
      termJoiningPrice(
        { ...slab, slabs: [{ fromJoinings: 2, amountPaise: 1 }] },
        1,
      ),
    ).toBeNull();
    expect(termJoiningPrice(percent, 1)).toBeNull();
  });
});

describe('termReceiptPaise (T-2307)', () => {
  it('is the basis points of the client money received', () => {
    expect(termReceiptPaise(percent, 1_000_000)).toBe(50_000);
    expect(termReceiptPaise(percent, 0)).toBe(0);
  });

  it('is 0 for the per-joining kinds', () => {
    expect(termReceiptPaise(flat, 1_000_000)).toBe(0);
    expect(isReceiptTerm(percent)).toBe(true);
    expect(isReceiptTerm(flat)).toBe(false);
    expect(isReceiptTerm(undefined)).toBe(false);
  });
});

describe('loadRecruiterTerms', () => {
  it('keys the job terms of the people by job and person, and skips vendor terms', async () => {
    const findMany = vi.fn().mockResolvedValue([
      {
        requirementId: 'r1',
        userId: 'u1',
        kind: 'CLOSURE_SLAB',
        amountPaise: null,
        basisPoints: null,
        slabs: [{ fromJoinings: 1, amountPaise: 5 }],
      },
      {
        requirementId: 'r1',
        userId: null,
        kind: 'FLAT_PER_JOINING',
        amountPaise: 9,
        basisPoints: null,
        slabs: null,
      },
    ]);
    const terms = await loadRecruiterTerms(
      { requirementPayoutTerm: { findMany } } as never,
      [{ requirementId: 'r1', userIds: ['u1', 'u2'] }],
    );
    expect(terms.size).toBe(1);
    expect(terms.get(termKey('r1', 'u1'))?.slabs).toEqual([
      { fromJoinings: 1, amountPaise: 5 },
    ]);
    expect(terms.get(termKey('r1', 'u2'))).toBeUndefined();
  });

  it('reads nothing for no joinings', async () => {
    const findMany = vi.fn();
    await loadRecruiterTerms(
      { requirementPayoutTerm: { findMany } } as never,
      [],
    );
    expect(findMany).not.toHaveBeenCalled();
  });
});
