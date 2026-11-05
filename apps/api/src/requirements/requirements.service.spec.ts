import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import { ROLES, type Role } from '@fa/shared';
import type { PaginationQuery } from '../common/pagination.query.js';
import { Prisma } from '../generated/prisma/client.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import {
  assignableScope,
  MAX_ASSIGNEES,
  requirementSelect,
  RequirementsService,
} from './requirements.service.js';

const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const caller = (role: Role) => ({ id: id(1), role, reportsToId: null });
const staff = { role: { in: ['TL', 'RECRUITER'] } };

describe('assignableScope', () => {
  it('the Owner may assign any team lead or recruiter', () => {
    expect(assignableScope(caller('BOSS'))).toEqual(staff);
  });

  it('a Manager only those in their own chain', () => {
    expect(assignableScope(caller('MANAGER'))).toEqual({
      AND: [
        staff,
        {
          role: { in: ['TL', 'RECRUITER'] },
          OR: [{ reportsToId: id(1) }, { reportsTo: { reportsToId: id(1) } }],
        },
      ],
    });
  });

  it('a TL themselves and their direct reports', () => {
    expect(assignableScope(caller('TL'))).toEqual({
      AND: [staff, { OR: [{ id: id(1) }, { reportsToId: id(1) }] }],
    });
  });

  it.each<Role>(['RECRUITER', 'ACCOUNTS'])('a %s nobody', (role) => {
    expect(assignableScope(caller(role))).toEqual({ id: { in: [] } });
  });
});

describe('requirementSelect (T-206)', () => {
  it.each<Role>([...ROLES])(
    'selects feePaise only for the Owner, Managers and TLs: %s',
    (role) => {
      expect(requirementSelect({ role }).feePaise).toBe(
        ['BOSS', 'MANAGER', 'TL'].includes(role),
      );
    },
  );

  it('selects the other new fields for every role', () => {
    expect(requirementSelect({ role: 'RECRUITER' })).toMatchObject({
      priority: true,
      location: true,
      description: true,
    });
  });
});

