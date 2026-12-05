import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import type { Role } from '@fa/shared';
import { ROLES_KEY } from '../auth/roles.decorator.js';
import { candidateScope, candidateWriteScope } from '../common/data-scope.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { CandidateReassignController } from './candidate-reassign.controller.js';
import {
  CandidateReassignService,
  OWNER_MOVED,
  reassignedMessage,
  SAME_OWNER,
  TARGET_INVALID,
  reassignCandidateScope,
  reassignTargetScope,
} from './candidate-reassign.service.js';
import { NO_CANDIDATE } from './candidate-visible.js';
import type { ReassignOptionsQuery } from './dto/reassign-candidate.dto.js';

const { notify } = vi.hoisted(() => ({ notify: vi.fn() }));
vi.mock('../common/create-notifications.js', async (original) => ({
  ...(await original<typeof import('../common/create-notifications.js')>()),
  createNotifications: notify,
}));

const AGENCY = '00000000-0000-4000-8000-000000000001';
const ME = '6f1c2a4e-0b7d-4c1e-9a55-2d3f4b5c6d7e';
const CAND = '3e5b8c4d-6f70-4b92-9cde-4f5a6b7c8d9e';
const FROM = '0b2e7d1a-3c4f-4a5b-8c6d-7e8f9a0b1c2d';
const TO = '9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d';

const as = (role: Role) => ({
  id: ME,
  name: 'Deepa Boss',
  role,
  reportsToId: null,
  agencyId: AGENCY,
});

function setup(opts: {
  candidate?: { id: string; ownerId: string } | null;
  target?: { id: string } | null;
  locked?: { ownerId: string; archivedAt: Date | null } | null;
}) {
  notify.mockReset().mockResolvedValue(1);
  const candidate =
    opts.candidate === undefined
      ? { id: CAND, ownerId: FROM, name: 'Deepa Rao', code: 42 }
      : opts.candidate;
  const target = opts.target === undefined ? { id: TO } : opts.target;
  const locked =
    opts.locked === undefined
      ? { ownerId: FROM, archivedAt: null }
      : opts.locked;
  const tx = {
    $queryRaw: vi.fn().mockResolvedValue(locked ? [locked] : []),
    candidate: {
      update: vi.fn().mockResolvedValue({
        id: CAND,
        code: 7,
        owner: { id: TO, name: 'Deepa' },
      }),
    },
    candidateOwnerChange: { create: vi.fn().mockResolvedValue({}) },
  };
  const prisma = {
    candidate: { findFirst: vi.fn().mockResolvedValue(candidate) },
    user: {
      findFirst: vi.fn().mockResolvedValue(target),
      findMany: vi.fn().mockResolvedValue([]),
      count: vi.fn().mockResolvedValue(0),
    },
    $transaction: vi.fn((arg: unknown) =>
      typeof arg === 'function'
        ? (arg as (t: typeof tx) => Promise<unknown>)(tx)
        : Promise.all(arg as Promise<unknown>[]),
    ),
  };
  const service = new CandidateReassignService(
    prisma as unknown as PrismaService,
  );
  return { prisma, tx, service };
}

async function rejection(p: Promise<unknown>): Promise<unknown> {
  try {
    await p;
  } catch (error) {
    return error;
  }
  throw new Error('expected a rejection');
}

describe('CandidateReassignController', () => {
  it('is for the Owner and Managers only, and no route widens that', () => {
    expect(Reflect.getMetadata(ROLES_KEY, CandidateReassignController)).toEqual(
      ['BOSS', 'MANAGER'],
    );
    for (const name of ['reassign', 'options'] as const) {
      expect(
        Reflect.getMetadata(
          ROLES_KEY,
          CandidateReassignController.prototype[name],
        ),
        name,
      ).toBeUndefined();
    }
  });
});

