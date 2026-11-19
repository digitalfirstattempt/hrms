import { describe, expect, it, vi } from 'vitest';
import type { SessionUser } from '../auth/dto/session-user.response.js';
import {
  reachedStage,
  SELECTED_STAGES,
  SHORTLISTED_STAGES,
} from '../common/conversion-stages.js';
import { JOINED_SUBMISSION } from '../common/joined-joining.js';
import { LIVE_SUBMISSION } from '../common/live-submission.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import {
  RECRUITER_CONVERSION_MAX,
  RecruiterConversionService,
} from './recruiter-conversion.service.js';

const ME = '6f1c2a4e-0b7d-4c1e-9a55-2d3f4b5c6d7e';
const AGENCY = '00000000-0000-4000-8000-000000000001';
const manager = {
  id: ME,
  role: 'MANAGER',
  reportsToId: null,
  agencyId: AGENCY,
} as Pick<SessionUser, 'id' | 'role' | 'reportsToId' | 'agencyId'>;

type GroupRow = { ownerId: string; _count: { _all: number } };

function setup(people: { id: string; name: string }[], groups: GroupRow[][]) {
  const groupBy = vi.fn();
  for (const g of groups) groupBy.mockResolvedValueOnce(g);
  const db = {
    user: { findMany: vi.fn().mockResolvedValue(people) },
    submission: { groupBy },
  };
  const prisma = {
    $transaction: vi.fn((fn: (tx: typeof db) => unknown) => fn(db)),
  };
  return {
    db,
    service: new RecruiterConversionService(prisma as unknown as PrismaService),
  };
}

const row = (ownerId: string, n: number): GroupRow => ({
  ownerId,
  _count: { _all: n },
});

describe('RecruiterConversionService (T-2152)', () => {
  it('returns nothing and counts nothing when no recruiter is in scope', async () => {
    const { service, db } = setup([], []);
    expect(await service.get(manager)).toEqual({ items: [], truncated: false });
    expect(db.submission.groupBy).not.toHaveBeenCalled();
  });

  it('reads active recruiters in the people scope or working the scope, by name, one past the cap', async () => {
    const { service, db } = setup([], []);
    await service.get(manager);
    const args = db.user.findMany.mock.calls[0][0];
    expect(args.take).toBe(RECRUITER_CONVERSION_MAX + 1);
    expect(args.where.AND).toContainEqual({
      role: 'RECRUITER',
      archivedAt: null,
    });
    expect(JSON.stringify(args.where)).toContain(ME);
    // Recruiters under someone else count when they own a live submission on the caller's clients (D-2452).
    const [, { OR }] = args.where.AND;
    expect(OR).toHaveLength(2);
    expect(OR[1].ownedSubmissions.some.AND).toContainEqual(LIVE_SUBMISSION);
  });

  it('counts submitted, shortlisted, selected and joined per recruiter, zero when absent', async () => {
    const { service, db } = setup(
      [
        { id: 'r1', name: 'Deepa' },
        { id: 'r2', name: 'Deepa K' },
      ],
      [[row('r1', 5)], [row('r1', 3)], [row('r1', 2)], [row('r1', 1)]],
    );
    const res = await service.get(manager);
    expect(res).toEqual({
      items: [
        {
          recruiterId: 'r1',
          name: 'Deepa',
          submitted: 5,
          shortlisted: 3,
          selected: 2,
          joined: 1,
        },
        {
          recruiterId: 'r2',
          name: 'Deepa K',
          submitted: 0,
          shortlisted: 0,
          selected: 0,
          joined: 0,
        },
      ],
      truncated: false,
    });
    const steps = db.submission.groupBy.mock.calls.map((c) => c[0].where.AND);
    for (const [base] of steps) {
      expect(base.AND[0].AND).toContainEqual(LIVE_SUBMISSION);
      expect(base.AND).toContainEqual({ ownerId: { in: ['r1', 'r2'] } });
      // The manager's own submission scope is part of every count.
      expect(JSON.stringify(base)).toContain(ME);
    }
    expect(steps.map(([, step]) => step)).toEqual([
      {},
      reachedStage(SHORTLISTED_STAGES),
      reachedStage(SELECTED_STAGES),
      JOINED_SUBMISSION,
    ]);
  });

  it('cuts the list at the cap and says so', async () => {
    const people = Array.from(
      { length: RECRUITER_CONVERSION_MAX + 1 },
      (_, i) => ({
        id: `r${i}`,
        name: `Deepa ${i}`,
      }),
    );
    const { service } = setup(people, [[], [], [], []]);
    const res = await service.get(manager);
    expect(res.items).toHaveLength(RECRUITER_CONVERSION_MAX);
    expect(res.truncated).toBe(true);
  });
});

describe('reachedStage', () => {
  it('matches the stage now or any move into one of the stages', () => {
    expect(reachedStage(['SELECTED', 'JOINED'])).toEqual({
      OR: [
        { stage: { in: ['SELECTED', 'JOINED'] } },
        { stageChanges: { some: { toStage: { in: ['SELECTED', 'JOINED'] } } } },
      ],
    });
  });
});
