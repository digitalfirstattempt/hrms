import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { addDays, indiaDay } from '../common/date-only.js';
import type { PaginationQuery } from '../common/pagination.query.js';
import { Prisma } from '../generated/prisma/client.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { EmployeeAssetsService } from './employee-assets.service.js';

const EMP = '00000000-0000-4000-8000-0000000000e1';
const ASSET = '00000000-0000-4000-8000-0000000000a1';
const ROW = '00000000-0000-4000-8000-0000000000b1';
const owner = {
  agencyId: '00000000-0000-4000-8000-000000000001',
  id: '00000000-0000-4000-8000-000000000001',
  role: 'BOSS' as const,
};
const manager = {
  agencyId: '00000000-0000-4000-8000-000000000001',
  id: '00000000-0000-4000-8000-000000000003',
  role: 'MANAGER' as const,
};
const recruiter = {
  agencyId: '00000000-0000-4000-8000-000000000001',
  id: EMP,
  role: 'RECRUITER' as const,
};
const tl = {
  agencyId: '00000000-0000-4000-8000-000000000001',
  id: '00000000-0000-4000-8000-000000000004',
  role: 'TL' as const,
};

const query = () => ({ page: 1, pageSize: 10 }) as PaginationQuery;

function setup() {
  const tx = {
    $queryRaw: vi.fn().mockResolvedValue([{ id: ASSET }]),
    assetAssignment: {
      findFirst: vi.fn().mockResolvedValue(null),
      create: vi.fn(),
    },
  };
  const prisma = {
    user: { findFirst: vi.fn().mockResolvedValue({ id: EMP }) },
    assetAssignment: {
      findMany: vi.fn().mockResolvedValue([]),
      count: vi.fn().mockResolvedValue(0),
      findFirst: vi.fn(),
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
      findUniqueOrThrow: vi.fn(),
    },
    $transaction: vi.fn((arg: unknown) =>
      typeof arg === 'function'
        ? (arg as (t: typeof tx) => unknown)(tx)
        : Promise.all(arg as Promise<unknown>[]),
    ),
  };
  return {
    prisma,
    tx,
    service: new EmployeeAssetsService(prisma as unknown as PrismaService),
  };
}

describe('EmployeeAssetsService access', () => {
  it('refuses a TL reading another person before looking anyone up', async () => {
    const { prisma, service } = setup();
    await expect(service.list(tl, EMP, query())).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    expect(prisma.user.findFirst).not.toHaveBeenCalled();
  });

  it('lets a person read their own list', async () => {
    const { prisma, service } = setup();
    await service.list(recruiter, EMP, query());
    expect(prisma.user.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({ where: { AND: [{ id: EMP }, {}] } }),
    );
  });

  it('scopes a Manager to their chain with AND, never inside OR', async () => {
    const { prisma, service } = setup();
    await service.list(manager, EMP, query());
    const where = prisma.user.findFirst.mock.calls[0][0].where as {
      AND: unknown[];
    };
    expect(where.AND[0]).toEqual({ id: EMP });
    expect(where.AND[1]).toMatchObject({
      role: { in: ['TL', 'RECRUITER'] },
    });
  });

  it("answers 404 when the person is outside the Manager's reach", async () => {
    const { prisma, service } = setup();
    prisma.user.findFirst.mockResolvedValue(null);
    await expect(service.list(manager, EMP, query())).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });

  it('refuses assign and take back for a role outside ASSET_ROLES, whatever the route says', async () => {
    const { prisma, service } = setup();
    await expect(
      service.assign(tl, EMP, { assetId: ASSET }),
    ).rejects.toBeInstanceOf(ForbiddenException);
    await expect(service.takeBack(tl, EMP, ROW, {})).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    expect(prisma.user.findFirst).not.toHaveBeenCalled();
  });

  it('a Manager reading their own list skips the chain scope; a Manager assigning to themself does not', async () => {
    const { prisma, service } = setup();
    await service.list(manager, manager.id, query());
    expect(prisma.user.findFirst).toHaveBeenLastCalledWith(
      expect.objectContaining({
        where: { AND: [{ id: manager.id }, {}] },
      }),
    );
    prisma.user.findFirst.mockResolvedValue(null);
    await expect(
      service.assign(manager, manager.id, { assetId: ASSET }),
    ).rejects.toBeInstanceOf(NotFoundException);
  });
});

