import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import { indiaDay } from '../common/date-only.js';
import { Prisma } from '../generated/prisma/client.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { EmployeeDeploymentsService } from './employee-deployments.service.js';

const OWNER = {
  id: 'boss-1',
  role: 'BOSS' as const,
  agencyId: '00000000-0000-4000-8000-000000000001',
};
const MANAGER = { ...OWNER, id: 'mgr-1', role: 'MANAGER' as const };

const day = (text: string) => new Date(`${text}T00:00:00Z`);

function deploymentRow(over: Record<string, unknown> = {}) {
  return {
    id: 'dep-1',
    site: 'Pune plant',
    branch: null,
    department: null,
    startsOn: day('2026-10-01'),
    endsOn: null,
    status: 'ACTIVE',
    note: null,
    joiningConfirmedOn: null,
    createdAt: new Date('2026-10-01T01:00:00Z'),
    updatedAt: new Date('2026-10-02T01:00:00Z'),
    user: { id: 'u1', name: 'Deepa' },
    client: { id: 'c1', code: 'CL-0001', name: 'Deepa Mills' },
    agreement: null,
    ...over,
  };
}

function lockedRow(over: Record<string, unknown> = {}) {
  return {
    id: 'dep-1',
    userId: 'u1',
    clientId: 'c1',
    agreementId: null,
    status: 'ACTIVE',
    startsOn: day('2026-10-01'),
    endsOn: null,
    ...over,
  };
}

function setup() {
  const db = {
    $queryRaw: vi.fn().mockResolvedValue([{ id: 'c1' }]),
    $transaction: vi.fn(),
    client: { findFirst: vi.fn().mockResolvedValue({ id: 'c1' }) },
    user: { findFirst: vi.fn().mockResolvedValue({ id: 'u1' }) },
    clientAgreement: { findFirst: vi.fn().mockResolvedValue({ id: 'a1' }) },
    employeeDeployment: {
      findMany: vi.fn().mockResolvedValue([]),
      findFirst: vi.fn().mockResolvedValue(lockedRow()),
      count: vi.fn().mockResolvedValue(0),
      create: vi.fn().mockResolvedValue(deploymentRow()),
      update: vi.fn().mockResolvedValue(deploymentRow()),
    },
    employeeDeploymentChange: { create: vi.fn() },
    deploymentTimesheetDay: { count: vi.fn().mockResolvedValue(0) },
    deploymentTimesheet: { findMany: vi.fn().mockResolvedValue([]) },
  };
  db.$transaction.mockImplementation(
    async (arg: ((tx: typeof db) => unknown) | Promise<unknown>[]) =>
      typeof arg === 'function' ? arg(db) : Promise.all(arg),
  );
  const service = new EmployeeDeploymentsService(
    db as unknown as PrismaService,
  );
  return { db, service };
}

type Ctx = ReturnType<typeof setup>;

function updateData(db: Ctx['db']) {
  return (
    db.employeeDeployment.update.mock.calls[0]![0] as {
      data: Record<string, unknown>;
    }
  ).data;
}

