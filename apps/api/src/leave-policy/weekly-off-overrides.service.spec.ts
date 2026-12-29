import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import { WEEKLY_OFF_OVERRIDES_MAX } from '@fa/shared';
import { Prisma } from '../generated/prisma/client.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import type { CreateWeeklyOffOverrideDto } from './dto/weekly-off-override.dto.js';
import { WeeklyOffOverridesService } from './weekly-off-overrides.service.js';

const AGENCY = '00000000-0000-4000-8000-000000000001';
const ME = '6f1c2a4e-0b7d-4c1e-9a55-2d3f4b5c6d7e';
const PERSON = '0b2e7d1a-3c4f-4a5b-8c6d-7e8f9a0b1c2d';
const ROW = '3e5b8c4d-6f70-4b92-9cde-4f5a6b7c8d9e';
const CALLER = { id: ME, agencyId: AGENCY };
const AT = new Date('2026-12-20T04:30:00.000Z');

function row(over: Record<string, unknown> = {}) {
  return {
    id: ROW,
    scopeKind: 'DEPARTMENT',
    scopeValue: 'sales',
    scopeLabel: 'Sales',
    scopeUser: null,
    weeklyOffDays: [5],
    reason: 'Gulf desk',
    createdAt: AT,
    createdBy: { name: 'Deepa' },
    archivedAt: null,
    archivedBy: null,
    ...over,
  };
}

function setup(
  opts: { live?: ReturnType<typeof row> | null; count?: number } = {},
) {
  const tx = {
    $executeRaw: vi.fn().mockResolvedValue(1),
    user: { findFirst: vi.fn().mockResolvedValue({ id: PERSON }) },
    weeklyOffOverride: {
      findFirst: vi.fn().mockResolvedValue(opts.live ?? null),
      findFirstOrThrow: vi
        .fn()
        .mockResolvedValue(
          row({ archivedAt: AT, archivedBy: { name: 'Deepa' } }),
        ),
      count: vi.fn().mockResolvedValue(opts.count ?? 0),
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
      create: vi
        .fn()
        .mockImplementation(({ data }) =>
          row({ ...data, scopeUser: null, createdAt: AT }),
        ),
    },
    leavePolicyChange: { create: vi.fn().mockResolvedValue({}) },
  };
  const prisma = {
    weeklyOffOverride: {
      findMany: vi.fn().mockResolvedValue([row()]),
      count: vi.fn().mockResolvedValue(1),
    },
    $transaction: vi.fn((arg: unknown) =>
      Array.isArray(arg)
        ? Promise.all(arg)
        : (arg as (t: typeof tx) => unknown)(tx),
    ),
  };
  return {
    tx,
    prisma,
    service: new WeeklyOffOverridesService(prisma as unknown as PrismaService),
  };
}

const dto = (over: Partial<CreateWeeklyOffOverrideDto> = {}) =>
  ({
    scopeKind: 'DEPARTMENT',
    department: 'Sales',
    days: [5],
    reason: 'Gulf desk',
    ...over,
  }) as CreateWeeklyOffOverrideDto;

