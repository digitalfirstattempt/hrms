import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import type { Role } from '@fa/shared';
import { Prisma } from '../generated/prisma/client.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import {
  assignableScope,
  MAX_ASSIGNEES,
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

describe('RequirementsService rules', () => {
  const row = {
    id: id(20),
    code: 1,
    title: 'Customer support executive',
    openings: 2,
    status: 'OPEN',
    createdAt: new Date('2026-10-09T10:00:00Z'),
    archivedAt: null,
    client: { id: id(30), code: 1, name: 'Deepa Traders' },
    assignments: [],
  };
  let prisma: {
    client: { findFirst: ReturnType<typeof vi.fn> };
    user: { findFirst: ReturnType<typeof vi.fn> };
    requirement: Record<
      'findFirst' | 'findFirstOrThrow' | 'create' | 'update',
      ReturnType<typeof vi.fn>
    >;
    requirementAssignment: Record<
      'findFirst' | 'count' | 'create' | 'delete',
      ReturnType<typeof vi.fn>
    >;
    $queryRaw: ReturnType<typeof vi.fn>;
    $transaction: (fn: (tx: unknown) => Promise<unknown>) => Promise<unknown>;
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
        create: vi.fn().mockResolvedValue(row),
        update: vi.fn().mockResolvedValue(row),
      },
      requirementAssignment: {
        findFirst: vi.fn(),
        count: vi.fn(),
        create: vi.fn(),
        delete: vi.fn(),
      },
      $queryRaw: vi.fn().mockResolvedValue([{ id: id(20) }]),
      // The interactive transaction runs on the same mocks.
      $transaction: (fn) => fn(prisma),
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
    expect(prisma.requirementAssignment.delete).not.toHaveBeenCalled();
  });
});