describe('EmployeeDeploymentsService.list', () => {
  it('maps rows to responses with employee, dates and ISO times', async () => {
    const { db, service } = setup();
    db.employeeDeployment.findMany.mockResolvedValue([
      deploymentRow({
        endsOn: day('2026-12-31'),
        joiningConfirmedOn: day('2026-10-02'),
      }),
    ]);
    db.employeeDeployment.count.mockResolvedValue(1);
    const page = await service.list(OWNER, { page: 1, pageSize: 10 } as never);
    expect(page.items[0]).toMatchObject({
      employee: { id: 'u1', name: 'Deepa' },
      startsOn: '2026-10-01',
      endsOn: '2026-12-31',
      joiningConfirmedOn: '2026-10-02',
      createdAt: '2026-10-01T01:00:00.000Z',
    });
    expect(page.items[0]).not.toHaveProperty('user');
    expect(page.total).toBe(1);
  });

  it('adds the user, client, status and search filters when given', async () => {
    const { db, service } = setup();
    await service.list(MANAGER, {
      page: 1,
      pageSize: 10,
      userId: 'u1',
      clientId: 'c1',
      status: 'ACTIVE',
      q: 'pune',
    } as never);
    const { where } = db.employeeDeployment.findMany.mock.calls[0]![0] as {
      where: { AND: Record<string, unknown>[] };
    };
    expect(where.AND).toHaveLength(5);
    expect(where.AND).toEqual(
      expect.arrayContaining([
        { userId: 'u1' },
        { clientId: 'c1' },
        { status: 'ACTIVE' },
        expect.objectContaining({ OR: expect.any(Array) }),
      ]),
    );
  });

  it('adds nothing for filters that are not given', async () => {
    const { db, service } = setup();
    await service.list(OWNER, { page: 1, pageSize: 10 } as never);
    const { where } = db.employeeDeployment.findMany.mock.calls[0]![0] as {
      where: { AND: unknown[] };
    };
    expect(where.AND.slice(1)).toEqual([{}, {}, {}, {}]);
  });
});

describe('EmployeeDeploymentsService.create', () => {
  const dto = {
    userId: 'u1',
    clientId: 'c1',
    site: 'Pune plant',
    startsOn: '2026-10-01',
  } as never;

  it('refuses an end date before the start without reading anything', async () => {
    const { db, service } = setup();
    await expect(
      service.create(OWNER, {
        ...(dto as object),
        endsOn: '2026-09-30',
      } as never),
    ).rejects.toThrow(/end date cannot be before/);
    expect(db.client.findFirst).not.toHaveBeenCalled();
  });

  it('is 404 for a client outside the caller scope or archived', async () => {
    const { db, service } = setup();
    db.client.findFirst.mockResolvedValue(null);
    await expect(service.create(MANAGER, dto)).rejects.toThrow(
      /client was not found/,
    );
    const where = (
      db.client.findFirst.mock.calls[0]![0] as { where: { AND: unknown[] } }
    ).where;
    expect(where.AND).toContainEqual({ archivedAt: null });
  });

  it('is 404 for an employee of another agency or archived, and for a contract of another client', async () => {
    const a = setup();
    a.db.user.findFirst.mockResolvedValue(null);
    await expect(a.service.create(OWNER, dto)).rejects.toThrow(
      /employee was not found/,
    );
    expect(a.db.user.findFirst).toHaveBeenCalledWith({
      where: { id: 'u1', agencyId: OWNER.agencyId, archivedAt: null },
      select: { id: true },
    });
    const b = setup();
    b.db.clientAgreement.findFirst.mockResolvedValue(null);
    await expect(
      b.service.create(OWNER, {
        ...(dto as object),
        agreementId: 'a9',
      } as never),
    ).rejects.toThrow(/contract was not found for this client/);
  });

  it('creates an ACTIVE deployment under the client lock and logs the first status', async () => {
    const { db, service } = setup();
    const out = await service.create(OWNER, dto);
    expect(db.$queryRaw).toHaveBeenCalled();
    expect(out.id).toBe('dep-1');
    expect(db.employeeDeployment.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          status: 'ACTIVE',
          agreementId: null,
          createdById: 'boss-1',
          changes: {
            create: {
              fromStatus: null,
              toStatus: 'ACTIVE',
              changedById: 'boss-1',
            },
          },
        }),
      }),
    );
  });

  it('keeps the status and optional fields given', async () => {
    const { db, service } = setup();
    await service.create(OWNER, {
      ...(dto as object),
      status: 'ON_HOLD',
      agreementId: 'a1',
      branch: 'West',
      department: 'Ops',
      note: 'n',
      endsOn: '2026-12-31',
    } as never);
    expect(db.employeeDeployment.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          status: 'ON_HOLD',
          agreementId: 'a1',
          branch: 'West',
          department: 'Ops',
          note: 'n',
          endsOn: day('2026-12-31'),
        }),
      }),
    );
  });

  it('answers a second active deployment with one sentence and rethrows other errors', async () => {
    const dup = setup();
    dup.db.employeeDeployment.create.mockRejectedValue(
      new Prisma.PrismaClientKnownRequestError('x', {
        code: 'P2002',
        clientVersion: 't',
      }),
    );
    await expect(dup.service.create(OWNER, dto)).rejects.toThrow(
      /already has an active deployment/,
    );
    const other = setup();
    other.db.employeeDeployment.create.mockRejectedValue(new TypeError('boom'));
    await expect(other.service.create(OWNER, dto)).rejects.toThrow(TypeError);
  });
});

