import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { workloadLevel, type Role } from '@fa/shared';
import type { AppSettingsService } from '../app-settings/app-settings.service.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { assignableScope } from '../requirements/requirements.service.js';
import { JobCapacityService } from './job-capacity.service.js';

const caller = (role: Role) => ({
  agencyId: '00000000-0000-4000-8000-000000000001',
  id: 'boss',
  role,
  reportsToId: null,
});

function setup(person: { jobCapacity: number | null } | null) {
  const tx = {
    $queryRaw: vi.fn().mockResolvedValue(person ? [{ id: 'u1' }] : []),
    user: {
      findFirst: vi.fn().mockResolvedValue(person),
      update: vi.fn(),
    },
    jobCapacityChange: { create: vi.fn() },
  };
  const prisma = {
    $transaction: vi.fn((fn: (t: typeof tx) => unknown) => fn(tx)),
    user: {
      findMany: vi.fn().mockResolvedValue([
        { id: 'a', jobCapacity: null },
        { id: 'b', jobCapacity: 2 },
      ]),
    },
    requirementAssignment: {
      groupBy: vi
        .fn()
        .mockResolvedValue([{ userId: 'b', _count: { _all: 2 } }]),
    },
  };
  const settings = { get: vi.fn().mockResolvedValue(4) };
  const service = new JobCapacityService(
    prisma as unknown as PrismaService,
    settings as unknown as AppSettingsService,
  );
  return { tx, prisma, settings, service };
}

describe('JobCapacityService (T-2070)', () => {
  it('refuses a Team Lead, Recruiter and Accounts before any query', async () => {
    for (const role of ['TL', 'RECRUITER', 'ACCOUNTS'] as const) {
      const { service, prisma } = setup({ jobCapacity: null });
      await expect(service.set(caller(role), 'u1', 3)).rejects.toThrow(
        ForbiddenException,
      );
      expect(prisma.$transaction).not.toHaveBeenCalled();
    }
  });

  it('is 404 for someone the caller may not assign', async () => {
    const { service } = setup(null);
    await expect(service.set(caller('MANAGER'), 'u1', 3)).rejects.toThrow(
      NotFoundException,
    );
  });

  it('writes the value and one audit row, and nothing when it does not change', async () => {
    const changed = setup({ jobCapacity: null });
    expect(await changed.service.set(caller('BOSS'), 'u1', 3)).toEqual({
      userId: 'u1',
      capacity: 3,
      ownCapacity: 3,
    });
    expect(changed.tx.jobCapacityChange.create).toHaveBeenCalledWith({
      data: {
        userId: 'u1',
        fromCapacity: null,
        toCapacity: 3,
        changedById: 'boss',
      },
    });
    const same = setup({ jobCapacity: 3 });
    await same.service.set(caller('BOSS'), 'u1', 3);
    expect(same.tx.user.update).not.toHaveBeenCalled();
    expect(same.tx.jobCapacityChange.create).not.toHaveBeenCalled();
  });

  it('clearing a capacity falls back to the agency setting', async () => {
    const { service, settings } = setup({ jobCapacity: 3 });
    expect(await service.set(caller('BOSS'), 'u1', null)).toEqual({
      userId: 'u1',
      capacity: 4,
      ownCapacity: null,
    });
    expect(settings.get).toHaveBeenCalledWith(
      'reports.recruiterJobCapacity',
      caller('BOSS').agencyId,
    );
  });

  it('gives load in the order asked, against own or agency capacity, leaving out unknown people', async () => {
    const { service } = setup(null);
    const body = await service.assigneeLoad(caller('BOSS'), ['b', 'x', 'a']);
    expect(body.items).toEqual([
      { userId: 'b', openJobs: 2, capacity: 2, level: 'FULL' },
      { userId: 'a', openJobs: 0, capacity: 4, level: 'AVAILABLE' },
    ]);
  });
});