describe('EmployeeAssetsService.assign', () => {
  it('refuses a date in the future', async () => {
    const { service } = setup();
    await expect(
      service.assign(owner, EMP, {
        assetId: ASSET,
        fromDate: addDays(indiaDay(new Date()), 1),
      }),
    ).rejects.toThrow("The assigned date can't be in the future.");
  });

  it('answers 404 for an unknown or archived asset', async () => {
    const { tx, service } = setup();
    tx.$queryRaw.mockResolvedValue([]);
    await expect(
      service.assign(owner, EMP, { assetId: ASSET }),
    ).rejects.toThrow('This asset was not found.');
  });

  it("answers 404, with no holder name, for another agency's asset", async () => {
    const { tx, service } = setup();
    tx.$queryRaw.mockResolvedValue([]);
    await expect(
      service.assign(owner, EMP, { assetId: ASSET }),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(tx.$queryRaw.mock.calls[0]).toContain(owner.agencyId);
    expect(tx.$queryRaw.mock.calls[0].join(' ')).toContain('"agencyId"');
    expect(tx.assetAssignment.findFirst).not.toHaveBeenCalled();
    expect(tx.assetAssignment.create).not.toHaveBeenCalled();
  });

  it('names the holder when the asset is already assigned', async () => {
    const { tx, service } = setup();
    tx.assetAssignment.findFirst.mockResolvedValue({ user: { name: 'Deepa' } });
    await expect(
      service.assign(owner, EMP, { assetId: ASSET }),
    ).rejects.toThrow(
      'This asset is already assigned to Deepa. Take it back before you assign it again.',
    );
    expect(tx.assetAssignment.create).not.toHaveBeenCalled();
  });

  it('turns a lost race on the unique index into the same kind of 409', async () => {
    const { tx, service } = setup();
    tx.assetAssignment.create.mockRejectedValue(
      new Prisma.PrismaClientKnownRequestError('x', {
        code: 'P2002',
        clientVersion: 'test',
      }),
    );
    await expect(
      service.assign(owner, EMP, { assetId: ASSET }),
    ).rejects.toBeInstanceOf(ConflictException);
  });
});

describe('EmployeeAssetsService.takeBack', () => {
  it('answers 409 for an assignment already returned', async () => {
    const { prisma, service } = setup();
    prisma.assetAssignment.findFirst.mockResolvedValue({
      fromDate: new Date('2026-01-01'),
      returnedOn: new Date('2026-01-02'),
    });
    await expect(service.takeBack(owner, EMP, ROW, {})).rejects.toBeInstanceOf(
      ConflictException,
    );
    expect(prisma.assetAssignment.updateMany).not.toHaveBeenCalled();
  });

  it('refuses a return before the start and one in the future', async () => {
    const { prisma, service } = setup();
    prisma.assetAssignment.findFirst.mockResolvedValue({
      fromDate: new Date('2026-01-10'),
      returnedOn: null,
    });
    await expect(
      service.takeBack(owner, EMP, ROW, { returnedOn: '2026-01-09' }),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      service.takeBack(owner, EMP, ROW, {
        returnedOn: addDays(indiaDay(new Date()), 1),
      }),
    ).rejects.toThrow("The return date can't be in the future.");
  });

  it('answers 409 when the guarded update finds the row already returned', async () => {
    const { prisma, service } = setup();
    prisma.assetAssignment.findFirst.mockResolvedValue({
      fromDate: new Date('2026-01-10'),
      returnedOn: null,
    });
    prisma.assetAssignment.updateMany.mockResolvedValue({ count: 0 });
    await expect(service.takeBack(owner, EMP, ROW, {})).rejects.toBeInstanceOf(
      ConflictException,
    );
  });
});

const assignmentRow = (extra: Record<string, unknown> = {}) => ({
  id: ROW,
  fromDate: new Date('2026-12-01'),
  returnedOn: null,
  createdAt: new Date('2026-12-01T05:00:00Z'),
  returnedAt: null,
  asset: { id: ASSET, type: 'LAPTOP', tag: 'LAP-1', serial: 'SN1' },
  assignedBy: { id: owner.id, name: 'Deepa' },
  returnedBy: null,
  ...extra,
});

describe('EmployeeAssetsService.list (more)', () => {
  it('shows open assignments first, then newest, and maps the dates', async () => {
    const { prisma, service } = setup();
    prisma.assetAssignment.findMany.mockResolvedValue([
      assignmentRow(),
      assignmentRow({
        id: 'r2',
        returnedOn: new Date('2026-12-03'),
        returnedAt: new Date('2026-12-03T06:00:00Z'),
        returnedBy: { id: owner.id, name: 'Deepa' },
      }),
    ]);
    prisma.assetAssignment.count.mockResolvedValue(2);
    const page = await service.list(owner, EMP, query());
    expect(prisma.assetAssignment.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { userId: EMP },
        orderBy: [
          { returnedOn: { sort: 'asc', nulls: 'first' } },
          { fromDate: 'desc' },
          { createdAt: 'desc' },
          { id: 'asc' },
        ],
        skip: 0,
        take: 10,
      }),
    );
    expect(prisma.assetAssignment.count).toHaveBeenCalledWith({
      where: { userId: EMP },
    });
    expect(page.items[0]).toMatchObject({
      fromDate: '2026-12-01',
      returnedOn: null,
      assignedAt: '2026-12-01T05:00:00.000Z',
      returnedAt: null,
      returnedBy: null,
    });
    expect(page.items[1]).toMatchObject({
      returnedOn: '2026-12-03',
      returnedAt: '2026-12-03T06:00:00.000Z',
    });
    expect(page.total).toBe(2);
  });

  it('q matches the asset tag or serial; no q adds no asset filter', async () => {
    const { prisma, service } = setup();
    await service.list(owner, EMP, { ...query(), q: 'LAP' });
    expect(
      (prisma.assetAssignment.findMany.mock.calls[0][0] as { where: object })
        .where,
    ).toEqual({
      userId: EMP,
      asset: {
        OR: [
          { tag: { contains: 'LAP', mode: 'insensitive' } },
          { serial: { contains: 'LAP', mode: 'insensitive' } },
        ],
      },
    });
    await service.list(owner, EMP, query());
    expect(
      (prisma.assetAssignment.findMany.mock.calls[1][0] as { where: object })
        .where,
    ).not.toHaveProperty('asset');
  });

  it('refuses a Recruiter reading another person before any lookup', async () => {
    const { prisma, service } = setup();
    const other = { ...recruiter, id: '00000000-0000-4000-8000-0000000000e2' };
    await expect(service.list(other, EMP, query())).rejects.toThrow(
      "You do not have permission to see this person's assets.",
    );
    expect(prisma.user.findFirst).not.toHaveBeenCalled();
  });

  it('is a 404 for an unknown person, even for the Owner', async () => {
    const { prisma, service } = setup();
    prisma.user.findFirst.mockResolvedValue(null);
    await expect(service.list(owner, EMP, query())).rejects.toThrow(
      new NotFoundException('This person was not found.'),
    );
    expect(prisma.assetAssignment.findMany).not.toHaveBeenCalled();
  });

  it('an empty page past the end keeps the real total', async () => {
    const { prisma, service } = setup();
    prisma.assetAssignment.count.mockResolvedValue(4);
    const page = await service.list(owner, EMP, {
      page: 9,
      pageSize: 10,
    } as PaginationQuery);
    expect(page).toEqual({ items: [], total: 4, page: 9, pageSize: 10 });
  });
});