describe('EmployeeDeploymentsService.update', () => {
  it('is 404 for a deployment outside the scope or of an archived client', async () => {
    const { db, service } = setup();
    db.employeeDeployment.findFirst.mockResolvedValue(null);
    await expect(
      service.update(OWNER, 'dep-1', { site: 'x' } as never),
    ).rejects.toThrow(NotFoundException);
  });

  it('is 409 for an ended deployment: ENDED is final', async () => {
    const { db, service } = setup();
    db.employeeDeployment.findFirst.mockResolvedValue(
      lockedRow({ status: 'ENDED' }),
    );
    await expect(
      service.update(OWNER, 'dep-1', { site: 'x' } as never),
    ).rejects.toThrow(ConflictException);
    expect(db.employeeDeployment.update).not.toHaveBeenCalled();
  });

  it('ending without a date ends it today (India) and logs the status move', async () => {
    const { db, service } = setup();
    await service.update(OWNER, 'dep-1', { status: 'ENDED' } as never);
    const data = updateData(db);
    expect(data.status).toBe('ENDED');
    expect(data.endsOn).toEqual(day(indiaDay(new Date())));
    expect(db.employeeDeploymentChange.create).toHaveBeenCalledWith({
      data: {
        deploymentId: 'dep-1',
        fromStatus: 'ACTIVE',
        toStatus: 'ENDED',
        changedById: 'boss-1',
      },
    });
  });

  it('refuses an end before the start, both given and read from the row', async () => {
    const a = setup();
    await expect(
      a.service.update(OWNER, 'dep-1', { endsOn: '2026-09-01' } as never),
    ).rejects.toThrow(BadRequestException);
    const b = setup();
    await expect(
      b.service.update(OWNER, 'dep-1', {
        startsOn: '2026-11-01',
        endsOn: '2026-10-15',
      } as never),
    ).rejects.toThrow(/end date cannot be before/);
  });

  it('writes no change row for an edit that keeps the status, and can clear the end date', async () => {
    const { db, service } = setup();
    db.employeeDeployment.findFirst.mockResolvedValue(
      lockedRow({ endsOn: day('2026-12-31') }),
    );
    await service.update(OWNER, 'dep-1', {
      site: 'New site',
      endsOn: null,
    } as never);
    expect(db.employeeDeploymentChange.create).not.toHaveBeenCalled();
    expect(updateData(db)).toMatchObject({ site: 'New site', endsOn: null });
  });

  it('checks a new contract belongs to the client', async () => {
    const { db, service } = setup();
    db.clientAgreement.findFirst.mockResolvedValue(null);
    await expect(
      service.update(OWNER, 'dep-1', { agreementId: 'a9' } as never),
    ).rejects.toThrow(/contract was not found/);
  });

  it('answers a clash with another active deployment as one sentence', async () => {
    const { db, service } = setup();
    db.employeeDeployment.update.mockRejectedValue(
      new Prisma.PrismaClientKnownRequestError('x', {
        code: 'P2002',
        clientVersion: 't',
      }),
    );
    await expect(
      service.update(OWNER, 'dep-1', { status: 'ON_HOLD' } as never),
    ).rejects.toThrow(/already has an active deployment/);
    db.employeeDeployment.update.mockRejectedValue(new TypeError('boom'));
    await expect(
      service.update(OWNER, 'dep-1', { site: 'x' } as never),
    ).rejects.toThrow(TypeError);
  });

  it('refuses a date edit that strands recorded timesheet days', async () => {
    const { db, service } = setup();
    db.deploymentTimesheetDay.count.mockResolvedValue(2);
    await expect(
      service.update(OWNER, 'dep-1', { startsOn: '2026-10-10' } as never),
    ).rejects.toThrow(/Timesheet days are recorded outside these dates/);
    expect(db.employeeDeployment.update).not.toHaveBeenCalled();
  });
});