describe('RequirementsService rules', () => {
  const row = {
    id: id(20),
    code: 1,
    title: 'Customer support executive',
    openings: 2,
    status: 'OPEN',
    priority: 'MEDIUM',
    location: 'Pune',
    description: null,
    createdAt: new Date('2026-10-09T10:00:00Z'),
    archivedAt: null,
    archivedBy: null,
    client: { id: id(30), code: 1, name: 'Deepa Traders' },
    assignments: [],
  };
  let prisma: {
    client: { findFirst: ReturnType<typeof vi.fn> };
    user: { findFirst: ReturnType<typeof vi.fn> };
    requirement: Record<
      | 'findFirst'
      | 'findFirstOrThrow'
      | 'findMany'
      | 'count'
      | 'create'
      | 'update'
      | 'updateMany',
      ReturnType<typeof vi.fn>
    >;
    requirementAssignment: Record<
      'findFirst' | 'count' | 'create' | 'deleteMany',
      ReturnType<typeof vi.fn>
    >;
    requirementAssignmentChange: Record<'create', ReturnType<typeof vi.fn>>;
    requirementChange: Record<'create', ReturnType<typeof vi.fn>>;
    $queryRaw: ReturnType<typeof vi.fn>;
    $transaction: (
      arg: ((tx: unknown) => Promise<unknown>) | Promise<unknown>[],
    ) => Promise<unknown>;
  };
  let service: RequirementsService;

  /** `editable` finds the requirement; the locked count inside `assign` sees this many people. */
  const editable = (assignments = 0) => {
    prisma.requirement.findFirst.mockResolvedValueOnce({ id: id(20) });
    prisma.requirementAssignment.count.mockResolvedValueOnce(assignments);
  };

  beforeEach(() => {
    prisma = {
      client: { findFirst: vi.fn() },
      user: { findFirst: vi.fn() },
      requirement: {
        findFirst: vi.fn(),
        findFirstOrThrow: vi.fn().mockResolvedValue(row),
        findMany: vi.fn().mockResolvedValue([row]),
        count: vi.fn().mockResolvedValue(1),
        create: vi.fn().mockResolvedValue(row),
        update: vi.fn().mockResolvedValue(row),
        updateMany: vi.fn().mockResolvedValue({ count: 1 }),
      },
      requirementAssignment: {
        findFirst: vi.fn(),
        count: vi.fn(),
        create: vi.fn(),
        deleteMany: vi.fn().mockResolvedValue({ count: 1 }),
      },
      requirementAssignmentChange: { create: vi.fn() },
      requirementChange: { create: vi.fn() },
      $queryRaw: vi.fn().mockResolvedValue([{ id: id(20) }]),
      // The interactive transaction runs on the same mocks; the batch form awaits each query.
      $transaction: (arg) =>
        Array.isArray(arg) ? Promise.all(arg) : arg(prisma),
    };
    service = new RequirementsService(prisma as unknown as PrismaService);
  });

  it('creates only for an active client in scope, as the caller', async () => {
    prisma.client.findFirst.mockResolvedValueOnce(null);
    const dto = { clientId: id(30), title: 'Deepa', openings: 1 };
    await expect(service.create(caller('MANAGER'), dto)).rejects.toThrow(
      new BadRequestException('Choose an active client that you manage.'),
    );
    expect(prisma.client.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          AND: [{ id: id(30) }, { managerId: id(1) }, { archivedAt: null }],
        },
      }),
    );
    expect(prisma.requirement.create).not.toHaveBeenCalled();

    prisma.client.findFirst.mockResolvedValueOnce({ id: id(30) });
    await service.create(caller('MANAGER'), dto);
    expect(prisma.requirement.create).toHaveBeenCalledWith(
      expect.objectContaining({ data: { ...dto, createdById: id(1) } }),
    );
  });

  it('creates with the details, picking each field instead of spreading the body', async () => {
    prisma.client.findFirst.mockResolvedValueOnce({ id: id(30) });
    const dto = {
      clientId: id(30),
      title: 'Deepa',
      openings: 1,
      priority: 'HIGH' as const,
      location: 'Pune',
      description: 'Night shift.',
      feePaise: 1_500_000,
      createdById: id(99),
    };
    await service.create(caller('BOSS'), dto);
    expect(prisma.requirement.create.mock.calls[0][0].data).toStrictEqual({
      clientId: id(30),
      title: 'Deepa',
      openings: 1,
      status: undefined,
      priority: 'HIGH',
      location: 'Pune',
      description: 'Night shift.',
      feePaise: 1_500_000,
      createdById: id(1),
    });
  });

  it('filters the list by priority and location (any case); q also matches the location', async () => {
    await service.list(caller('BOSS'), {
      page: 1,
      pageSize: 20,
      priority: 'HIGH',
      location: 'pune',
      q: 'Deepa',
    });
    const { where } = prisma.requirement.findMany.mock.calls[0][0];
    const contains = { contains: 'Deepa', mode: 'insensitive' };
    expect(where).toEqual({
      AND: [
        {},
        { archivedAt: null },
        { priority: 'HIGH' },
        { location: { contains: 'pune', mode: 'insensitive' } },
        {
          OR: [
            { title: contains },
            { client: { name: contains } },
            { location: contains },
          ],
        },
      ],
    });
    expect(prisma.requirement.count).toHaveBeenCalledWith({ where });
  });

  it('reads with the caller columns: no fee for a Recruiter', async () => {
    const recruiter = caller('RECRUITER');
    prisma.requirement.findFirst.mockResolvedValueOnce(row);
    await service.findOne(recruiter, id(20));
    expect(prisma.requirement.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({ select: requirementSelect(recruiter) }),
    );
    await service.list(recruiter, { page: 1, pageSize: 20 });
    expect(prisma.requirement.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ select: requirementSelect(recruiter) }),
    );
  });

  it('returns an assignment change with the caller columns', async () => {
    editable();
    prisma.requirementAssignment.findFirst.mockResolvedValueOnce({ id: id(9) });
    await service.unassign(caller('TL'), id(20), id(5));
    expect(prisma.requirement.findFirstOrThrow).toHaveBeenCalledWith({
      where: { id: id(20) },
      select: requirementSelect(caller('TL')),
    });
  });

  it('a write outside the scope, or on an archived requirement, is a 404', async () => {
    prisma.requirement.findFirst.mockResolvedValueOnce(null);
    await expect(
      service.update(caller('MANAGER'), id(20), { title: 'Deepa' }),
    ).rejects.toThrow(NotFoundException);
    expect(prisma.requirement.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          AND: [
            { id: id(20) },
            { client: { managerId: id(1) } },
            { archivedAt: null },
          ],
        },
      }),
    );
    expect(prisma.requirement.update).not.toHaveBeenCalled();
  });

  describe('update writes the change log (T-460, D-067)', () => {
    const before = {
      status: 'OPEN',
      openings: 2,
      priority: 'MEDIUM',
      feePaise: null,
    };

    beforeEach(() => {
      prisma.requirement.findFirst.mockResolvedValueOnce({ id: id(20) });
      prisma.$queryRaw.mockResolvedValueOnce([before]);
    });

    it('a status, openings or fee move writes one row with both sides, by the caller', async () => {
      prisma.requirement.update.mockResolvedValueOnce({
        ...before,
        status: 'CLOSED',
        feePaise: 1_500_000,
      });
      await service.update(caller('MANAGER'), id(20), {
        status: 'CLOSED',
        feePaise: 1_500_000,
      });
      expect(prisma.requirementChange.create).toHaveBeenCalledExactlyOnceWith({
        data: {
          requirementId: id(20),
          fromStatus: 'OPEN',
          toStatus: 'CLOSED',
          fromOpenings: 2,
          toOpenings: 2,
          fromPriority: 'MEDIUM',
          toPriority: 'MEDIUM',
          fromFeePaise: null,
          toFeePaise: 1_500_000,
          changedById: id(1),
        },
      });
      // The response is read again with the caller's columns.
      expect(prisma.requirement.findFirstOrThrow).toHaveBeenCalledWith({
        where: { id: id(20) },
        select: requirementSelect(caller('MANAGER')),
      });
    });

    it('an edit that leaves all four as they were writes no row', async () => {
      prisma.requirement.update.mockResolvedValueOnce(before);
      await service.update(caller('MANAGER'), id(20), {
        title: 'Deepa',
        status: 'OPEN',
      });
      expect(prisma.requirementChange.create).not.toHaveBeenCalled();
    });

    it('a requirement archived before the lock is a 404 and is not written', async () => {
      prisma.$queryRaw.mockReset().mockResolvedValueOnce([]);
      await expect(
        service.update(caller('MANAGER'), id(20), { status: 'CLOSED' }),
      ).rejects.toThrow(NotFoundException);
      expect(prisma.requirement.update).not.toHaveBeenCalled();
      expect(prisma.requirementChange.create).not.toHaveBeenCalled();
    });
  });

  it('archives only an active row, recording the caller as who archived it (T-461)', async () => {
    prisma.requirement.findFirst.mockResolvedValueOnce({ id: id(20) });
    await service.archive(caller('MANAGER'), id(20));
    expect(prisma.requirement.updateMany).toHaveBeenCalledWith({
      where: { id: id(20), archivedAt: null },
      data: { archivedAt: expect.any(Date), archivedById: id(1) },
    });
  });

  it('an archive that lost a race to another archive is a 404', async () => {
    prisma.requirement.findFirst.mockResolvedValueOnce({ id: id(20) });
    prisma.requirement.updateMany.mockResolvedValueOnce({ count: 0 });
    await expect(service.archive(caller('BOSS'), id(20))).rejects.toThrow(
      NotFoundException,
    );
    expect(prisma.requirement.findFirstOrThrow).not.toHaveBeenCalled();
  });

  it('assigns someone the caller may assign, recording who assigned', async () => {
    editable();
    prisma.user.findFirst.mockResolvedValueOnce({ id: id(5) });
    prisma.requirementAssignment.findFirst.mockResolvedValueOnce(null);
    await service.assign(caller('TL'), id(20), { userId: id(5) });
    expect(prisma.user.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          AND: [
            { id: id(5) },
            { archivedAt: null },
            assignableScope(caller('TL')),
          ],
        },
      }),
    );
    expect(prisma.$queryRaw).toHaveBeenCalledOnce();
    expect(prisma.requirementAssignment.count).toHaveBeenCalledWith({
      where: { requirementId: id(20) },
    });
    expect(prisma.requirementAssignment.create).toHaveBeenCalledWith({
      data: { requirementId: id(20), userId: id(5), assignedById: id(1) },
    });
  });

  it('refuses someone outside the assignable scope (400)', async () => {
    editable();
    prisma.user.findFirst.mockResolvedValueOnce(null);
    await expect(
      service.assign(caller('TL'), id(20), { userId: id(5) }),
    ).rejects.toThrow(
      new BadRequestException(
        'Choose yourself or one of your active recruiters.',
      ),
    );
    expect(prisma.requirementAssignment.create).not.toHaveBeenCalled();
  });

  it('refuses a second assignment of the same person (409)', async () => {
    editable();
    prisma.user.findFirst.mockResolvedValueOnce({ id: id(5) });
    prisma.requirementAssignment.findFirst.mockResolvedValueOnce({ id: id(9) });
    await expect(
      service.assign(caller('BOSS'), id(20), { userId: id(5) }),
    ).rejects.toThrow(ConflictException);
  });

  it('loses a race to assign the same person with the same clear 409', async () => {
    editable();
    prisma.user.findFirst.mockResolvedValueOnce({ id: id(5) });
    prisma.requirementAssignment.findFirst.mockResolvedValueOnce(null);
    prisma.requirementAssignment.create.mockRejectedValueOnce(
      new Prisma.PrismaClientKnownRequestError('Unique constraint failed', {
        code: 'P2002',
        clientVersion: '7.10.0',
      }),
    );
    await expect(
      service.assign(caller('BOSS'), id(20), { userId: id(5) }),
    ).rejects.toThrow(
      new ConflictException(
        'This person is already assigned to this requirement.',
      ),
    );
  });

  it('a requirement archived before the lock is a 404', async () => {
    editable();
    prisma.user.findFirst.mockResolvedValueOnce({ id: id(5) });
    prisma.requirementAssignment.findFirst.mockResolvedValueOnce(null);
    prisma.$queryRaw.mockResolvedValueOnce([]);
    await expect(
      service.assign(caller('BOSS'), id(20), { userId: id(5) }),
    ).rejects.toThrow(NotFoundException);
    expect(prisma.requirementAssignment.create).not.toHaveBeenCalled();
  });

  it(`refuses more than ${MAX_ASSIGNEES} people`, async () => {
    editable(MAX_ASSIGNEES);
    prisma.user.findFirst.mockResolvedValueOnce({ id: id(5) });
    prisma.requirementAssignment.findFirst.mockResolvedValueOnce(null);
    await expect(
      service.assign(caller('BOSS'), id(20), { userId: id(5) }),
    ).rejects.toThrow(BadRequestException);
    expect(prisma.requirementAssignment.create).not.toHaveBeenCalled();
  });

  it('removes only an assignment of someone the caller may assign', async () => {
    editable();
    prisma.requirementAssignment.findFirst.mockResolvedValueOnce(null);
    await expect(
      service.unassign(caller('MANAGER'), id(20), id(5)),
    ).rejects.toThrow(new NotFoundException('This assignment was not found.'));
    expect(prisma.requirementAssignment.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          requirementId: id(20),
          userId: id(5),
          user: assignableScope(caller('MANAGER')),
        },
      }),
    );
    expect(prisma.requirementAssignment.deleteMany).not.toHaveBeenCalled();
    expect(prisma.requirementAssignmentChange.create).not.toHaveBeenCalled();
  });

  it('writes an ASSIGNED trail row with the assignment, by the caller', async () => {
    editable();
    prisma.user.findFirst.mockResolvedValueOnce({ id: id(5) });
    prisma.requirementAssignment.findFirst.mockResolvedValueOnce(null);
    await service.assign(caller('TL'), id(20), { userId: id(5) });
    expect(prisma.requirementAssignmentChange.create).toHaveBeenCalledWith({
      data: {
        requirementId: id(20),
        userId: id(5),
        action: 'ASSIGNED',
        changedById: id(1),
      },
    });
  });

  it('deletes the assignment and writes a REMOVED trail row together', async () => {
    editable();
    prisma.requirementAssignment.findFirst.mockResolvedValueOnce({ id: id(9) });
    await service.unassign(caller('MANAGER'), id(20), id(5));
    expect(prisma.requirementAssignment.deleteMany).toHaveBeenCalledWith({
      where: { id: id(9) },
    });
    expect(prisma.requirementAssignmentChange.create).toHaveBeenCalledWith({
      data: {
        requirementId: id(20),
        userId: id(5),
        action: 'REMOVED',
        changedById: id(1),
      },
    });
  });

  it('a removal that lost a race is a 404 and writes no trail row', async () => {
    editable();
    prisma.requirementAssignment.findFirst.mockResolvedValueOnce({ id: id(9) });
    prisma.requirementAssignment.deleteMany.mockResolvedValueOnce({ count: 0 });
    await expect(
      service.unassign(caller('MANAGER'), id(20), id(5)),
    ).rejects.toThrow(NotFoundException);
    expect(prisma.requirementAssignmentChange.create).not.toHaveBeenCalled();
  });
});

