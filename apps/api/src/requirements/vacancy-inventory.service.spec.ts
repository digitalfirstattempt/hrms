import { UnprocessableEntityException } from '@nestjs/common';
import type { Role } from '@fa/shared';
import { requirementScope } from '../common/data-scope.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import type { VacancyInventoryQuery } from './dto/vacancy-inventory.query.js';
import { JOINED_LIVE } from './filled-rule.js';
import {
  MAX_INVENTORY_REQUIREMENTS,
  VacancyInventoryService,
} from './vacancy-inventory.service.js';

const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const caller = (role: Role = 'MANAGER') => ({
  id: id(1),
  role,
  reportsToId: null,
  agencyId: id(900),
});
const query = (over: Partial<VacancyInventoryQuery> = {}) =>
  ({ page: 1, pageSize: 20, ...over }) as VacancyInventoryQuery;

type Row = {
  id: string;
  clientId: string;
  status: 'OPEN' | 'ON_HOLD' | 'CLOSED';
  openings: number;
  joined: number;
};
const dbRow = (r: Row) => ({
  id: r.id,
  clientId: r.clientId,
  status: r.status,
  openings: r.openings,
  _count: { submissions: r.joined },
});
const job = (n: number, clientN: number, over: Partial<Row> = {}): Row => ({
  id: id(100 + n),
  clientId: id(200 + clientN),
  status: 'OPEN',
  openings: 2,
  joined: 0,
  ...over,
});
const client = (n: number, name: string) => ({
  id: id(200 + n),
  code: `CLI-000${n}`,
  name,
});

function setup() {
  const tx = {
    requirement: { findMany: vi.fn().mockResolvedValue([]) },
    client: { findMany: vi.fn().mockResolvedValue([]) },
  };
  const prisma = { ...tx, $transaction: vi.fn() };
  const service = new VacancyInventoryService(
    prisma as unknown as PrismaService,
  );
  return { service, prisma, tx };
}