describe('reassignCandidateScope', () => {
  it('gives the Owner every candidate of the agency', () => {
    expect(reassignCandidateScope(as('BOSS'))).toEqual({ agencyId: AGENCY });
  });

  it('holds a Manager to the candidates they may read and edit, inside the agency', () => {
    expect(reassignCandidateScope(as('MANAGER'))).toEqual({
      AND: [
        { agencyId: AGENCY },
        {
          OR: [
            { ownerId: ME },
            { submissions: { some: expect.any(Object) as unknown } },
          ],
        },
      ],
    });
  });

  it('never reaches a Manager past their read scope (no line-owner or vendor term)', () => {
    const caller = as('MANAGER');
    const scope = reassignCandidateScope(caller);
    expect(scope).toEqual({
      AND: [{ agencyId: AGENCY }, candidateWriteScope(caller)],
    });
    // Every term of the reassign scope is also a term of the Manager's read scope.
    const readTerms = (candidateScope(caller) as { OR: unknown[] }).OR;
    const writeTerms = (candidateWriteScope(caller) as { OR: unknown[] }).OR;
    for (const term of writeTerms) expect(readTerms).toContainEqual(term);
    expect(JSON.stringify(scope)).not.toContain('"owner"');
    expect(JSON.stringify(scope)).not.toContain('"vendor"');
  });

  it.each<Role>(['TL', 'RECRUITER', 'ACCOUNTS'])('refuses a %s', (role) => {
    expect(() => reassignCandidateScope(as(role))).toThrow(ForbiddenException);
  });
});

describe('reassignTargetScope', () => {
  it('lets the Owner pick any active Manager, TL or Recruiter of the agency', () => {
    expect(reassignTargetScope(as('BOSS'))).toEqual({
      AND: [
        { agencyId: AGENCY },
        { archivedAt: null },
        { role: { in: ['MANAGER', 'TL', 'RECRUITER'] } },
      ],
    });
  });

  it('lets a Manager pick themselves or an active TL or Recruiter in their line', () => {
    expect(reassignTargetScope(as('MANAGER'))).toEqual({
      AND: [
        { agencyId: AGENCY },
        { archivedAt: null },
        {
          OR: [
            { id: ME },
            {
              role: { in: ['TL', 'RECRUITER'] },
              OR: [{ reportsToId: ME }, { reportsTo: { reportsToId: ME } }],
            },
          ],
        },
      ],
    });
  });

  it.each<Role>(['TL', 'RECRUITER', 'ACCOUNTS'])('refuses a %s', (role) => {
    expect(() => reassignTargetScope(as(role))).toThrow(ForbiddenException);
  });
});

