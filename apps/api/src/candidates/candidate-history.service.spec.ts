import { NotFoundException } from '@nestjs/common';
import type { Role } from '@fa/shared';
import { describe, expect, it, vi } from 'vitest';
import { candidateScope, stageChangeScope } from '../common/data-scope.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import {
  CandidateHistoryService,
  approvedRequestFor,
  newestFirst,
} from './candidate-history.service.js';
import { NO_CANDIDATE } from './candidate-visible.js';

const NOON = new Date('2026-11-01T12:00:00.000Z');
const at = (ms: number) => new Date(NOON.getTime() + ms);

const approved = (overrides: { changedById?: string; at?: Date } = {}) => ({
  submissionId: 's1',
  fromStage: 'SCREENING' as const,
  toStage: 'SELECTED' as const,
  createdAt: at(-3_600_000),
  requestedBy: {
    agencyId: '00000000-0000-4000-8000-000000000001',
    id: 'rec',
    name: 'Deepa',
    role: 'RECRUITER' as const,
  },
  statusChanges: [
    {
      changedById: overrides.changedById ?? 'tl',
      createdAt: overrides.at ?? NOON,
    },
  ],
});

const move = {
  submissionId: 's1',
  fromStage: 'SCREENING' as const,
  toStage: 'SELECTED' as const,
  changedById: 'tl',
  createdAt: at(5),
};

describe('approvedRequestFor', () => {
  it('finds the request approved in the same moment by the same person for the same move', () => {
    const request = approved();
    expect(approvedRequestFor(move, [request])).toBe(request);
  });

  it('is null for a move made directly', () => {
    expect(approvedRequestFor(move, [])).toBeNull();
  });

  it('does not match another submission, other stages or another approver', () => {
    expect(
      approvedRequestFor({ ...move, submissionId: 's2' }, [approved()]),
    ).toBeNull();
    expect(
      approvedRequestFor({ ...move, toStage: 'DROPPED' }, [approved()]),
    ).toBeNull();
    expect(
      approvedRequestFor({ ...move, fromStage: null }, [approved()]),
    ).toBeNull();
    expect(
      approvedRequestFor({ ...move, changedById: 'boss' }, [approved()]),
    ).toBeNull();
  });

  it('does not match an approval from long before or after the move', () => {
    expect(
      approvedRequestFor(move, [approved({ at: at(-120_000) })]),
    ).toBeNull();
    expect(
      approvedRequestFor(move, [approved({ at: at(120_000) })]),
    ).toBeNull();
  });

  it('ignores a request with no approval row', () => {
    expect(
      approvedRequestFor(move, [{ ...approved(), statusChanges: [] }]),
    ).toBeNull();
  });
});

const AGENCY = '00000000-0000-4000-8000-000000000001';
const CAND = '3e5b8c4d-6f70-4b92-9cde-4f5a6b7c8d9e';
const person = (id: string) => ({
  id,
  name: `Deepa ${id}`,
  role: 'RECRUITER' as const,
  agencyId: AGENCY,
});
const caller = (role: Role) => ({
  id: 'me',
  role,
  reportsToId: null,
  agencyId: AGENCY,
});

const stageRow = (id: string, ms: number) => ({
  id,
  submissionId: 'sub-1',
  fromStage: 'INTERESTED' as const,
  toStage: 'SCREENING' as const,
  fromStatus: null,
  toStatus: null,
  note: null,
  createdAt: at(ms),
  changedBy: person('tl'),
  submission: {
    requirement: {
      id: 'req-1',
      code: 3,
      title: 'Driver',
      client: { id: 'cli-1', name: 'Acme' },
    },
  },
});

const ownerRow = (id: string, ms: number) => ({
  id,
  createdAt: at(ms),
  fromOwner: person('a'),
  toOwner: person('b'),
  changedBy: person('boss'),
});

function setup(opts: {
  visible?: boolean;
  stages?: ReturnType<typeof stageRow>[];
  owners?: ReturnType<typeof ownerRow>[];
  stageTotal?: number;
  ownerTotal?: number;
}) {
  const stages = opts.stages ?? [];
  const owners = opts.owners ?? [];
  const prisma = {
    candidate: {
      findFirst: vi
        .fn()
        .mockResolvedValue(opts.visible === false ? null : { id: CAND }),
    },
    submissionStageChange: {
      findMany: vi.fn().mockResolvedValue(stages),
      count: vi.fn().mockResolvedValue(opts.stageTotal ?? stages.length),
    },
    candidateOwnerChange: {
      findMany: vi.fn().mockResolvedValue(owners),
      count: vi.fn().mockResolvedValue(opts.ownerTotal ?? owners.length),
    },
    stageChangeRequest: { findMany: vi.fn().mockResolvedValue([]) },
    $transaction: vi.fn((ops: Promise<unknown>[]) => Promise.all(ops)),
  };
  const service = new CandidateHistoryService(
    prisma as unknown as PrismaService,
  );
  return { prisma, service };
}

describe('newestFirst', () => {
  it('puts the later row first, and breaks a tie on id descending', () => {
    const rows = [
      { id: 'a', createdAt: at(0) },
      { id: 'c', createdAt: at(10) },
      { id: 'b', createdAt: at(0) },
    ];
    expect([...rows].sort(newestFirst).map((r) => r.id)).toEqual([
      'c',
      'b',
      'a',
    ]);
    expect(newestFirst(rows[0], rows[0])).toBe(0);
  });
});

