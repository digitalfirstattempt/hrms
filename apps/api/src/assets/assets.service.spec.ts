import {
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import type { PaginationQuery } from '../common/pagination.query.js';
import { Prisma } from '../generated/prisma/client.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { AssetsService } from './assets.service.js';
import type { ListAssetsQuery } from './dto/list-assets.query.js';

const OTHER_AGENCY = '00000000-0000-4000-8000-0000000000f2';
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
          agencyId: manager.agencyId,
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

const owner = {
  agencyId: '00000000-0000-4000-8000-000000000001',
  id: '00000000-0000-4000-8000-0000000000b0',
  role: 'BOSS' as const,
};
const teamLead = {
  agencyId: '00000000-0000-4000-8000-000000000001',
  id: '00000000-0000-4000-8000-0000000000c1',
  role: 'TL' as const,
};

const assetRow = (extra: Record<string, unknown> = {}) => ({
  id: ASSET,
  type: 'LAPTOP',
  tag: 'LAP-1',
  serial: null,
  notes: null,
  createdAt: new Date('2026-10-01T10:00:00Z'),
  assignments: [],
  ...extra,
});

const NO_ACCESS = 'You do not have permission to manage assets.';

describe('AssetsService (more)', () => {
  describe('roles', () => {
    it('lets the Owner and a Manager list, add and archive', async () => {
      for (const caller of [owner, manager]) {
        const { prisma, service } = setup();
        prisma.asset.create.mockResolvedValue(assetRow());
        await expect(service.list(caller, query())).resolves.toBeDefined();
        await expect(
          service.create(caller, { type: 'LAPTOP', tag: 'LAP-1' }),
        ).resolves.toBeDefined();
        await expect(service.archive(caller, ASSET)).resolves.toBeUndefined();
      }
    });

    it.each([
      ['RECRUITER', recruiter],
      ['TL', teamLead],
    ])(
      'refuses a %s with the exact sentence and touches no data',
      async (_n, caller) => {
        const { prisma, tx, service } = setup();
        await expect(service.list(caller, query())).rejects.toThrow(
          new ForbiddenException(NO_ACCESS),
        );
        await expect(
          service.create(caller, { type: 'LAPTOP', tag: 'LAP-1' }),
        ).rejects.toThrow(new ForbiddenException(NO_ACCESS));
        await expect(service.archive(caller, ASSET)).rejects.toThrow(
          new ForbiddenException(NO_ACCESS),
        );
        expect(prisma.$transaction).not.toHaveBeenCalled();
        expect(prisma.asset.findFirst).not.toHaveBeenCalled();
        expect(prisma.asset.create).not.toHaveBeenCalled();
        expect(tx.asset.update).not.toHaveBeenCalled();
      },
    );
  });

  describe('list', () => {
    it('filters by type and counts with the same where', async () => {
      const { prisma, service } = setup();
      await service.list(manager, query({ type: 'LAPTOP' }));
      const where = {
        agencyId: manager.agencyId,
        archivedAt: null,
        type: 'LAPTOP',
      };
      expect(prisma.asset.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where,
          orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
          skip: 0,
          take: 10,
        }),
      );
      expect(prisma.asset.count).toHaveBeenCalledWith({ where });
    });

    it('available true means no open assignment; unset adds no assignments key', async () => {
      const { prisma, service } = setup();
      await service.list(manager, query({ available: true }));
      expect(
        (prisma.asset.findMany.mock.calls[0][0] as { where: object }).where,
      ).toEqual({
        agencyId: manager.agencyId,
        archivedAt: null,
        assignments: { none: { returnedOn: null } },
      });
      await service.list(manager, query());
      const plain = (
        prisma.asset.findMany.mock.calls[1][0] as { where: object }
      ).where;
      expect(plain).toEqual({ agencyId: manager.agencyId, archivedAt: null });
      expect(plain).not.toHaveProperty('assignments');
    });

    it('q matches tag or serial case-insensitively', async () => {
      const { prisma, service } = setup();
      await service.list(manager, query({ q: 'lap' }));
      expect(
        (prisma.asset.findMany.mock.calls[0][0] as { where: object }).where,
      ).toEqual({
        agencyId: manager.agencyId,
        archivedAt: null,
        OR: [
          { tag: { contains: 'lap', mode: 'insensitive' } },
          { serial: { contains: 'lap', mode: 'insensitive' } },
        ],
      });
    });

    it('keeps archivedAt null together with type, availability and q', async () => {
      const { prisma, service } = setup();
      await service.list(
        manager,
        query({ type: 'LAPTOP', available: true, q: 'x' }),
      );
      const where = (
        prisma.asset.findMany.mock.calls[0][0] as {
          where: Record<string, unknown>;
        }
      ).where;
      expect(where).toMatchObject({
        agencyId: manager.agencyId,
        archivedAt: null,
        type: 'LAPTOP',
        assignments: { none: { returnedOn: null } },
      });
      expect(where.OR).toHaveLength(2);
    });

    it('holder is null when nothing is open; a page past the end is empty', async () => {
      const { prisma, service } = setup();
      prisma.asset.findMany.mockResolvedValue([assetRow()]);
      prisma.asset.count.mockResolvedValue(1);
      const one = await service.list(manager, query());
      expect(one.items[0]?.holder).toBeNull();
      expect(one.items[0]?.createdAt).toBe('2026-10-01T10:00:00.000Z');
      prisma.asset.findMany.mockResolvedValue([]);
      prisma.asset.count.mockResolvedValue(3);
      const past = await service.list(manager, query({ page: 9 }));
      expect(past).toEqual({ items: [], total: 3, page: 9, pageSize: 10 });
      expect(
        (prisma.asset.findMany.mock.calls[1][0] as { skip: number }).skip,
      ).toBe(80);
    });
  });

  describe('create', () => {
    it('writes null serial and notes when omitted, and the caller as creator', async () => {
      const { prisma, service } = setup();
      prisma.asset.create.mockResolvedValue(assetRow());
      const out = await service.create(manager, {
        type: 'LAPTOP',
        tag: 'LAP-1',
      });
      expect(prisma.asset.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: {
            agencyId: manager.agencyId,
            type: 'LAPTOP',
            tag: 'LAP-1',
            serial: null,
            notes: null,
            createdById: manager.id,
          },
        }),
      );
      expect(out).toMatchObject({
        id: ASSET,
        holder: null,
        createdAt: '2026-10-01T10:00:00.000Z',
      });
    });

    it('keeps a given serial and notes', async () => {
      const { prisma, service } = setup();
      prisma.asset.create.mockResolvedValue(assetRow());
      await service.create(manager, {
        type: 'LAPTOP',
        tag: 'LAP-2',
        serial: 'SN9',
        notes: 'Office',
      });
      expect(
        (prisma.asset.create.mock.calls[0][0] as { data: object }).data,
      ).toMatchObject({ serial: 'SN9', notes: 'Office' });
    });

    it('the duplicate check only looks at live assets', async () => {
      const { prisma, service } = setup();
      prisma.asset.create.mockResolvedValue(assetRow());
      await service.create(manager, { type: 'LAPTOP', tag: 'LAP-1' });
      expect(prisma.asset.findFirst).toHaveBeenCalledWith({
        where: {
          agencyId: manager.agencyId,
          tag: 'LAP-1',
          archivedAt: null,
        },
        select: { id: true },
      });
      expect(prisma.asset.create).toHaveBeenCalledOnce();
    });

    it('the same tag in another agency is not a clash: the check and the write carry that agency', async () => {
      const { prisma, service } = setup();
      prisma.asset.create.mockResolvedValue(assetRow());
      const other = { ...manager, agencyId: OTHER_AGENCY };
      await service.create(other, { type: 'LAPTOP', tag: 'LAP-1' });
      expect(prisma.asset.findFirst).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { agencyId: OTHER_AGENCY, tag: 'LAP-1', archivedAt: null },
        }),
      );
      expect(
        (prisma.asset.create.mock.calls[0][0] as { data: object }).data,
      ).toMatchObject({ agencyId: OTHER_AGENCY });
    });

    it('rethrows an error that is not a unique violation unchanged', async () => {
      const { prisma, service } = setup();
      const boom = new Error('db down');
      prisma.asset.create.mockRejectedValue(boom);
      await expect(
        service.create(manager, { type: 'LAPTOP', tag: 'LAP-1' }),
      ).rejects.toBe(boom);
    });
  });

  describe('archive', () => {
    it('records who and when, and returns nothing', async () => {
      const { tx, service } = setup();
      await expect(service.archive(manager, ASSET)).resolves.toBeUndefined();
      expect(tx.asset.update).toHaveBeenCalledWith({
        where: { id: ASSET, agencyId: manager.agencyId },
        data: { archivedAt: expect.any(Date), archivedById: manager.id },
      });
    });

    it('is a 404 for a missing or archived asset and checks no holder', async () => {
      const { tx, service } = setup();
      tx.$queryRaw.mockResolvedValue([]);
      await expect(service.archive(manager, ASSET)).rejects.toThrow(
        'This asset was not found.',
      );
      expect(tx.assetAssignment.findFirst).not.toHaveBeenCalled();
      expect(tx.asset.update).not.toHaveBeenCalled();
    });

    it("locks the asset only inside the caller agency, so another agency's asset is a 404", async () => {
      const { tx, service } = setup();
      tx.$queryRaw.mockResolvedValue([]);
      const other = { ...manager, agencyId: OTHER_AGENCY };
      await expect(service.archive(other, ASSET)).rejects.toBeInstanceOf(
        NotFoundException,
      );
      expect(tx.$queryRaw.mock.calls[0]).toContain(OTHER_AGENCY);
      expect(tx.$queryRaw.mock.calls[0].join(' ')).toContain('"agencyId"');
      expect(tx.assetAssignment.findFirst).not.toHaveBeenCalled();
      expect(tx.asset.update).not.toHaveBeenCalled();
    });

    it('only an open assignment of this asset blocks it', async () => {
      const { tx, service } = setup();
      await service.archive(manager, ASSET);
      expect(tx.assetAssignment.findFirst).toHaveBeenCalledWith({
        where: { assetId: ASSET, returnedOn: null },
        select: { id: true },
      });
      expect(tx.asset.update).toHaveBeenCalledOnce();
    });

    it('answers the take-back sentence when someone holds it', async () => {
      const { tx, service } = setup();
      tx.assetAssignment.findFirst.mockResolvedValue({ id: 'x' });
      await expect(service.archive(manager, ASSET)).rejects.toThrow(
        'Take this asset back from the person who holds it before you archive it.',
      );
    });
  });
});

describe('AssetsService.list (filter edges)', () => {
  it('type and available false together AND both filters in the one where that counts too', async () => {
    const { prisma, service } = setup();
    await service.list(owner, query({ type: 'LAPTOP', available: false }));
    const where = {
      agencyId: manager.agencyId,
      archivedAt: null,
      type: 'LAPTOP',
      assignments: { some: { returnedOn: null } },
    };
    expect(prisma.asset.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where }),
    );
    expect(prisma.asset.count).toHaveBeenCalledWith({ where });
  });

  it('a whitespace-only q is matched literally, not trimmed', async () => {
    const { prisma, service } = setup();
    await service.list(owner, query({ q: '   ' }));
    expect(
      (prisma.asset.findMany.mock.calls[0][0] as { where: object }).where,
    ).toEqual({
      agencyId: manager.agencyId,
      archivedAt: null,
      OR: [
        { tag: { contains: '   ', mode: 'insensitive' } },
        { serial: { contains: '   ', mode: 'insensitive' } },
      ],
    });
  });
});
