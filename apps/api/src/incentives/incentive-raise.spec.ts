import { describe, expect, it, vi } from 'vitest';
import type { FeeRevisionsService } from '../clients/fee-revisions.service.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import {
  IncentiveRaiseService,
  creatorCovers,
  recipientOf,
} from './incentive-raise.service.js';

const tl = {
  agencyId: '00000000-0000-4000-8000-000000000001',
  id: 'tl',
  role: 'TL' as const,
  archivedAt: null,
  reportsToId: 'manager',
};
const recruiter = (
  over: Partial<{ role: 'RECRUITER' | 'TL'; archivedAt: Date | null }> = {},
) => ({
  agencyId: '00000000-0000-4000-8000-000000000001',
  id: 'rec',
  role: 'RECRUITER' as const,
  archivedAt: null,
  reportsToId: 'tl',
  reportsTo: tl,
  ...over,
});

describe('recipientOf', () => {
  it('is the submission owner for a Recruiter rule', () => {
    expect(recipientOf('RECRUITER', recruiter())?.id).toBe('rec');
  });

  it("is the owner's Team Lead for a TL rule", () => {
    expect(recipientOf('TL', recruiter())?.id).toBe('tl');
  });

  it('is nobody when the owner is not a Recruiter', () => {
    const owner = recruiter({ role: 'TL' });
    expect(recipientOf('RECRUITER', owner)).toBeNull();
    expect(recipientOf('TL', owner)).toBeNull();
  });

  it('is nobody for an archived person, or a Recruiter with no Team Lead', () => {
    expect(
      recipientOf('RECRUITER', recruiter({ archivedAt: new Date() })),
    ).toBeNull();
    expect(
      recipientOf('TL', {
        ...recruiter(),
        reportsTo: { ...tl, role: 'MANAGER' as never },
      }),
    ).toBeNull();
    expect(recipientOf('TL', { ...recruiter(), reportsTo: null })).toBeNull();
  });
});

describe('creatorCovers', () => {
  const owner = {
    agencyId: '00000000-0000-4000-8000-000000000001',
    id: 'boss',
    role: 'BOSS' as const,
    archivedAt: null,
  };
  const manager = {
    agencyId: '00000000-0000-4000-8000-000000000001',
    id: 'manager',
    role: 'MANAGER' as const,
    archivedAt: null,
  };

  it("covers everyone for the Owner's rule", () => {
    const person = recipientOf('RECRUITER', recruiter());
    expect(person && creatorCovers(owner, person)).toBe(true);
  });

  it("covers a Manager's own chain: reports and reports of reports", () => {
    const recruiterPerson = recipientOf('RECRUITER', recruiter());
    const tlPerson = recipientOf('TL', recruiter());
    expect(recruiterPerson && creatorCovers(manager, recruiterPerson)).toBe(
      true,
    );
    expect(tlPerson && creatorCovers(manager, tlPerson)).toBe(true);
  });

  it("does not cover another Manager's people, or anyone for an archived or non-manager creator", () => {
    const person = recipientOf('RECRUITER', recruiter());
    if (!person) throw new Error('expected a recipient');
    expect(creatorCovers({ ...manager, id: 'other' }, person)).toBe(false);
    expect(creatorCovers({ ...manager, archivedAt: new Date() }, person)).toBe(
      false,
    );
    expect(
      creatorCovers(
        {
          id: 'x',
          role: 'TL',
          archivedAt: null,
        },
        person,
      ),
    ).toBe(false);
  });
});

describe('IncentiveRaiseService fee', () => {
  it('prices a percent rule on the fee in force today, not the client column (T-895, D-337)', async () => {
    const created = vi.fn().mockResolvedValue([]);
    const joiningDate = new Date('2026-01-05T00:00:00.000Z');
    const prisma = {
      incentiveRule: {
        findMany: vi.fn().mockResolvedValue([
          {
            id: 'rule',
            name: 'Deepa rule',
            roleScope: 'RECRUITER',
            kind: 'PERCENT_OF_FEE',
            amountPaise: null,
            basisPoints: 1000,
            clientId: null,
            activeFrom: new Date('2026-01-01T00:00:00.000Z'),
            createdBy: {
              agencyId: '00000000-0000-4000-8000-000000000001',
              id: 'boss',
              role: 'BOSS',
              archivedAt: null,
            },
            slabs: [],
          },
        ]),
      },
      joining: {
        findMany: vi.fn().mockResolvedValue([
          {
            id: 'joining',
            joiningDate,
            submission: {
              owner: { ...recruiter(), reportsTo: tl },
              requirement: {
                feePaise: null,
                // The column still holds the old fee.
                client: { id: 'client', feePaise: 3_600_000, billingDays: 0 },
              },
            },
          },
        ]),
      },
      $transaction: (fn: (tx: unknown) => unknown) =>
        fn({
          incentive: { createManyAndReturn: created },
          incentiveEvent: { createMany: vi.fn() },
        }),
    };
    const revisions = {
      applyInForce: (clients: { feePaise: number | null }[]) => {
        for (const c of clients) c.feePaise = 5_000_000;
        return Promise.resolve();
      },
    } as unknown as FeeRevisionsService;
    await new IncentiveRaiseService(
      prisma as unknown as PrismaService,
      revisions,
    ).raise(new Date('2026-11-05T06:00:00.000Z'));
    expect(created).toHaveBeenCalledOnce();
    const [{ data }] = created.mock.calls[0] as [
      { data: { feePaise: number; amountPaise: number }[] },
    ];
    expect(data[0]).toMatchObject({
      feePaise: 5_000_000,
      amountPaise: 500_000,
    });
  });
});
