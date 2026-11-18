import { ForbiddenException, NotFoundException } from '@nestjs/common';
import type { Role } from '@fa/shared';
import type { AppSettingsService } from '../app-settings/app-settings.service.js';
import type { PrismaService } from '../prisma/prisma.service.js';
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