describe('JobCapacityService.assignablePeople (T-2454, T-2444aa)', () => {
  /** A query as the pipe makes it: page 1 of 8, with any extra filter. */
  const page = (extra: Record<string, unknown> = {}) =>
    ({ page: 1, pageSize: 8, ...extra }) as never;

  function build(
    people: {
      id: string;
      name: string;
      role: string;
      designation: string | null;
      jobCapacity: number | null;
    }[],
    total = people.length,
  ) {
    const prisma = {
      $transaction: vi.fn((work: Promise<unknown>[]) => Promise.all(work)),
      user: {
        findMany: vi.fn().mockResolvedValue(people),
        count: vi.fn().mockResolvedValue(total),
      },
      requirementAssignment: {
        groupBy: vi
          .fn()
          .mockResolvedValue([{ userId: 'b', _count: { _all: 3 } }]),
      },
    };
    const settings = { get: vi.fn().mockResolvedValue(4) };
    const service = new JobCapacityService(
      prisma as unknown as PrismaService,
      settings as unknown as AppSettingsService,
    );
    return { prisma, settings, service };
  }
  const rows = [
    {
      id: 'a',
      name: 'Deepa A',
      role: 'RECRUITER',
      designation: null,
      jobCapacity: null,
    },
    {
      id: 'b',
      name: 'Deepa B',
      role: 'TL',
      designation: 'Lead',
      jobCapacity: 3,
    },
  ];

  it('lists active people in the caller scope by name, one page, with the same where for the count', async () => {
    const { prisma, service } = build(rows, 12);
    const who = caller('MANAGER');
    const out = await service.assignablePeople(who, page());
    const where = { AND: [{ archivedAt: null }, assignableScope(who)] };
    expect(prisma.user.findMany).toHaveBeenCalledWith({
      where,
      select: {
        id: true,
        name: true,
        role: true,
        designation: true,
        jobCapacity: true,
      },
      orderBy: [{ name: 'asc' }, { id: 'asc' }],
      skip: 0,
      take: 8,
    });
    expect(prisma.user.count).toHaveBeenCalledWith({ where });
    expect(out.total).toBe(12);
    expect(out.page).toBe(1);
    expect(out.pageSize).toBe(8);
  });

  it('counts open jobs for the page only and reads capacity: own, else the agency', async () => {
    const { prisma, service } = build(rows);
    const out = await service.assignablePeople(caller('BOSS'), page());
    expect(prisma.requirementAssignment.groupBy).toHaveBeenCalledWith({
      by: ['userId'],
      where: {
        userId: { in: ['a', 'b'] },
        requirement: { status: 'OPEN', archivedAt: null },
      },
      _count: { _all: true },
    });
    expect(out.items).toEqual([
      {
        id: 'a',
        name: 'Deepa A',
        role: 'RECRUITER',
        designation: null,
        openJobs: 0,
        capacity: 4,
        level: workloadLevel(0, 4),
      },
      {
        id: 'b',
        name: 'Deepa B',
        role: 'TL',
        designation: 'Lead',
        openJobs: 3,
        capacity: 3,
        level: workloadLevel(3, 3),
      },
    ]);
  });

  it('searches name, email and designation, case-insensitively', async () => {
    const { prisma, service } = build(rows);
    await service.assignablePeople(caller('BOSS'), page({ q: 'dee' }));
    const contains = { contains: 'dee', mode: 'insensitive' };
    expect(prisma.user.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          AND: [
            { archivedAt: null },
            assignableScope(caller('BOSS')),
            {
              OR: [
                { name: contains },
                { email: contains },
                { designation: contains },
              ],
            },
          ],
        },
      }),
    );
  });

  it('leaves out people already on the named requirement', async () => {
    const { prisma, service } = build(rows);
    await service.assignablePeople(
      caller('BOSS'),
      page({ excludeRequirementId: 'req-1' }),
    );
    expect(prisma.user.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          AND: [
            { archivedAt: null },
            assignableScope(caller('BOSS')),
            { requirementAssignments: { none: { requirementId: 'req-1' } } },
          ],
        },
      }),
    );
  });

  it('skips page two by the page size, and asks for no load on an empty page', async () => {
    const { prisma, settings, service } = build([], 3);
    const out = await service.assignablePeople(caller('TL'), {
      page: 3,
      pageSize: 8,
    } as never);
    expect(prisma.user.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ skip: 16, take: 8 }),
    );
    expect(prisma.requirementAssignment.groupBy).not.toHaveBeenCalled();
    expect(settings.get).not.toHaveBeenCalled();
    expect(out).toEqual({ items: [], total: 3, page: 3, pageSize: 8 });
  });

  it('a Recruiter or Accounts gets the match-nothing scope', async () => {
    const { prisma, service } = build([]);
    await service.assignablePeople(caller('RECRUITER'), page());
    expect(prisma.user.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { AND: [{ archivedAt: null }, { id: { in: [] } }] },
      }),
    );
  });
});
