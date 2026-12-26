import { describe, expect, it, vi } from 'vitest';
import type { PayoutTermValues } from '@fa/shared';
import { PER_JOINING_RAISABLE } from './incentive-sync.js';
import {
  isReceiptTerm,
  linkedSlabJoiningsWhere,
  loadRecruiterTerms,
  slabJoiningsWhere,
  termHolders,
  termJoiningPrice,
  termKey,
  termReceiptPaise,
} from './incentive-term.js';
import { LINKED_JOINING } from './seat-earner.js';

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

describe('termHolders (T-2317)', () => {
  const rec = { id: 'rec', role: 'RECRUITER' as const, archivedAt: null };
  const lead = { id: 'tl', role: 'TL' as const, archivedAt: null };
  const owner = { ...rec, reportsTo: lead };
  const terms = new Map<string, PayoutTermValues>([
    [termKey('r1', 'rec'), flat],
    [termKey('r1', 'tl'), flat],
  ]);

  it('is the Recruiter and their Team Lead where the job holds a term for each', () => {
    expect(termHolders('r1', owner, terms).map((h) => h.person.id)).toEqual([
      'rec',
      'tl',
    ]);
    expect(
      termHolders('r1', owner, new Map([[termKey('r1', 'tl'), flat]])).map(
        (h) => h.person.id,
      ),
    ).toEqual(['tl']);
  });

  it('is nobody on another job, for an archived person, or when the owner is not a Recruiter', () => {
    expect(termHolders('r2', owner, terms)).toEqual([]);
    expect(
      termHolders(
        'r1',
        { ...owner, archivedAt: new Date(), reportsTo: null },
        terms,
      ),
    ).toEqual([]);
    expect(termHolders('r1', { ...owner, role: 'TL' }, terms)).toEqual([]);
  });
});

describe('slabJoiningsWhere (T-2317, T-2367a)', () => {
  it("counts the joinings the term pass raises for (Joined, outside-period and payable drops) of the person or their team on the job, in the joining's India month", () => {
    expect(slabJoiningsWhere('req', 'rec', '2026-01-31')).toEqual({
      AND: [
        PER_JOINING_RAISABLE,
        {
          submission: {
            requirementId: 'req',
            owner: { OR: [{ id: 'rec' }, { reportsToId: 'rec' }] },
          },
        },
        {
          joiningDate: {
            gte: new Date('2026-01-01T00:00:00.000Z'),
            lt: new Date('2026-02-01T00:00:00.000Z'),
          },
        },
      ],
    });
  });

  it('bounds December by the next year', () => {
    const where = slabJoiningsWhere('req', 'rec', '2026-12-01');
    expect(where.AND).toContainEqual({
      joiningDate: {
        gte: new Date('2026-12-01T00:00:00.000Z'),
        lt: new Date('2027-01-01T00:00:00.000Z'),
      },
    });
  });

  it('counts one seat once: a replaced joining that was paid is kept, a later one of the seat is left out (T-2544a)', () => {
    const plain = slabJoiningsWhere('req', 'rec', '2026-01-31')
      .AND as unknown[];
    expect(
      slabJoiningsWhere('req', 'rec', '2026-01-31', {
        kept: ['a'],
        left: ['c'],
      }).AND,
    ).toEqual([
      { OR: [PER_JOINING_RAISABLE, { id: { in: ['a'] } }] },
      { id: { notIn: ['c'] } },
      ...plain.slice(1),
    ]);
    // The seats of the same person, job and month are asked about.
    expect(linkedSlabJoiningsWhere('req', 'rec', '2026-01-31').AND).toEqual([
      LINKED_JOINING,
      ...plain.slice(1),
    ]);
  });
});
