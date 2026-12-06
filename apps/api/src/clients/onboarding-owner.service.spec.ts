import { BadRequestException, ForbiddenException } from '@nestjs/common';
import type { Role } from '@fa/shared';
import { describe, expect, it, vi } from 'vitest';
import { BOOTSTRAP_AGENCY_ID, inAgency } from '../common/agency.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import type { OnboardingOwnerOptionsQuery } from './dto/onboarding-owner.dto.js';
import { OnboardingOwnerService } from './onboarding-owner.service.js';

const ME = '6f1c2a4e-0b7d-4c1e-9a55-2d3f4b5c6d7e';
const OTHER = '0b2e7d1a-3c4f-4a5b-8c6d-7e8f9a0b1c2d';
const NOT_ALLOWED =
  'Choose an active Owner, Manager or Team Lead as the default onboarding owner.';
const as = (role: Role, id = ME) => ({
  id,
  role,
  agencyId: BOOTSTRAP_AGENCY_ID,
});
const query = (over: Partial<OnboardingOwnerOptionsQuery> = {}) =>
  ({ page: 1, pageSize: 20, ...over }) as OnboardingOwnerOptionsQuery;

function setup(locked: { onboardingOwnerId: string | null }[] = []) {
  const db = {
    $queryRaw: vi.fn().mockResolvedValue(locked),
    $transaction: vi.fn(),
    agency: {
      findUniqueOrThrow: vi.fn().mockResolvedValue({ onboardingOwner: null }),
      update: vi.fn().mockResolvedValue({}),
    },
    user: {
      findFirst: vi.fn().mockResolvedValue({ id: 'u9' }),
      findMany: vi.fn().mockResolvedValue([]),
      count: vi.fn().mockResolvedValue(0),
    },
    onboardingOwnerChange: { create: vi.fn().mockResolvedValue({}) },
  };
  db.$transaction.mockImplementation((arg: unknown) =>
    Array.isArray(arg)
      ? Promise.all(arg)
      : (arg as (tx: unknown) => unknown)(db),
  );
  const service = new OnboardingOwnerService(db as unknown as PrismaService);
  return { db, service };
}

describe('OnboardingOwnerService.getDefault', () => {
  it('returns null when the agency has no default', async () => {
    const { db, service } = setup();
    expect(await service.getDefault(as('BOSS'))).toEqual({ owner: null });
    expect(db.agency.findUniqueOrThrow).toHaveBeenCalledWith({
      where: { id: BOOTSTRAP_AGENCY_ID },
      select: { onboardingOwner: { select: { id: true, name: true } } },
    });
  });

  it('returns the named owner', async () => {
    const { db, service } = setup();
    db.agency.findUniqueOrThrow.mockResolvedValue({
      onboardingOwner: { id: 'u7', name: 'Deepa' },
    });
    expect(await service.getDefault(as('BOSS'))).toEqual({
      owner: { id: 'u7', name: 'Deepa' },
    });
  });
});

describe('OnboardingOwnerService.setDefault', () => {
  it('clears the default and logs the replaced owner', async () => {
    const { db, service } = setup([{ onboardingOwnerId: 'u7' }]);
    await service.setDefault(as('BOSS'), null);
    expect(db.user.findFirst).not.toHaveBeenCalled();
    expect(db.agency.update).toHaveBeenCalledWith({
      where: { id: BOOTSTRAP_AGENCY_ID },
      data: { onboardingOwnerId: null },
    });
    expect(db.onboardingOwnerChange.create).toHaveBeenCalledWith({
      data: {
        agencyId: BOOTSTRAP_AGENCY_ID,
        fromOwnerId: 'u7',
        toOwnerId: null,
        changedById: ME,
      },
    });
  });

  it('sets a new owner from none and logs from as null', async () => {
    const { db, service } = setup([]);
    await service.setDefault(as('BOSS'), 'u9');
    expect(db.agency.update).toHaveBeenCalledWith({
      where: { id: BOOTSTRAP_AGENCY_ID },
      data: { onboardingOwnerId: 'u9' },
    });
    expect(db.onboardingOwnerChange.create).toHaveBeenCalledWith({
      data: {
        agencyId: BOOTSTRAP_AGENCY_ID,
        fromOwnerId: null,
        toOwnerId: 'u9',
        changedById: ME,
      },
    });
  });

  it('looks the person up in the agency, active, with an allowed role', async () => {
    const { db, service } = setup([{ onboardingOwnerId: null }]);
    const caller = as('BOSS');
    await service.setDefault(caller, 'u9');
    expect(db.user.findFirst).toHaveBeenCalledWith({
      where: {
        id: 'u9',
        ...inAgency(caller),
        archivedAt: null,
        role: { in: ['BOSS', 'MANAGER', 'TL'] },
      },
      select: { id: true },
    });
  });

  it('refuses an archived person, a Recruiter or another agency with 400 and opens no transaction', async () => {
    const { db, service } = setup();
    db.user.findFirst.mockResolvedValue(null);
    await expect(service.setDefault(as('BOSS'), 'u-gone')).rejects.toThrow(
      new BadRequestException(NOT_ALLOWED),
    );
    expect(db.$transaction).not.toHaveBeenCalled();
    expect(db.agency.update).not.toHaveBeenCalled();
  });

  it('writes nothing when the default is already that person', async () => {
    const { db, service } = setup([{ onboardingOwnerId: 'u9' }]);
    await service.setDefault(as('BOSS'), 'u9');
    expect(db.agency.update).not.toHaveBeenCalled();
    expect(db.onboardingOwnerChange.create).not.toHaveBeenCalled();
    expect(db.agency.findUniqueOrThrow).toHaveBeenCalledTimes(1);
  });

  it('writes nothing when clearing a default that is not set', async () => {
    const { db, service } = setup([{ onboardingOwnerId: null }]);
    await service.setDefault(as('BOSS'), null);
    expect(db.agency.update).not.toHaveBeenCalled();
    expect(db.onboardingOwnerChange.create).not.toHaveBeenCalled();
  });

  it('locks the agency row once and treats a row not returned as no previous owner', async () => {
    const { db, service } = setup([]);
    await service.setDefault(as('BOSS'), null);
    expect(db.$queryRaw).toHaveBeenCalledTimes(1);
    expect(db.agency.update).not.toHaveBeenCalled();
  });
});