describe('WeeklyOffOverridesService.list (T-2331a)', () => {
  it("lists the caller's agency in scope order, the same where for the count", async () => {
    const { service, prisma } = setup();
    const page = await service.list(CALLER, { page: 2, pageSize: 10 });
    const args = prisma.weeklyOffOverride.findMany.mock.calls[0]?.[0];
    expect(args).toMatchObject({
      where: { agencyId: AGENCY, archivedAt: null },
      orderBy: [{ scopeKind: 'asc' }, { scopeValue: 'asc' }, { id: 'asc' }],
      skip: 10,
      take: 10,
    });
    expect(prisma.weeklyOffOverride.count).toHaveBeenCalledWith({
      where: args.where,
    });
    expect(page).toEqual({
      items: [
        {
          id: ROW,
          scopeKind: 'DEPARTMENT',
          department: 'Sales',
          employeeType: null,
          person: null,
          days: [5],
          reason: 'Gulf desk',
          createdByName: 'Deepa',
          createdAt: AT.toISOString(),
          archivedAt: null,
          archivedByName: null,
        },
      ],
      total: 1,
      page: 2,
      pageSize: 10,
    });
  });

  it('lists the history newest first and names a group and a person', async () => {
    const { service, prisma } = setup();
    prisma.weeklyOffOverride.findMany.mockResolvedValue([
      row({
        scopeKind: 'EMPLOYEE_TYPE',
        scopeValue: 'INTERN',
        scopeLabel: null,
        archivedAt: AT,
        archivedBy: { name: 'Deepa' },
      }),
      row({
        scopeKind: 'EMPLOYEE',
        scopeValue: PERSON,
        scopeLabel: null,
        scopeUser: { id: PERSON, name: 'Deepa' },
      }),
    ]);
    const page = await service.list(CALLER, {
      page: 1,
      pageSize: 10,
      archived: true,
    });
    expect(prisma.weeklyOffOverride.findMany.mock.calls[0]?.[0]).toMatchObject({
      where: { agencyId: AGENCY, archivedAt: { not: null } },
      orderBy: [{ archivedAt: 'desc' }, { id: 'asc' }],
    });
    expect(page.items[0]).toMatchObject({
      employeeType: 'INTERN',
      department: null,
      archivedAt: AT.toISOString(),
      archivedByName: 'Deepa',
    });
    expect(page.items[1]).toMatchObject({
      person: { id: PERSON, name: 'Deepa' },
      employeeType: null,
    });
  });
});

