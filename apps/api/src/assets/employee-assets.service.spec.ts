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