describe('OnboardingOwnerService.options', () => {
  it.each(['MANAGER', 'TL', 'RECRUITER', 'ACCOUNTS'] as const)(
    'refuses %s who asks for another manager’s people',
    async (role) => {
      const { db, service } = setup();
      await expect(
        service.options(as(role), query({ managerId: OTHER })),
      ).rejects.toThrow(
        new ForbiddenException(
          'You can only list the people for your own clients.',
        ),
      );
      expect(db.user.findMany).not.toHaveBeenCalled();
    },
  );

  it('refuses a Manager who names no manager', async () => {
    const { db, service } = setup();
    await expect(
      service.options(as('MANAGER'), query()),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(db.user.findMany).not.toHaveBeenCalled();
  });

  it.each(['TL', 'RECRUITER', 'ACCOUNTS'] as const)(
    'refuses %s who passes their own id as managerId',
    async (role) => {
      const { db, service } = setup();
      await expect(
        service.options(as(role), query({ managerId: ME })),
      ).rejects.toBeInstanceOf(ForbiddenException);
      expect(db.user.findMany).not.toHaveBeenCalled();
    },
  );

  it('lets a Manager list the people of their own clients', async () => {
    const { db, service } = setup();
    await service.options(as('MANAGER'), query({ managerId: ME }));
    expect(db.user.findMany).toHaveBeenCalledTimes(1);
  });

  it('lets the Owner ask for any manager or for none', async () => {
    const { db, service } = setup();
    await service.options(as('BOSS'), query({ managerId: OTHER }));
    await service.options(as('BOSS'), query());
    expect(db.user.findMany).toHaveBeenCalledTimes(2);
  });

  it('builds the Owner, the Manager and their Team Leads filter with search and paging', async () => {
    const { db, service } = setup();
    const caller = as('BOSS');
    db.user.count.mockResolvedValue(11);
    db.user.findMany.mockResolvedValue([
      { id: 'u1', name: 'Deepa', role: 'TL' },
    ]);
    const page = await service.options(
      caller,
      query({ managerId: 'm1', q: 'pri', page: 2, pageSize: 10 }),
    );
    const where = {
      AND: [
        inAgency(caller),
        { archivedAt: null },
        {
          OR: [
            { role: 'BOSS' },
            { id: 'm1' },
            { role: 'TL', reportsToId: 'm1' },
          ],
        },
        { name: { contains: 'pri', mode: 'insensitive' } },
      ],
    };
    expect(db.user.findMany).toHaveBeenCalledWith({
      where,
      select: { id: true, name: true, role: true },
      orderBy: [{ name: 'asc' }, { id: 'asc' }],
      skip: 10,
      take: 10,
    });
    expect(db.user.count).toHaveBeenCalledWith({ where });
    expect(page).toEqual({
      items: [{ id: 'u1', name: 'Deepa', role: 'TL' }],
      total: 11,
      page: 2,
      pageSize: 10,
    });
  });

  it('lists Owners, Managers and Team Leads without a managerId, with no name clause for an empty search', async () => {
    const { db, service } = setup();
    const caller = as('BOSS');
    await service.options(caller, query({ q: '' }));
    expect(db.user.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          AND: [
            inAgency(caller),
            { archivedAt: null },
            { role: { in: ['BOSS', 'MANAGER', 'TL'] } },
            {},
          ],
        },
      }),
    );
  });

  it('keeps the total on a page past the end', async () => {
    const { db, service } = setup();
    db.user.count.mockResolvedValue(2);
    expect(await service.options(as('BOSS'), query({ page: 5 }))).toEqual({
      items: [],
      total: 2,
      page: 5,
      pageSize: 20,
    });
  });
});