describe('WeeklyOffOverridesService.create (T-2331a)', () => {
  it.each([undefined, 'AGENCY' as const])(
    'refuses the whole agency (400, scopeKind %s) and touches nothing',
    async (scopeKind) => {
      const { service, prisma } = setup();
      await expect(
        service.create(CALLER, dto({ scopeKind, department: null })),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(prisma.$transaction).not.toHaveBeenCalled();
    },
  );

  it('writes a new scope sorted, under the agency lock, with its log row', async () => {
    const { service, tx } = setup();
    const out = await service.create(CALLER, dto({ days: [6, 5] }));
    expect(tx.$executeRaw.mock.calls[0]?.[1]).toBe(`leave_policy:${AGENCY}`);
    expect(tx.weeklyOffOverride.updateMany).not.toHaveBeenCalled();
    expect(tx.weeklyOffOverride.create.mock.calls[0]?.[0].data).toEqual({
      agencyId: AGENCY,
      scopeKind: 'DEPARTMENT',
      scopeValue: 'sales',
      scopeLabel: 'Sales',
      scopeUserId: null,
      weeklyOffDays: [5, 6],
      reason: 'Gulf desk',
      createdById: ME,
    });
    expect(tx.leavePolicyChange.create).toHaveBeenCalledWith({
      data: {
        subject: 'WEEKLY_OFF',
        subjectId: ROW,
        label: 'Weekly offs: Sales',
        fromValue: undefined,
        toValue: { days: [5, 6], names: ['Friday', 'Saturday'] },
        agencyId: AGENCY,
        changedById: ME,
      },
    });
    expect(out.days).toEqual([5, 6]);
  });

  it('archives the live days of the same scope and logs from and to, also when the agency is full', async () => {
    const { service, tx } = setup({
      live: row(),
      count: WEEKLY_OFF_OVERRIDES_MAX,
    });
    await service.create(CALLER, dto({ days: [] }));
    expect(tx.weeklyOffOverride.findFirst.mock.calls[0]?.[0].where).toEqual({
      agencyId: AGENCY,
      scopeKind: 'DEPARTMENT',
      scopeValue: 'sales',
      archivedAt: null,
    });
    expect(tx.weeklyOffOverride.updateMany).toHaveBeenCalledWith({
      where: { id: ROW, agencyId: AGENCY, archivedAt: null },
      data: { archivedAt: expect.any(Date) as Date, archivedById: ME },
    });
    expect(tx.leavePolicyChange.create.mock.calls[0]?.[0].data).toMatchObject({
      fromValue: { days: [5], names: ['Friday'] },
      toValue: { days: [], names: [] },
    });
  });

  it('writes nothing for the days already in force', async () => {
    const { service, tx } = setup({ live: row({ weeklyOffDays: [5, 6] }) });
    const out = await service.create(CALLER, dto({ days: [6, 5] }));
    expect(out.id).toBe(ROW);
    expect(tx.weeklyOffOverride.updateMany).not.toHaveBeenCalled();
    expect(tx.weeklyOffOverride.create).not.toHaveBeenCalled();
    expect(tx.leavePolicyChange.create).not.toHaveBeenCalled();
  });

  it('refuses a new scope past the cap (409)', async () => {
    const { service, tx } = setup({ count: WEEKLY_OFF_OVERRIDES_MAX });
    await expect(service.create(CALLER, dto())).rejects.toBeInstanceOf(
      ConflictException,
    );
    expect(tx.weeklyOffOverride.create).not.toHaveBeenCalled();
    const room = setup({ count: WEEKLY_OFF_OVERRIDES_MAX - 1 });
    await room.service.create(CALLER, dto());
    expect(room.tx.weeklyOffOverride.create).toHaveBeenCalledTimes(1);
  });

  it("answers 404 for a person outside the caller's agency and looks them up inside it", async () => {
    const { service, tx } = setup();
    tx.user.findFirst.mockResolvedValue(null);
    await expect(
      service.create(
        CALLER,
        dto({ scopeKind: 'EMPLOYEE', department: null, userId: PERSON }),
      ),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(tx.user.findFirst.mock.calls[0]?.[0].where).toEqual({
      id: PERSON,
      agencyId: AGENCY,
      archivedAt: null,
    });
    expect(tx.weeklyOffOverride.create).not.toHaveBeenCalled();
  });

  it('labels a group and a person in the log', async () => {
    const group = setup();
    await group.service.create(
      CALLER,
      dto({
        scopeKind: 'EMPLOYEE_TYPE',
        department: null,
        employeeType: 'INTERN',
      }),
    );
    expect(
      group.tx.leavePolicyChange.create.mock.calls[0]?.[0].data.label,
    ).toBe('Weekly offs: Intern');
    const person = setup();
    person.tx.weeklyOffOverride.create.mockResolvedValue(
      row({
        scopeKind: 'EMPLOYEE',
        scopeValue: PERSON,
        scopeLabel: null,
        scopeUser: { id: PERSON, name: 'Deepa' },
      }),
    );
    await person.service.create(
      CALLER,
      dto({ scopeKind: 'EMPLOYEE', department: null, userId: PERSON }),
    );
    expect(
      person.tx.leavePolicyChange.create.mock.calls[0]?.[0].data.label,
    ).toBe('Weekly offs: Deepa');
  });

  it('turns a lost race into a 409 and rethrows anything else', async () => {
    const race = setup();
    race.tx.weeklyOffOverride.create.mockRejectedValue(
      new Prisma.PrismaClientKnownRequestError('x', {
        code: 'P2002',
        clientVersion: '7',
      }),
    );
    await expect(race.service.create(CALLER, dto())).rejects.toBeInstanceOf(
      ConflictException,
    );
    const down = setup();
    down.tx.weeklyOffOverride.create.mockRejectedValue(new Error('db down'));
    await expect(down.service.create(CALLER, dto())).rejects.toThrow('db down');
  });
});

describe('WeeklyOffOverridesService.archive (T-2331a)', () => {
  it("removes a live row of the caller's agency and logs what it was", async () => {
    const { service, tx } = setup();
    const out = await service.archive(CALLER, ROW);
    expect(tx.weeklyOffOverride.updateMany).toHaveBeenCalledWith({
      where: { id: ROW, agencyId: AGENCY, archivedAt: null },
      data: { archivedAt: expect.any(Date) as Date, archivedById: ME },
    });
    expect(tx.leavePolicyChange.create).toHaveBeenCalledWith({
      data: {
        subject: 'WEEKLY_OFF',
        subjectId: ROW,
        label: 'Weekly offs: Sales',
        fromValue: { days: [5], names: ['Friday'] },
        agencyId: AGENCY,
        changedById: ME,
      },
    });
    expect(out.archivedByName).toBe('Deepa');
  });

  it('answers 404 for a removed row or one of another agency, logging nothing', async () => {
    const { service, tx } = setup();
    tx.weeklyOffOverride.updateMany.mockResolvedValue({ count: 0 });
    await expect(service.archive(CALLER, ROW)).rejects.toBeInstanceOf(
      NotFoundException,
    );
    expect(tx.leavePolicyChange.create).not.toHaveBeenCalled();
  });
});