describe('CandidateReassignService.reassign', () => {
  it.each<Role>(['BOSS', 'MANAGER'])(
    'lets a %s hand an in-scope candidate on, and logs it in the same transaction',
    async (role) => {
      const { prisma, tx, service } = setup({});
      const caller = as(role);
      await expect(
        service.reassign(caller, CAND, { ownerId: TO }),
      ).resolves.toEqual({
        id: CAND,
        code: 7,
        owner: { id: TO, name: 'Deepa' },
      });

      expect(prisma.candidate.findFirst).toHaveBeenCalledWith({
        where: {
          AND: [
            { id: CAND },
            reassignCandidateScope(caller),
            { archivedAt: null },
          ],
        },
        select: { id: true, ownerId: true, name: true, code: true },
      });
      expect(prisma.user.findFirst).toHaveBeenCalledWith({
        where: { AND: [{ id: TO }, reassignTargetScope(caller)] },
        select: { id: true },
      });
      expect(tx.$queryRaw).toHaveBeenCalledTimes(1);
      expect(tx.candidate.update).toHaveBeenCalledWith({
        where: { id: CAND },
        data: { ownerId: TO },
        select: {
          id: true,
          code: true,
          owner: { select: { id: true, name: true } },
        },
      });
      expect(tx.candidateOwnerChange.create).toHaveBeenCalledWith({
        data: {
          agencyId: AGENCY,
          candidateId: CAND,
          fromOwnerId: FROM,
          toOwnerId: TO,
          changedById: ME,
        },
      });
      // One in-app notice to the new owner, written with the transaction client.
      expect(notify).toHaveBeenCalledTimes(1);
      expect(notify).toHaveBeenCalledWith(tx, [
        {
          userId: TO,
          kind: 'CANDIDATE_REASSIGNED',
          message: 'Deepa Boss reassigned Deepa Rao (CAND-0042) to you.',
        },
      ]);
    },
  );

  it('writes the notice after the log row, inside the transaction', async () => {
    const { tx, service } = setup({});
    await service.reassign(as('BOSS'), CAND, { ownerId: TO });
    expect(
      tx.candidateOwnerChange.create.mock.invocationCallOrder[0],
    ).toBeLessThan(notify.mock.invocationCallOrder[0]);
  });

  it('fails the whole reassign when the notice cannot be written', async () => {
    const { service } = setup({});
    notify.mockRejectedValue(new Error('db down'));
    await expect(
      service.reassign(as('BOSS'), CAND, { ownerId: TO }),
    ).rejects.toThrow('db down');
  });

  it('lets a Manager take the candidate themselves', async () => {
    const { tx, service } = setup({ target: { id: ME } });
    tx.candidate.update.mockResolvedValue({
      id: CAND,
      code: 7,
      owner: { id: ME, name: 'Deepa' },
    });
    await service.reassign(as('MANAGER'), CAND, { ownerId: ME });
    expect(tx.candidateOwnerChange.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        toOwnerId: ME,
        changedById: ME,
      }) as unknown,
    });
    // Nobody is told when the caller takes the candidate themselves.
    expect(notify).not.toHaveBeenCalled();
  });

  it.each<Role>(['TL', 'RECRUITER', 'ACCOUNTS'])(
    'refuses a %s with 403 and reads nothing',
    async (role) => {
      const { prisma, tx, service } = setup({});
      await expect(
        service.reassign(as(role), CAND, { ownerId: TO }),
      ).rejects.toBeInstanceOf(ForbiddenException);
      expect(prisma.candidate.findFirst).not.toHaveBeenCalled();
      expect(tx.candidate.update).not.toHaveBeenCalled();
      expect(notify).not.toHaveBeenCalled();
    },
  );

  it('answers 404 for a candidate outside the scope, missing or archived', async () => {
    const { prisma, tx, service } = setup({ candidate: null });
    const error = await rejection(
      service.reassign(as('MANAGER'), CAND, { ownerId: TO }),
    );
    expect(error).toBeInstanceOf(NotFoundException);
    expect((error as NotFoundException).message).toBe(NO_CANDIDATE);
    expect(prisma.user.findFirst).not.toHaveBeenCalled();
    expect(tx.candidateOwnerChange.create).not.toHaveBeenCalled();
    expect(notify).not.toHaveBeenCalled();
  });

  it('answers 404 when a Manager takes a line-owned candidate outside their read scope, and moves nothing', async () => {
    // A recruiter in the Manager's line owns it, it is on no submission to the Manager's clients: the scoped read misses.
    const { prisma, tx, service } = setup({
      candidate: null,
      target: { id: ME },
    });
    const caller = as('MANAGER');
    const error = await rejection(
      service.reassign(caller, CAND, { ownerId: ME }),
    );
    expect(error).toBeInstanceOf(NotFoundException);
    expect((error as NotFoundException).message).toBe(NO_CANDIDATE);
    expect(prisma.candidate.findFirst).toHaveBeenCalledWith({
      where: {
        AND: [
          { id: CAND },
          { AND: [{ agencyId: AGENCY }, candidateWriteScope(caller)] },
          { archivedAt: null },
        ],
      },
      select: { id: true, ownerId: true, name: true, code: true },
    });
    expect(prisma.user.findFirst).not.toHaveBeenCalled();
    expect(tx.$queryRaw).not.toHaveBeenCalled();
    expect(tx.candidate.update).not.toHaveBeenCalled();
    expect(tx.candidateOwnerChange.create).not.toHaveBeenCalled();
  });

  it('answers 400 REASSIGN_TARGET_INVALID for an inactive, other-agency, out-of-line or non-recruiter target', async () => {
    const { prisma, tx, service } = setup({ target: null });
    const error = await rejection(
      service.reassign(as('MANAGER'), CAND, { ownerId: TO }),
    );
    expect(error).toBeInstanceOf(BadRequestException);
    expect((error as BadRequestException).getResponse()).toEqual({
      statusCode: 400,
      error: 'Bad Request',
      code: 'REASSIGN_TARGET_INVALID',
      message: TARGET_INVALID,
    });
    expect(prisma.$transaction).not.toHaveBeenCalled();
    expect(tx.candidate.update).not.toHaveBeenCalled();
    expect(notify).not.toHaveBeenCalled();
  });

  it('answers 400 REASSIGN_SAME_OWNER when the target already owns it', async () => {
    const { prisma, service } = setup({ target: { id: FROM } });
    const error = await rejection(
      service.reassign(as('BOSS'), CAND, { ownerId: FROM }),
    );
    expect(error).toBeInstanceOf(BadRequestException);
    expect((error as BadRequestException).getResponse()).toMatchObject({
      code: 'REASSIGN_SAME_OWNER',
      message: SAME_OWNER,
    });
    expect(prisma.$transaction).not.toHaveBeenCalled();
    expect(notify).not.toHaveBeenCalled();
  });

  it('answers 409 REASSIGN_OWNER_MOVED when someone moved it after the read', async () => {
    const { tx, service } = setup({
      locked: { ownerId: TO, archivedAt: null },
    });
    const error = await rejection(
      service.reassign(as('BOSS'), CAND, { ownerId: TO }),
    );
    expect(error).toBeInstanceOf(ConflictException);
    expect((error as ConflictException).getResponse()).toEqual({
      statusCode: 409,
      error: 'Conflict',
      code: 'REASSIGN_OWNER_MOVED',
      message: OWNER_MOVED,
    });
    expect(tx.candidate.update).not.toHaveBeenCalled();
    expect(tx.candidateOwnerChange.create).not.toHaveBeenCalled();
    expect(notify).not.toHaveBeenCalled();
  });

  it('answers 404 when the candidate was archived or vanished before the lock', async () => {
    for (const locked of [
      { ownerId: FROM, archivedAt: new Date('2026-12-01T00:00:00Z') },
      null,
    ]) {
      const { tx, service } = setup({ locked });
      await expect(
        service.reassign(as('BOSS'), CAND, { ownerId: TO }),
      ).rejects.toBeInstanceOf(NotFoundException);
      expect(tx.candidate.update).not.toHaveBeenCalled();
      expect(notify).not.toHaveBeenCalled();
    }
  });
});