describe('VacancyInventoryService (T-838)', () => {
  it('holds no transaction: every read is its own short query', async () => {
    const { service, prisma } = setup();
    await service.inventory(caller(), query());
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  describe('where', () => {
    it('no filters: the scope and live requirements only', async () => {
      const { service, tx } = setup();
      const asked = caller('TL');
      await service.inventory(asked, query());
      expect(tx.requirement.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { AND: [requirementScope(asked), { archivedAt: null }] },
        }),
      );
    });

    it('a client filter adds the client id', async () => {
      const { service, tx } = setup();
      const asked = caller();
      await service.inventory(asked, query({ clientId: id(201) }));
      expect(tx.requirement.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            AND: [
              requirementScope(asked),
              { archivedAt: null },
              { clientId: id(201) },
            ],
          },
        }),
      );
    });

    it('a search adds a case-insensitive client-name match, next to the client filter', async () => {
      const { service, tx } = setup();
      const asked = caller();
      await service.inventory(
        asked,
        query({
          q: 'acme',
          clientId: id(201),
        } as Partial<VacancyInventoryQuery>),
      );
      expect(tx.requirement.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            AND: [
              requirementScope(asked),
              { archivedAt: null },
              { clientId: id(201) },
              { client: { name: { contains: 'acme', mode: 'insensitive' } } },
            ],
          },
        }),
      );
    });

    it('counts the live Joined candidates of each requirement with the same definition as joinedCount', async () => {
      const { service, tx } = setup();
      await service.inventory(caller(), query());
      const args = tx.requirement.findMany.mock.calls[0]![0] as {
        select: { _count: unknown };
      };
      expect(args.select._count).toEqual({
        select: { submissions: { where: JOINED_LIVE } },
      });
    });
  });

  describe('sums', () => {
    it('nothing in scope: zero totals, no items and no clients read', async () => {
      const { service, tx } = setup();
      const page = await service.inventory(caller(), query());
      expect(page.items).toEqual([]);
      expect(page.total).toBe(0);
      expect(page.totals).toEqual({
        jobs: 0,
        openings: 0,
        open: 0,
        filled: 0,
        onHold: 0,
        cancelled: 0,
      });
      expect(tx.client.findMany).toHaveBeenCalledWith(
        expect.objectContaining({ where: { id: { in: [] } } }),
      );
    });

    it('splits openings by state per client; the totals are the sum of the clients', async () => {
      const { service, tx } = setup();
      tx.requirement.findMany.mockResolvedValueOnce(
        [
          job(1, 1, { openings: 3, joined: 1 }), // 1 filled, 2 open
          job(2, 1, { status: 'ON_HOLD', openings: 2 }), // 2 on hold
          job(3, 2, { status: 'CLOSED', openings: 4, joined: 1 }), // 1 filled, 3 cancelled
        ].map(dbRow),
      );
      tx.client.findMany.mockResolvedValueOnce([
        client(1, 'Deepa Traders'),
        client(2, 'Deepa Works'),
      ]);
      const page = await service.inventory(caller(), query());
      expect(page.totals).toEqual({
        jobs: 3,
        openings: 9,
        open: 2,
        filled: 2,
        onHold: 2,
        cancelled: 3,
      });
      expect(page.items).toEqual([
        {
          client: client(1, 'Deepa Traders'),
          jobs: 2,
          openings: 5,
          open: 2,
          filled: 1,
          onHold: 2,
          cancelled: 0,
        },
        {
          client: client(2, 'Deepa Works'),
          jobs: 1,
          openings: 4,
          open: 0,
          filled: 1,
          onHold: 0,
          cancelled: 3,
        },
      ]);
      const sum = (k: 'jobs' | 'openings' | 'open' | 'filled') =>
        page.items.reduce((n, i) => n + i[k], 0);
      expect(sum('jobs')).toBe(page.totals.jobs);
      expect(sum('openings')).toBe(page.totals.openings);
      expect(sum('open')).toBe(page.totals.open);
      expect(sum('filled')).toBe(page.totals.filled);
    });

    it('joined candidates beyond the openings never fill more than the openings', async () => {
      const { service, tx } = setup();
      tx.requirement.findMany.mockResolvedValueOnce([
        dbRow(job(1, 1, { openings: 2, joined: 5 })),
      ]);
      tx.client.findMany.mockResolvedValueOnce([client(1, 'Deepa Traders')]);
      const page = await service.inventory(caller(), query());
      expect(page.totals).toMatchObject({ openings: 2, filled: 2, open: 0 });
    });
  });

  describe('chunks', () => {
    const many = (from: number, n: number) =>
      Array.from({ length: n }, (_, i) =>
        dbRow(job(from + i, 1, { openings: 1 })),
      );

    it('reads 500 at a time by id and continues after the last id until a short chunk', async () => {
      const { service, tx } = setup();
      const first = many(0, 500);
      tx.requirement.findMany
        .mockResolvedValueOnce(first)
        .mockResolvedValueOnce(many(500, 3));
      const page = await service.inventory(caller(), query());
      expect(tx.requirement.findMany).toHaveBeenCalledTimes(2);
      const a = tx.requirement.findMany.mock.calls[0]![0] as Record<
        string,
        unknown
      >;
      const b = tx.requirement.findMany.mock.calls[1]![0] as Record<
        string,
        unknown
      >;
      expect(a).toMatchObject({ take: 500, orderBy: { id: 'asc' } });
      expect(a).not.toHaveProperty('cursor');
      expect(b).toMatchObject({
        take: 500,
        skip: 1,
        cursor: { id: first[499]!.id },
      });
      expect(page.totals.jobs).toBe(503);
      expect(page.totals.openings).toBe(503);
    });

    it('exactly 500 rows triggers one more read, which ends on an empty chunk', async () => {
      const { service, tx } = setup();
      tx.requirement.findMany
        .mockResolvedValueOnce(many(0, 500))
        .mockResolvedValueOnce([]);
      const page = await service.inventory(caller(), query());
      expect(tx.requirement.findMany).toHaveBeenCalledTimes(2);
      expect(page.totals.jobs).toBe(500);
    });

    it('fewer than 500 rows is one read', async () => {
      const { service, tx } = setup();
      tx.requirement.findMany.mockResolvedValueOnce(many(0, 499));
      await service.inventory(caller(), query());
      expect(tx.requirement.findMany).toHaveBeenCalledTimes(1);
    });
  });

  describe('client pages', () => {
    it('the page of clients is read from the database by name then id; the total is every client with a requirement', async () => {
      const { service, tx } = setup();
      tx.requirement.findMany.mockResolvedValueOnce([
        dbRow(job(1, 1)),
        dbRow(job(2, 2)),
        dbRow(job(3, 2)),
      ]);
      tx.client.findMany.mockResolvedValueOnce([client(2, 'Deepa Works')]);
      const page = await service.inventory(
        caller(),
        query({ page: 2, pageSize: 1 }),
      );
      const ids = { id: { in: [id(201), id(202)] } };
      expect(tx.client.findMany).toHaveBeenCalledExactlyOnceWith({
        where: ids,
        select: { id: true, code: true, name: true },
        orderBy: [{ name: 'asc' }, { id: 'asc' }],
        skip: 1,
        take: 1,
      });
      expect(page.total).toBe(2);
      expect(page.page).toBe(2);
      expect(page.pageSize).toBe(1);
      expect(page.items).toHaveLength(1);
      expect(page.items[0]).toMatchObject({
        client: client(2, 'Deepa Works'),
        jobs: 2,
      });
      // The totals cover every client, not the page.
      expect(page.totals.jobs).toBe(3);
    });

    it('a page past the end has no items but the full total and totals', async () => {
      const { service, tx } = setup();
      tx.requirement.findMany.mockResolvedValueOnce([dbRow(job(1, 1))]);
      tx.client.findMany.mockResolvedValueOnce([]);
      const page = await service.inventory(caller(), query({ page: 9 }));
      expect(tx.client.findMany).toHaveBeenCalledWith(
        expect.objectContaining({ skip: 160, take: 20 }),
      );
      expect(page.items).toEqual([]);
      expect(page.total).toBe(1);
      expect(page.totals.jobs).toBe(1);
    });
  });

  describe('more edges', () => {
    it('an empty search string adds no client-name filter', async () => {
      const { service, tx } = setup();
      const asked = caller();
      await service.inventory(
        asked,
        query({ q: '' } as Partial<VacancyInventoryQuery>),
      );
      expect(tx.requirement.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { AND: [requirementScope(asked), { archivedAt: null }] },
        }),
      );
    });

    it('a client row the sums never saw (a client read that returns more) gets zero counts', async () => {
      const { service, tx } = setup();
      tx.requirement.findMany.mockResolvedValueOnce([dbRow(job(1, 1))]);
      tx.client.findMany.mockResolvedValueOnce([
        client(1, 'Deepa Traders'),
        client(9, 'Deepa Works'),
      ]);
      const page = await service.inventory(caller(), query());
      expect(page.items[0]).toMatchObject({ jobs: 1, openings: 2, open: 2 });
      expect(page.items[1]).toEqual({
        client: client(9, 'Deepa Works'),
        jobs: 0,
        openings: 0,
        open: 0,
        filled: 0,
        onHold: 0,
        cancelled: 0,
      });
      expect(page.total).toBe(1);
    });
  });

  describe('cap', () => {
    const many = (from: number, n: number) =>
      Array.from({ length: n }, (_, i) =>
        dbRow(job(from + i, 1, { openings: 1 })),
      );

    it('exactly the cap is summed', async () => {
      const { service, tx } = setup();
      const chunks = MAX_INVENTORY_REQUIREMENTS / 500;
      for (let i = 0; i < chunks; i++) {
        tx.requirement.findMany.mockResolvedValueOnce(many(i * 500, 500));
      }
      tx.requirement.findMany.mockResolvedValueOnce([]);
      const page = await service.inventory(caller(), query());
      expect(page.totals.jobs).toBe(MAX_INVENTORY_REQUIREMENTS);
    });

    it('one past the cap is refused with a 422 and no client read', async () => {
      const { service, tx } = setup();
      const chunks = MAX_INVENTORY_REQUIREMENTS / 500;
      for (let i = 0; i < chunks; i++) {
        tx.requirement.findMany.mockResolvedValueOnce(many(i * 500, 500));
      }
      tx.requirement.findMany.mockResolvedValueOnce(many(900000, 1));
      const err = await service
        .inventory(caller(), query())
        .catch((e: unknown) => e);
      expect(err).toBeInstanceOf(UnprocessableEntityException);
      expect((err as UnprocessableEntityException).getStatus()).toBe(422);
      expect(tx.client.findMany).not.toHaveBeenCalled();
    });
  });
});
