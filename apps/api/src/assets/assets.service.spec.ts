import { ConflictException, ForbiddenException } from '@nestjs/common';
import type { PaginationQuery } from '../common/pagination.query.js';
import { Prisma } from '../generated/prisma/client.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { AssetsService } from './assets.service.js';
import type { ListAssetsQuery } from './dto/list-assets.query.js';

const ASSET = '00000000-0000-4000-8000-0000000000a1';
const manager = {
  agencyId: '00000000-0000-4000-8000-000000000001',
  id: '00000000-0000-4000-8000-000000000003',
  role: 'MANAGER' as const,
};
const recruiter = {
  agencyId: '00000000-0000-4000-8000-000000000001',
  id: '00000000-0000-4000-8000-0000000000e1',
  role: 'RECRUITER' as const,
};

const query = (extra: Partial<ListAssetsQuery> = {}) =>
  ({ page: 1, pageSize: 10, ...extra }) as PaginationQuery & ListAssetsQuery;

function setup() {
  const tx = {
    $queryRaw: vi.fn().mockResolvedValue([{ id: ASSET }]),
    assetAssignment: { findFirst: vi.fn().mockResolvedValue(null) },
    asset: { update: vi.fn() },
  };
  const prisma = {
    asset: {
      findMany: vi.fn().mockResolvedValue([]),
      count: vi.fn().mockResolvedValue(0),
      findFirst: vi.fn().mockResolvedValue(null),
      create: vi.fn(),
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
    service: new AssetsService(prisma as unknown as PrismaService),
  };
}

describe('AssetsService', () => {
  it('refuses every method for a role outside ASSET_ROLES', async () => {
    const { service } = setup();
    await expect(service.list(recruiter, query())).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    await expect(
      service.create(recruiter, { type: 'LAPTOP', tag: 'LAP-1' }),
    ).rejects.toBeInstanceOf(ForbiddenException);
    await expect(service.archive(recruiter, ASSET)).rejects.toBeInstanceOf(
      ForbiddenException,
    );
  });

  it('lists live assets only and maps the holder', async () => {
    const { prisma, service } = setup();
    prisma.asset.findMany.mockResolvedValue([
      {
        id: ASSET,
        type: 'LAPTOP',
        tag: 'LAP-1',
        serial: null,
        notes: null,
        createdAt: new Date('2026-10-01T10:00:00Z'),
        assignments: [{ user: { id: recruiter.id, name: 'Deepa' } }],
      },
    ]);
    prisma.asset.count.mockResolvedValue(1);
    const page = await service.list(manager, query({ available: false }));
    expect(page.items[0].holder).toEqual({ id: recruiter.id, name: 'Deepa' });
    expect(prisma.asset.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          archivedAt: null,
          assignments: { some: { returnedOn: null } },
        },
      }),
    );
  });

  it('answers 409 for a tag already in use, also when the unique index catches the race', async () => {
    const { prisma, service } = setup();
    prisma.asset.findFirst.mockResolvedValue({ id: ASSET });
    await expect(
      service.create(manager, { type: 'LAPTOP', tag: 'LAP-1' }),
    ).rejects.toThrow('An asset with this tag already exists.');
    prisma.asset.findFirst.mockResolvedValue(null);
    prisma.asset.create.mockRejectedValue(
      new Prisma.PrismaClientKnownRequestError('x', {
        code: 'P2002',
        clientVersion: 'test',
      }),
    );
    await expect(
      service.create(manager, { type: 'LAPTOP', tag: 'LAP-1' }),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('will not archive an asset someone holds', async () => {
    const { tx, service } = setup();
    tx.assetAssignment.findFirst.mockResolvedValue({ id: 'x' });
    await expect(service.archive(manager, ASSET)).rejects.toBeInstanceOf(
      ConflictException,
    );
    expect(tx.asset.update).not.toHaveBeenCalled();
  });
});
