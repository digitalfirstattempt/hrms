import type { Role } from '@fa/shared';
import type { SessionUser } from '../auth/dto/session-user.response.js';
import { submissionScope } from '../common/data-scope.js';
import { LIVE_SUBMISSION } from '../common/live-submission.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { ClientTrackerOptionsService } from './client-tracker-options.service.js';

const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const agencyId = id(900);
const caller = (role: Role = 'RECRUITER') =>
  ({ id: id(1), role, reportsToId: id(2), agencyId }) as SessionUser;
const query = (over: Record<string, unknown> = {}) => ({
  page: 1,
  pageSize: 8,
  ...over,
});
const rows = (role: Role) => ({
  AND: [submissionScope(caller(role)), LIVE_SUBMISSION],
});

function setup() {
  const model = () => ({
    findMany: vi.fn().mockReturnValue('findMany'),
    count: vi.fn().mockReturnValue('count'),
  });
  const prisma = {
    client: model(),
    requirement: model(),
    user: model(),
    vendor: model(),
    $transaction: vi.fn().mockResolvedValue([[], 0]),
  };
  const service = new ClientTrackerOptionsService(
    prisma as unknown as PrismaService,
  );
  return { service, prisma };
}

const PICKERS = [
  ['clients', 'client'],
  ['requirements', 'requirement'],
  ['owners', 'user'],
  ['vendors', 'vendor'],
] as const;

describe('ClientTrackerOptionsService (T-2503)', () => {
  const ROLES: Role[] = ['BOSS', 'MANAGER', 'TL', 'RECRUITER', 'ACCOUNTS'];

  it.each(ROLES)(
    'clients: those of the agency with a live submission in the %s scope, whatever the job or client status',
    async (role) => {
      const { service, prisma } = setup();
      await service.clients(caller(role), query());
      expect(prisma.client.findMany).toHaveBeenCalledExactlyOnceWith({
        where: {
          AND: [
            { agencyId },
            { requirements: { some: { submissions: { some: rows(role) } } } },
            {},
            {},
          ],
        },
        select: { id: true, name: true },
        orderBy: [{ name: 'asc' }, { id: 'asc' }],
        skip: 0,
        take: 8,
      });
    },
  );

  it.each(ROLES)(
    'requirements: the jobs with a live submission in the %s scope, any status',
    async (role) => {
      const { service, prisma } = setup();
      await service.requirements(caller(role), query());
      expect(prisma.requirement.findMany).toHaveBeenCalledExactlyOnceWith({
        where: {
          AND: [
            { client: { agencyId } },
            { submissions: { some: rows(role) } },
            {},
            {},
            {},
          ],
        },
        select: { id: true, code: true, title: true },
        orderBy: [{ title: 'asc' }, { id: 'asc' }],
        skip: 0,
        take: 8,
      });
    },
  );

  it.each(ROLES)(
    'owners: the people who own a live submission in the %s scope, archived people included',
    async (role) => {
      const { service, prisma } = setup();
      await service.owners(caller(role), query());
      expect(prisma.user.findMany).toHaveBeenCalledExactlyOnceWith({
        where: {
          AND: [
            { agencyId },
            { ownedSubmissions: { some: rows(role) } },
            {},
            {},
          ],
        },
        select: { id: true, name: true },
        orderBy: [{ name: 'asc' }, { id: 'asc' }],
        skip: 0,
        take: 8,
      });
    },
  );

  it.each(ROLES)(
    'vendors: those with a candidate in a live submission in the %s scope, any vendor status (T-2512)',
    async (role) => {
      const { service, prisma } = setup();
      await service.vendors(caller(role), query());
      expect(prisma.vendor.findMany).toHaveBeenCalledExactlyOnceWith({
        where: {
          AND: [
            { agencyId },
            { candidates: { some: { submissions: { some: rows(role) } } } },
            {},
            {},
          ],
        },
        select: { id: true, name: true },
        orderBy: [{ name: 'asc' }, { id: 'asc' }],
        skip: 0,
        take: 8,
      });
    },
  );

  it('Accounts reach no submission, so no choice', () => {
    expect(rows('ACCOUNTS').AND[0]).toEqual({ id: { in: [] } });
  });

  describe.each(PICKERS)('%s', (method, model) => {
    const whereOf = (prisma: ReturnType<typeof setup>['prisma']) =>
      (
        prisma[model].findMany.mock.calls[0]![0] as {
          where: { AND: unknown[] };
        }
      ).where;

    it('counts with the same where in one transaction', async () => {
      const { service, prisma } = setup();
      await service[method](caller(), query({ q: 'deepa' }));
      expect(prisma[model].count).toHaveBeenCalledExactlyOnceWith({
        where: whereOf(prisma),
      });
      expect(prisma.$transaction).toHaveBeenCalledExactlyOnceWith([
        'findMany',
        'count',
      ]);
    });

    it('keeps one id, still inside the scope', async () => {
      const { service, prisma } = setup();
      await service[method](caller(), query({ id: id(7) }));
      expect(whereOf(prisma).AND).toContainEqual({ id: id(7) });
      expect(JSON.stringify(whereOf(prisma))).toContain(
        JSON.stringify(rows('RECRUITER')),
      );
    });

    it('pages, and answers the page shape', async () => {
      const { service, prisma } = setup();
      const items = [{ id: id(3), name: 'Deepa' }];
      prisma.$transaction.mockResolvedValueOnce([items, 41]);
      await expect(
        service[method](caller(), query({ page: 3 })),
      ).resolves.toEqual({ items, total: 41, page: 3, pageSize: 8 });
      expect(prisma[model].findMany).toHaveBeenCalledWith(
        expect.objectContaining({ skip: 16, take: 8 }),
      );
    });
  });

  it.each([
    ['clients', 'client'],
    ['owners', 'user'],
    ['vendors', 'vendor'],
  ] as const)(
    '%s: q matches the name, any case; an empty q adds nothing',
    async (method, key) => {
      const { service, prisma } = setup();
      const model = prisma[key];
      await service[method](caller(), query({ q: 'deepa' }));
      await service[method](caller(), query({ q: '' }));
      const wheres = model.findMany.mock.calls.map(
        ([args]) => (args as { where: { AND: unknown[] } }).where.AND[3],
      );
      expect(wheres).toEqual([
        { name: { contains: 'deepa', mode: 'insensitive' } },
        {},
      ]);
    },
  );

  it.each([
    ['tele', []],
    ['REQ-0012', [{ code: 12 }]],
    ['12', [{ code: 12 }]],
    ['2147483647', [{ code: 2147483647 }]],
    ['2147483648', []],
  ])('requirements: q %j matches the title, or the code', async (q, codes) => {
    const { service, prisma } = setup();
    await service.requirements(caller(), query({ q, clientId: id(5) }));
    const { where } = prisma.requirement.findMany.mock.calls[0]![0] as {
      where: { AND: unknown[] };
    };
    expect(where.AND[2]).toEqual({ clientId: id(5) });
    expect(where.AND[4]).toEqual({
      OR: [{ title: { contains: q, mode: 'insensitive' } }, ...codes],
    });
  });
});