describe('CandidateHistoryService.list', () => {
  const query = (page = 1, pageSize = 20) => ({ page, pageSize });

  it('merges reassigns with stage moves newest first and counts both sources', async () => {
    const { service } = setup({
      stages: [stageRow('s2', 300), stageRow('s1', 100)],
      owners: [ownerRow('o2', 400), ownerRow('o1', 200)],
    });
    const page = await service.list(caller('BOSS'), CAND, query());
    expect(page.items.map((i) => [i.id, i.type])).toEqual([
      ['o2', 'REASSIGN'],
      ['s2', 'STAGE'],
      ['o1', 'REASSIGN'],
      ['s1', 'STAGE'],
    ]);
    expect(page.total).toBe(4);
    expect(page.page).toBe(1);
    expect(page.pageSize).toBe(20);
  });

  it('maps a reassign row with who, from, to and when, and nulls the stage fields', async () => {
    const { service } = setup({ owners: [ownerRow('o1', 0)] });
    const [item] = (await service.list(caller('RECRUITER'), CAND, query()))
      .items;
    expect(item).toEqual({
      id: 'o1',
      type: 'REASSIGN',
      submissionId: null,
      requirement: null,
      fromStage: null,
      toStage: null,
      fromStatus: null,
      toStatus: null,
      note: null,
      changedBy: person('boss'),
      createdAt: NOON.toISOString(),
      approvedRequest: null,
      fromOwner: person('a'),
      toOwner: person('b'),
    });
  });

  it('keeps a stage row as before with the type and empty owner fields', async () => {
    const { service } = setup({ stages: [stageRow('s1', 0)] });
    const [item] = (await service.list(caller('TL'), CAND, query())).items;
    expect(item).toMatchObject({
      id: 's1',
      type: 'STAGE',
      submissionId: 'sub-1',
      requirement: { id: 'req-1', code: 3 },
      toStage: 'SCREENING',
      approvedRequest: null,
      fromOwner: null,
      toOwner: null,
    });
  });

  it('reads the top page * pageSize of each source and cuts the asked page out of the merge', async () => {
    const { prisma, service } = setup({
      stages: [stageRow('s3', 60), stageRow('s2', 40), stageRow('s1', 20)],
      owners: [ownerRow('o3', 50), ownerRow('o2', 30), ownerRow('o1', 10)],
      stageTotal: 3,
      ownerTotal: 3,
    });
    const page = await service.list(caller('BOSS'), CAND, query(2, 2));
    expect(page.items.map((i) => i.id)).toEqual(['s2', 'o2']);
    expect(page.total).toBe(6);
    expect(prisma.submissionStageChange.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ take: 4 }),
    );
    expect(prisma.candidateOwnerChange.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ take: 4 }),
    );
  });

  it('returns an empty page past the end, with the full total', async () => {
    const { prisma, service } = setup({
      stages: [stageRow('s1', 0)],
      owners: [ownerRow('o1', 5)],
    });
    const page = await service.list(caller('BOSS'), CAND, query(3, 20));
    expect(page.items).toEqual([]);
    expect(page.total).toBe(2);
    expect(prisma.stageChangeRequest.findMany).not.toHaveBeenCalled();
  });

  it('returns an empty page for a candidate with no history', async () => {
    const { service } = setup({});
    const page = await service.list(caller('BOSS'), CAND, query());
    expect(page).toEqual({ items: [], total: 0, page: 1, pageSize: 20 });
  });

  it('limits reassigns to the candidate and the caller agency, and stage moves to the stage scope', async () => {
    const { prisma, service } = setup({});
    const who = caller('RECRUITER');
    await service.list(who, CAND, query());
    expect(prisma.candidateOwnerChange.findMany).toHaveBeenCalledWith({
      where: { candidateId: CAND, agencyId: AGENCY },
      select: expect.any(Object) as unknown,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: 20,
    });
    expect(prisma.candidateOwnerChange.count).toHaveBeenCalledWith({
      where: { candidateId: CAND, agencyId: AGENCY },
    });
    expect(prisma.submissionStageChange.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          AND: [stageChangeScope(who), { submission: { candidateId: CAND } }],
        },
      }),
    );
  });

  it('looks up approvals only for the stage rows on the page', async () => {
    const { prisma, service } = setup({
      stages: [stageRow('s1', 0)],
      owners: [ownerRow('o1', 10)],
    });
    await service.list(caller('BOSS'), CAND, query(1, 1));
    expect(prisma.stageChangeRequest.findMany).not.toHaveBeenCalled();
    await service.list(caller('BOSS'), CAND, query(2, 1));
    expect(prisma.stageChangeRequest.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { status: 'APPROVED', submissionId: { in: ['sub-1'] } },
      }),
    );
  });

  it.each<Role>(['BOSS', 'MANAGER', 'TL', 'RECRUITER'])(
    'answers 404 for a %s outside the candidate scope before any history is read',
    async (role) => {
      const { prisma, service } = setup({
        visible: false,
        owners: [ownerRow('o1', 0)],
      });
      const who = caller(role);
      await expect(service.list(who, CAND, query())).rejects.toThrow(
        new NotFoundException(NO_CANDIDATE),
      );
      expect(prisma.candidate.findFirst).toHaveBeenCalledWith({
        where: { AND: [{ id: CAND }, candidateScope(who), {}] },
        select: { id: true },
      });
      expect(prisma.candidateOwnerChange.findMany).not.toHaveBeenCalled();
      expect(prisma.submissionStageChange.findMany).not.toHaveBeenCalled();
    },
  );
});
