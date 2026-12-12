import type { Role } from '@fa/shared';
import { requirementScope } from '../common/data-scope.js';
import type { PaginationQuery } from '../common/pagination.query.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { RequirementClientOptionsService } from './requirement-client-options.service.js';

const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const agencyId = id(900);
const caller = (
  role: Role = 'RECRUITER',
  reportsToId: string | null = null,
) => ({
  id: id(1),
  role,
  reportsToId,
  agencyId,
});
const query = (over: Partial<PaginationQuery> = {}) =>
  ({ page: 1, pageSize: 20, ...over }) as PaginationQuery;

function setup() {
  const prisma = {
    client: {
      findMany: vi.fn().mockReturnValue('findMany'),
      count: vi.fn().mockReturnValue('count'),
    },
    $transaction: vi.fn().mockResolvedValue([[], 0]),
  };
  const service = new RequirementClientOptionsService(
    prisma as unknown as PrismaService,
  );
  return { service, prisma };
}

type Where = { AND: unknown[] };
const whereOf = (prisma: ReturnType<typeof setup>['prisma']) =>
  (prisma.client.findMany.mock.calls[0]![0] as { where: Where }).where;

/** The open-requirement filter of one caller: their scope plus open, approved and unarchived. */
const openRequirementsOf = (asked: ReturnType<typeof caller>) => ({
  requirements: {
    some: {
      AND: [
        requirementScope(asked),
        { status: 'OPEN' },
        { approvalStatus: 'APPROVED' },
        { archivedAt: null },
      ],
    },
  },
});

describe('RequirementClientOptionsService (T-2459)', () => {
  it('lists approved, unarchived clients of the agency with an open approved requirement in scope, by name', async () => {
    const { service, prisma } = setup();
    const asked = caller();
    await service.options(asked, query());
    expect(prisma.client.findMany).toHaveBeenCalledExactlyOnceWith({
      where: {
        AND: [
          { agencyId },
          { archivedAt: null },
          { approvalStatus: 'APPROVED' },
          openRequirementsOf(asked),
          {},
        ],
      },
      select: { id: true, name: true },
      orderBy: [{ name: 'asc' }, { id: 'asc' }],
      skip: 0,
      take: 20,
    });
  });

  it('counts with the same where in one transaction', async () => {
    const { service, prisma } = setup();
    await service.options(caller(), query());
    expect(prisma.client.count).toHaveBeenCalledExactlyOnceWith({
      where: whereOf(prisma),
    });
    expect(prisma.$transaction).toHaveBeenCalledExactlyOnceWith([
      'findMany',
      'count',
    ]);
  });

  it('selects only the id and the name', async () => {
    const { service, prisma } = setup();
    await service.options(caller('BOSS'), query());
    const args = prisma.client.findMany.mock.calls[0]![0] as {
      select: unknown;
    };
    expect(args.select).toEqual({ id: true, name: true });
  });

  describe('scope per role', () => {
    const requirementPart = (prisma: ReturnType<typeof setup>['prisma']) =>
      (
        whereOf(prisma).AND[3] as {
          requirements: { some: { AND: unknown[] } };
        }
      ).requirements.some.AND[0];

    it('the Owner: every requirement of the agency', async () => {
      const { service, prisma } = setup();
      await service.options(caller('BOSS'), query());
      expect(requirementPart(prisma)).toEqual({ client: { agencyId } });
    });

    it('a Manager: the requirements of the clients they manage', async () => {
      const { service, prisma } = setup();
      await service.options(caller('MANAGER'), query());
      expect(requirementPart(prisma)).toEqual({
        client: { managerId: id(1) },
      });
    });

    it('a TL: the requirements their team is assigned to', async () => {
      const { service, prisma } = setup();
      const asked = caller('TL', id(2));
      await service.options(asked, query());
      expect(requirementPart(prisma)).toEqual(requirementScope(asked));
      expect(requirementPart(prisma)).toHaveProperty('assignments.some.user');
    });

    it('a Recruiter: only the requirements they are assigned to', async () => {
      const { service, prisma } = setup();
      await service.options(caller('RECRUITER'), query());
      expect(requirementPart(prisma)).toEqual({
        assignments: { some: { userId: id(1) } },
      });
    });

    it('Accounts: no requirement, so no client matches', async () => {
      const { service, prisma } = setup();
      await service.options(caller('ACCOUNTS'), query());
      expect(requirementPart(prisma)).toEqual({ id: { in: [] } });
    });

    it('the agency filter is always first, whatever the role', async () => {
      for (const role of ['BOSS', 'MANAGER', 'TL', 'RECRUITER'] as Role[]) {
        const { service, prisma } = setup();
        await service.options(caller(role), query());
        expect(whereOf(prisma).AND[0]).toEqual({ agencyId });
      }
    });
  });

  describe('search and paging', () => {
    it('q matches the client name, case-insensitive', async () => {
      const { service, prisma } = setup();
      await service.options(caller(), query({ q: 'deepa' }));
      expect(whereOf(prisma).AND[4]).toEqual({
        name: { contains: 'deepa', mode: 'insensitive' },
      });
    });

    it('an empty q adds no filter', async () => {
      const { service, prisma } = setup();
      await service.options(caller(), query({ q: '' }));
      expect(whereOf(prisma).AND[4]).toEqual({});
    });

    it('page 3 of 10 skips 20', async () => {
      const { service, prisma } = setup();
      await service.options(caller(), query({ page: 3, pageSize: 10 }));
      expect(prisma.client.findMany).toHaveBeenCalledWith(
        expect.objectContaining({ skip: 20, take: 10 }),
      );
    });

    it('returns the page shape with the rows and the total', async () => {
      const { service, prisma } = setup();
      const rows = [{ id: id(201), name: 'Deepa Traders' }];
      prisma.$transaction.mockResolvedValueOnce([rows, 41]);
      await expect(
        service.options(caller(), query({ page: 2, pageSize: 20 })),
      ).resolves.toEqual({ items: rows, total: 41, page: 2, pageSize: 20 });
    });

    it('nothing in scope: an empty page', async () => {
      const { service } = setup();
      await expect(service.options(caller(), query())).resolves.toEqual({
        items: [],
        total: 0,
        page: 1,
        pageSize: 20,
      });
    });

    it('a page past the end is an empty page with the real total', async () => {
      const { service, prisma } = setup();
      prisma.$transaction.mockResolvedValueOnce([[], 3]);
      await expect(
        service.options(caller(), query({ page: 9 })),
      ).resolves.toEqual({ items: [], total: 3, page: 9, pageSize: 20 });
    });
  });
});