describe('EmployeeAssetsService.assign (more)', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('defaults the date to today in India time (past UTC midnight)', async () => {
    vi.useFakeTimers();
    // 2026-12-05 20:00 UTC is 2026-12-06 01:30 in India.
    vi.setSystemTime(new Date('2026-12-05T20:00:00Z'));
    const { tx, service } = setup();
    tx.assetAssignment.create.mockResolvedValue(assignmentRow());
    const out = await service.assign(manager, EMP, { assetId: ASSET });
    expect(tx.assetAssignment.create).toHaveBeenCalledWith({
      data: {
        assetId: ASSET,
        userId: EMP,
        fromDate: new Date('2026-12-06'),
        assignedById: manager.id,
      },
      select: expect.any(Object),
    });
    expect(out.assignedAt).toBe('2026-12-01T05:00:00.000Z');
  });

  it("accepts today's India day and the UTC day, rejects tomorrow's", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-05T20:00:00Z'));
    const { tx, service } = setup();
    tx.assetAssignment.create.mockResolvedValue(assignmentRow());
    await service.assign(owner, EMP, {
      assetId: ASSET,
      fromDate: '2026-12-06',
    });
    await service.assign(owner, EMP, {
      assetId: ASSET,
      fromDate: '2026-12-05',
    });
    expect(tx.assetAssignment.create).toHaveBeenCalledTimes(2);
    await expect(
      service.assign(owner, EMP, { assetId: ASSET, fromDate: '2026-12-07' }),
    ).rejects.toThrow("The assigned date can't be in the future.");
    expect(tx.assetAssignment.create).toHaveBeenCalledTimes(2);
  });

  it('is a 404 for an archived person and opens no transaction', async () => {
    const { prisma, service } = setup();
    prisma.user.findFirst.mockResolvedValue(null);
    await expect(
      service.assign(owner, EMP, { assetId: ASSET }),
    ).rejects.toThrow(new NotFoundException('This person was not found.'));
    expect(prisma.user.findFirst).toHaveBeenCalledWith({
      where: {
        AND: [{ id: EMP }, { agencyId: owner.agencyId }, { archivedAt: null }],
      },
      select: { id: true },
    });
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('a Manager assigning inside the chain reaches the transaction, scope inside AND', async () => {
    const { prisma, tx, service } = setup();
    tx.assetAssignment.create.mockResolvedValue(assignmentRow());
    await service.assign(manager, EMP, { assetId: ASSET });
    const where = (
      prisma.user.findFirst.mock.calls[0][0] as { where: { AND: unknown[] } }
    ).where;
    expect(where).toEqual({
      AND: [
        { id: EMP },
        {
          role: { in: ['TL', 'RECRUITER'] },
          OR: [
            { reportsToId: manager.id },
            { reportsTo: { reportsToId: manager.id } },
          ],
        },
        { archivedAt: null },
      ],
    });
    expect(prisma.$transaction).toHaveBeenCalledOnce();
  });

  it('maps a lost race to the just-assigned sentence', async () => {
    const { tx, service } = setup();
    tx.assetAssignment.create.mockRejectedValue(
      new Prisma.PrismaClientKnownRequestError('x', {
        code: 'P2002',
        clientVersion: 'test',
      }),
    );
    await expect(
      service.assign(owner, EMP, { assetId: ASSET }),
    ).rejects.toThrow(
      'This asset was just assigned to someone else. Take it back before you assign it again.',
    );
  });

  it('rethrows an unexpected transaction error unchanged', async () => {
    const { tx, service } = setup();
    const boom = new Error('db');
    tx.$queryRaw.mockRejectedValue(boom);
    await expect(service.assign(owner, EMP, { assetId: ASSET })).rejects.toBe(
      boom,
    );
  });
});