describe('reassignedMessage', () => {
  it('names who handed which candidate on, with the padded code', () => {
    expect(reassignedMessage('Deepa', 'Deepa Rao', 7)).toBe(
      'Deepa reassigned Deepa Rao (CAND-0007) to you.',
    );
    expect(reassignedMessage('Deepa', 'Deepa Rao', 123456)).toBe(
      'Deepa reassigned Deepa Rao (CAND-123456) to you.',
    );
  });
});

describe('CandidateReassignService.options', () => {
  const query = (q?: string): ReassignOptionsQuery =>
    ({ page: 1, pageSize: 20, q }) as ReassignOptionsQuery;

  it.each<Role>(['BOSS', 'MANAGER'])(
    'lists the valid targets for a %s without the current owner, paginated',
    async (role) => {
      const { prisma, service } = setup({});
      prisma.user.findMany.mockResolvedValue([
        { id: TO, name: 'Deepa', role: 'RECRUITER' },
      ]);
      prisma.user.count.mockResolvedValue(1);
      const caller = as(role);
      await expect(service.options(caller, CAND, query())).resolves.toEqual({
        items: [{ id: TO, name: 'Deepa', role: 'RECRUITER' }],
        total: 1,
        page: 1,
        pageSize: 20,
      });
      const where = {
        AND: [reassignTargetScope(caller), { id: { not: FROM } }, {}],
      };
      expect(prisma.user.findMany).toHaveBeenCalledWith({
        where,
        select: { id: true, name: true, role: true },
        orderBy: [{ name: 'asc' }, { id: 'asc' }],
        skip: 0,
        take: 20,
      });
      expect(prisma.user.count).toHaveBeenCalledWith({ where });
    },
  );

  it('searches by name, case-insensitively, and skips to the page asked', async () => {
    const { prisma, service } = setup({});
    await service.options(as('BOSS'), CAND, {
      ...query('dee'),
      page: 3,
    } as ReassignOptionsQuery);
    expect(prisma.user.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          AND: [
            reassignTargetScope(as('BOSS')),
            { id: { not: FROM } },
            { name: { contains: 'dee', mode: 'insensitive' } },
          ],
        },
        skip: 40,
        take: 20,
      }),
    );
  });

  it('answers 404 for a candidate the caller may not reassign, such as a line-owned one outside their read scope', async () => {
    const { prisma, service } = setup({ candidate: null });
    const caller = as('MANAGER');
    await expect(service.options(caller, CAND, query())).rejects.toBeInstanceOf(
      NotFoundException,
    );
    expect(prisma.candidate.findFirst).toHaveBeenCalledWith({
      where: {
        AND: [
          { id: CAND },
          { AND: [{ agencyId: AGENCY }, candidateWriteScope(caller)] },
          { archivedAt: null },
        ],
      },
      select: { id: true, ownerId: true, name: true, code: true },
    });
    expect(prisma.user.findMany).not.toHaveBeenCalled();
  });

  it.each<Role>(['TL', 'RECRUITER', 'ACCOUNTS'])(
    'refuses a %s',
    async (role) => {
      const { service } = setup({});
      await expect(
        service.options(as(role), CAND, query()),
      ).rejects.toBeInstanceOf(ForbiddenException);
    },
  );
});