describe('EmployeeDeploymentsService.assertTimesheetsHold', () => {
  const before = { startsOn: day('2026-10-01'), endsOn: day('2026-12-31') };

  it('does nothing when the dates are not changing', async () => {
    const { db, service } = setup();
    await service.assertTimesheetsHold(
      db as never,
      'dep-1',
      before,
      '2026-10-01',
      '2026-12-31',
    );
    expect(db.deploymentTimesheetDay.count).not.toHaveBeenCalled();
  });

  it('looks for days before the new start and, with an end, after the new end', async () => {
    const { db, service } = setup();
    await service.assertTimesheetsHold(
      db as never,
      'dep-1',
      before,
      '2026-10-05',
      '2026-12-20',
    );
    const where = (
      db.deploymentTimesheetDay.count.mock.calls[0]![0] as {
        where: { OR: unknown[] };
      }
    ).where;
    expect(where.OR).toEqual([
      { day: { lt: day('2026-10-05') } },
      { day: { gt: day('2026-12-20') } },
    ]);
  });

  it('looks only before the start when the new deployment has no end', async () => {
    const { db, service } = setup();
    await service.assertTimesheetsHold(
      db as never,
      'dep-1',
      before,
      '2026-10-05',
      null,
    );
    const where = (
      db.deploymentTimesheetDay.count.mock.calls[0]![0] as {
        where: { OR: unknown[] };
      }
    ).where;
    expect(where.OR).toEqual([{ day: { lt: day('2026-10-05') } }]);
  });

  it('is 409 when a client-approved month would cover different days, and allows a change outside every approved month', async () => {
    const changed = setup();
    changed.db.deploymentTimesheet.findMany.mockResolvedValue([
      { month: day('2026-10-01') },
    ]);
    await expect(
      changed.service.assertTimesheetsHold(
        changed.db as never,
        'dep-1',
        before,
        '2026-10-05',
        '2026-12-31',
      ),
    ).rejects.toThrow(ConflictException);

    const outside = setup();
    outside.db.deploymentTimesheet.findMany.mockResolvedValue([
      { month: day('2026-11-01') },
    ]);
    await expect(
      outside.service.assertTimesheetsHold(
        outside.db as never,
        'dep-1',
        before,
        '2026-10-05',
        '2026-12-31',
      ),
    ).resolves.toBeUndefined();

    const shortened = setup();
    shortened.db.deploymentTimesheet.findMany.mockResolvedValue([
      { month: day('2026-12-01') },
    ]);
    await expect(
      shortened.service.assertTimesheetsHold(
        shortened.db as never,
        'dep-1',
        before,
        '2026-10-01',
        '2026-12-20',
      ),
    ).rejects.toThrow(/client-approved timesheet would change/);
  });
});

describe('EmployeeDeploymentsService.assertAgreement', () => {
  it('passes for no contract and checks the client owns a given one', async () => {
    const { db, service } = setup();
    await service.assertAgreement('c1', null, db as never);
    await service.assertAgreement('c1', undefined, db as never);
    expect(db.clientAgreement.findFirst).not.toHaveBeenCalled();
    await service.assertAgreement('c1', 'a1', db as never);
    expect(db.clientAgreement.findFirst).toHaveBeenCalledWith({
      where: { id: 'a1', clientId: 'c1', archivedAt: null },
      select: { id: true },
    });
  });
});