describe('EmployeeAssetsService.takeBack (more)', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('defaults the return day to today in India and writes the guarded update', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-05T20:00:00Z'));
    const { prisma, service } = setup();
    prisma.assetAssignment.findFirst.mockResolvedValue({
      fromDate: new Date('2026-12-01'),
      returnedOn: null,
    });
    prisma.assetAssignment.findUniqueOrThrow.mockResolvedValue(
      assignmentRow({
        returnedOn: new Date('2026-12-06'),
        returnedAt: new Date('2026-12-05T20:00:00Z'),
        returnedBy: { id: owner.id, name: 'Deepa' },
      }),
    );
    const out = await service.takeBack(owner, EMP, ROW, {});
    expect(prisma.assetAssignment.findFirst).toHaveBeenCalledWith({
      where: { id: ROW, userId: EMP },
      select: { fromDate: true, returnedOn: true },
    });
    expect(prisma.assetAssignment.updateMany).toHaveBeenCalledWith({
      where: { id: ROW, userId: EMP, returnedOn: null },
      data: {
        returnedOn: new Date('2026-12-06'),
        returnedById: owner.id,
        returnedAt: expect.any(Date),
      },
    });
    expect(prisma.assetAssignment.findUniqueOrThrow).toHaveBeenCalledWith({
      where: { id: ROW },
      select: expect.any(Object),
    });
    expect(out.returnedOn).toBe('2026-12-06');
  });

  it('accepts a return on the assigned day itself', async () => {
    const { prisma, service } = setup();
    prisma.assetAssignment.findFirst.mockResolvedValue({
      fromDate: new Date('2026-01-10'),
      returnedOn: null,
    });
    prisma.assetAssignment.findUniqueOrThrow.mockResolvedValue(assignmentRow());
    await service.takeBack(owner, EMP, ROW, { returnedOn: '2026-01-10' });
    expect(prisma.assetAssignment.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ returnedOn: new Date('2026-01-10') }),
      }),
    );
  });

  it('is a 404 when the assignment belongs to another person', async () => {
    const { prisma, service } = setup();
    prisma.assetAssignment.findFirst.mockResolvedValue(null);
    await expect(service.takeBack(owner, EMP, ROW, {})).rejects.toThrow(
      new NotFoundException('This assignment was not found.'),
    );
    expect(prisma.assetAssignment.updateMany).not.toHaveBeenCalled();
  });

  it('resolves the person before the assignment', async () => {
    const { prisma, service } = setup();
    prisma.user.findFirst.mockResolvedValue(null);
    await expect(service.takeBack(manager, EMP, ROW, {})).rejects.toThrow(
      new NotFoundException('This person was not found.'),
    );
    expect(prisma.assetAssignment.findFirst).not.toHaveBeenCalled();
  });

  it('works for an archived leaver: no archivedAt in the person lookup', async () => {
    const { prisma, service } = setup();
    prisma.assetAssignment.findFirst.mockResolvedValue({
      fromDate: new Date('2026-01-10'),
      returnedOn: null,
    });
    prisma.assetAssignment.findUniqueOrThrow.mockResolvedValue(assignmentRow());
    await service.takeBack(owner, EMP, ROW, { returnedOn: '2026-02-01' });
    expect(prisma.user.findFirst).toHaveBeenCalledWith({
      where: { AND: [{ id: EMP }, { agencyId: owner.agencyId }] },
      select: { id: true },
    });
    expect(prisma.assetAssignment.updateMany).toHaveBeenCalledOnce();
  });

  it('names the assigned day in the before-assigned error', async () => {
    const { prisma, service } = setup();
    prisma.assetAssignment.findFirst.mockResolvedValue({
      fromDate: new Date('2026-01-10'),
      returnedOn: null,
    });
    await expect(
      service.takeBack(owner, EMP, ROW, { returnedOn: '2026-01-09' }),
    ).rejects.toThrow(
      "The return date can't be before it was assigned (10 Jan 2026).",
    );
    expect(prisma.assetAssignment.updateMany).not.toHaveBeenCalled();
  });

  it('uses the already-returned sentence for a closed assignment', async () => {
    const { prisma, service } = setup();
    prisma.assetAssignment.findFirst.mockResolvedValue({
      fromDate: new Date('2026-01-10'),
      returnedOn: new Date('2026-01-11'),
    });
    await expect(service.takeBack(owner, EMP, ROW, {})).rejects.toThrow(
      'This asset was already taken back.',
    );
  });
});

describe('EmployeeAssetsService.assign (holder and scope)', () => {
  it('a Manager assigning inside the chain is told who holds the asset, who may be outside the chain', async () => {
    const { prisma, tx, service } = setup();
    // The holder is looked up by the asset only; the Manager's chain scope applies to the person receiving it.
    tx.assetAssignment.findFirst.mockResolvedValue({ user: { name: 'Deepa' } });
    await expect(
      service.assign(manager, EMP, { assetId: ASSET }),
    ).rejects.toThrow(
      'This asset is already assigned to Deepa. Take it back before you assign it again.',
    );
    expect(tx.assetAssignment.findFirst).toHaveBeenCalledWith({
      where: { assetId: ASSET, returnedOn: null },
      select: { user: { select: { name: true } } },
    });
    expect(tx.assetAssignment.create).not.toHaveBeenCalled();
    const where = (
      prisma.user.findFirst.mock.calls[0][0] as { where: { AND: unknown[] } }
    ).where;
    expect(where.AND).toContainEqual({ archivedAt: null });
  });
});