describe('RequirementsService: filters, scope and change reads', () => {
  const requirementRow = {
    id: id(20),
    code: 1,
    title: 'Customer support executive',
    openings: 2,
    status: 'OPEN',
    priority: 'MEDIUM',
    location: 'Pune',
    description: null,
    createdAt: new Date('2026-10-09T10:00:00Z'),
    archivedAt: null,
    archivedBy: null,
    client: { id: id(30), code: 1, name: 'Deepa Traders' },
    assignments: [],
  };

  /** The mocks of one service instance: the reads on the change logs live here too. */
  function build() {
    const requirement = {
      findFirst: vi.fn(),
      findFirstOrThrow: vi.fn().mockResolvedValue(requirementRow),
      findMany: vi.fn().mockResolvedValue([requirementRow]),
      count: vi.fn().mockResolvedValue(1),
      create: vi.fn(),
      update: vi.fn().mockResolvedValue({
        status: 'OPEN',
        openings: 2,
        priority: 'HIGH',
        feePaise: null,
      }),
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
    };
    const prisma = {
      client: { findFirst: vi.fn() },
      user: { findFirst: vi.fn() },
      requirement,
      requirementAssignment: {
        findFirst: vi.fn(),
        count: vi.fn().mockResolvedValue(0),
        create: vi.fn(),
        deleteMany: vi.fn().mockResolvedValue({ count: 1 }),
      },
      requirementAssignmentChange: {
        create: vi.fn(),
        findMany: vi.fn().mockResolvedValue([
          {
            id: id(41),
            action: 'REMOVED',
            user: { id: id(5), name: 'Deepa', role: 'RECRUITER' },
            changedBy: { id: id(1), name: 'Deepa', role: 'BOSS' },
            createdAt: new Date('2026-10-12T08:00:00Z'),
          },
        ]),
        count: vi.fn().mockResolvedValue(1),
      },
      requirementChange: {
        create: vi.fn(),
        findMany: vi.fn().mockResolvedValue([
          {
            id: id(42),
            fromStatus: 'OPEN',
            toStatus: 'ON_HOLD',
            fromOpenings: 2,
            toOpenings: 2,
            fromPriority: 'MEDIUM',
            toPriority: 'MEDIUM',
            fromFeePaise: null,
            toFeePaise: 1_000_000,
            changedBy: { id: id(1), name: 'Deepa', role: 'BOSS' },
            createdAt: new Date('2026-10-13T08:00:00Z'),
          },
        ]),
        count: vi.fn().mockResolvedValue(1),
      },
      $queryRaw: vi.fn().mockResolvedValue([{ id: id(20) }]),
      // The interactive form runs on this same object; the batch form awaits each query.
      $transaction(arg: Promise<unknown>[] | ((t: unknown) => unknown)) {
        return Array.isArray(arg) ? Promise.all(arg) : arg(this);
      },
    };
    return {
      prisma,
      service: new RequirementsService(prisma as unknown as PrismaService),
    };
  }

  it('filters the list by client, status and assignee', async () => {
    const { prisma, service } = build();
    await service.list(caller('BOSS'), {
      page: 3,
      pageSize: 10,
      clientId: id(30),
      status: 'ON_HOLD',
      assigneeId: id(5),
    });
    const { where, skip, take } = prisma.requirement.findMany.mock.calls[0][0];
    expect(where.AND).toEqual([
      {},
      { archivedAt: null },
      { clientId: id(30) },
      { status: 'ON_HOLD' },
      { assignments: { some: { userId: id(5) } } },
    ]);
    expect({ skip, take }).toEqual({ skip: 20, take: 10 });
  });

  it('is 404 for a requirement outside the caller scope on read', async () => {
    const { prisma, service } = build();
    prisma.requirement.findFirst.mockResolvedValueOnce(null);
    await expect(service.findOne(caller('MANAGER'), id(20))).rejects.toThrow(
      new NotFoundException('This requirement was not found.'),
    );
  });

  it('returns the archive time and person, and the assignments as the caller sees them', async () => {
    const { prisma, service } = build();
    prisma.requirement.findFirst.mockResolvedValueOnce({ id: id(20) });
    prisma.requirement.findFirstOrThrow.mockResolvedValueOnce({
      ...requirementRow,
      archivedAt: new Date('2026-10-15T09:00:00Z'),
      archivedBy: { id: id(1), name: 'Deepa', role: 'BOSS' },
      assignments: [
        {
          createdAt: new Date('2026-10-10T09:00:00Z'),
          user: { id: id(5), name: 'Deepa', role: 'RECRUITER' },
          assignedBy: { id: id(1), name: 'Deepa', role: 'BOSS' },
        },
      ],
    });
    const response = await service.archive(caller('BOSS'), id(20));
    expect(response.archivedAt).toBe('2026-10-15T09:00:00.000Z');
    expect(response.archivedBy).toEqual({
      id: id(1),
      name: 'Deepa',
      role: 'BOSS',
    });
    expect(response.assignments).toEqual([
      {
        user: { id: id(5), name: 'Deepa', role: 'RECRUITER' },
        assignedBy: { id: id(1), name: 'Deepa', role: 'BOSS' },
        assignedAt: '2026-10-10T09:00:00.000Z',
      },
    ]);
  });

  it('creates only for an active client, and the Owner gets the Owner sentence', async () => {
    const { prisma, service } = build();
    prisma.client.findFirst.mockResolvedValueOnce(null);
    await expect(
      service.create(caller('BOSS'), {
        clientId: id(30),
        title: 'Deepa',
        openings: 1,
      }),
    ).rejects.toThrow(new BadRequestException('Choose an active client.'));
    expect(prisma.requirement.create).not.toHaveBeenCalled();
  });

  it.each([
    ['MANAGER', 'Choose an active team lead or recruiter from your own team.'],
    ['TL', 'Choose yourself or one of your active recruiters.'],
    ['BOSS', 'Choose an active team lead or recruiter.'],
  ] as const)(
    'refuses an unassignable person with the %s sentence (400)',
    async (role, sentence) => {
      const { prisma, service } = build();
      prisma.requirement.findFirst.mockResolvedValueOnce({ id: id(20) });
      prisma.user.findFirst.mockResolvedValueOnce(null);
      await expect(
        service.assign(caller(role), id(20), { userId: id(5) }),
      ).rejects.toThrow(new BadRequestException(sentence));
      expect(prisma.requirementAssignment.create).not.toHaveBeenCalled();
    },
  );

  it('rethrows an unexpected write error instead of calling it a duplicate', async () => {
    const { prisma, service } = build();
    prisma.requirement.findFirst.mockResolvedValueOnce({ id: id(20) });
    prisma.user.findFirst.mockResolvedValueOnce({ id: id(5) });
    prisma.requirementAssignment.create.mockRejectedValueOnce(
      new Error('connection lost'),
    );
    await expect(
      service.assign(caller('BOSS'), id(20), { userId: id(5) }),
    ).rejects.toThrow('connection lost');
    expect(prisma.requirementAssignmentChange.create).not.toHaveBeenCalled();
  });

  it('is 404 when the person to remove has no assignment on this requirement', async () => {
    const { prisma, service } = build();
    prisma.requirement.findFirst.mockResolvedValueOnce({ id: id(20) });
    prisma.requirementAssignment.findFirst.mockResolvedValueOnce(null);
    await expect(
      service.unassign(caller('BOSS'), id(20), id(5)),
    ).rejects.toThrow(new NotFoundException('This assignment was not found.'));
    expect(prisma.requirementAssignment.deleteMany).not.toHaveBeenCalled();
  });

  it('writes the update row when only the priority moves, with both sides', async () => {
    const { prisma, service } = build();
    prisma.requirement.findFirst.mockResolvedValueOnce({ id: id(20) });
    prisma.$queryRaw.mockResolvedValueOnce([
      { status: 'OPEN', openings: 2, priority: 'MEDIUM', feePaise: null },
    ]);
    await service.update(caller('BOSS'), id(20), { priority: 'HIGH' });
    expect(prisma.requirementChange.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        fromPriority: 'MEDIUM',
        toPriority: 'HIGH',
        changedById: id(1),
      }),
    });
  });

  it('lists the assignment trail newest first, paged, with ISO dates', async () => {
    const { prisma, service } = build();
    prisma.requirement.findFirst.mockResolvedValueOnce({ id: id(20) });
    const page = await service.assignmentChanges(caller('TL'), id(20), {
      page: 2,
      pageSize: 5,
    } as PaginationQuery);
    expect(
      prisma.requirementAssignmentChange.findMany.mock.calls[0][0],
    ).toMatchObject({
      where: { requirementId: id(20) },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      skip: 5,
      take: 5,
    });
    expect(page).toEqual({
      items: [
        {
          id: id(41),
          action: 'REMOVED',
          user: { id: id(5), name: 'Deepa', role: 'RECRUITER' },
          changedBy: { id: id(1), name: 'Deepa', role: 'BOSS' },
          createdAt: '2026-10-12T08:00:00.000Z',
        },
      ],
      total: 1,
      page: 2,
      pageSize: 5,
    });
  });

  it('is 404 for the assignment trail of a requirement outside scope', async () => {
    const { prisma, service } = build();
    prisma.requirement.findFirst.mockResolvedValueOnce(null);
    await expect(
      service.assignmentChanges(caller('RECRUITER'), id(20), {
        page: 1,
        pageSize: 20,
      } as PaginationQuery),
    ).rejects.toThrow(NotFoundException);
    expect(prisma.requirementAssignmentChange.findMany).not.toHaveBeenCalled();
  });

  it('lists the status and fee log newest first, with both sides of each change', async () => {
    const { prisma, service } = build();
    prisma.requirement.findFirst.mockResolvedValueOnce({ id: id(20) });
    const page = await service.changes(caller('BOSS'), id(20), {
      page: 1,
      pageSize: 20,
    } as PaginationQuery);
    expect(prisma.requirementChange.findMany.mock.calls[0][0]).toMatchObject({
      where: { requirementId: id(20) },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    });
    expect(page.items[0]).toMatchObject({
      fromStatus: 'OPEN',
      toStatus: 'ON_HOLD',
      fromFeePaise: null,
      toFeePaise: 1_000_000,
      createdAt: '2026-10-13T08:00:00.000Z',
    });
    expect(page.total).toBe(1);
  });

  it('is 404 for the change log of a requirement outside scope', async () => {
    const { prisma, service } = build();
    prisma.requirement.findFirst.mockResolvedValueOnce(null);
    await expect(
      service.changes(caller('TL'), id(20), {
        page: 1,
        pageSize: 20,
      } as PaginationQuery),
    ).rejects.toThrow(NotFoundException);
    expect(prisma.requirementChange.findMany).not.toHaveBeenCalled();
  });
});
