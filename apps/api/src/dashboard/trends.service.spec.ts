import type { PermissionsService } from '../permissions/permissions.service.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { TrendsService } from './trends.service.js';

const ME = '6f1c2a4e-0b7d-4c1e-9a55-2d3f4b5c6d7e';
const AGENCY = '00000000-0000-4000-8000-000000000001';
const NOW = new Date('2026-10-14T10:00:00Z');

function caller(role: 'TL' | 'RECRUITER' | 'MANAGER' | 'ACCOUNTS') {
  return { agencyId: AGENCY, id: ME, reportsToId: null, role };
}

function setup(mayView = true) {
  const prisma = {
    submission: { count: vi.fn().mockResolvedValue(0) },
    invoice: {
      aggregate: vi
        .fn()
        .mockResolvedValue({ _sum: { totalPaise: null, settledPaise: null } }),
    },
    $transaction: vi.fn((queries: Promise<unknown>[], _options?: unknown) =>
      Promise.all(queries),
    ),
  };
  return {
    prisma,
    service: new TrendsService(
      prisma as unknown as PrismaService,
      {
        can: vi.fn().mockResolvedValue(mayView),
      } as unknown as PermissionsService,
    ),
  };
}

describe('TrendsService', () => {
  it('is 403 for Accounts without Invoices, whose trend is revenue; others are not asked (T-2508)', async () => {
    const { service, prisma } = setup(false);
    await expect(service.get(caller('ACCOUNTS'), NOW)).rejects.toMatchObject({
      status: 403,
    });
    expect(prisma.invoice.aggregate).not.toHaveBeenCalled();
    expect((await service.get(caller('MANAGER'), NOW)).months).toHaveLength(6);
  });

  it('gives six India months, oldest first, ending with this one', async () => {
    const { service } = setup();
    const { months } = await service.get(caller('RECRUITER'), NOW);
    expect(months.map((m) => m.month)).toEqual([
      '2026-05',
      '2026-06',
      '2026-07',
      '2026-08',
      '2026-09',
      '2026-10',
    ]);
  });

  it('gives empty months as zeros, not gaps', async () => {
    const { service } = setup();
    const { months } = await service.get(caller('MANAGER'), NOW);
    expect(months).toHaveLength(6);
    for (const m of months) {
      expect(m.submissions).toBe(0);
      expect(m.joinings).toBe(0);
    }
  });

  it('batches 12 counts in one repeatable-read transaction and pairs each with its month', async () => {
    const { service, prisma } = setup();
    // call order: submissions, joinings per month, oldest first
    let n = 0;
    prisma.submission.count.mockImplementation(() => Promise.resolve(n++));
    const { months } = await service.get(caller('MANAGER'), NOW);
    expect(prisma.submission.count).toHaveBeenCalledTimes(12);
    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
    expect(prisma.$transaction.mock.calls[0][1]).toMatchObject({
      isolationLevel: 'RepeatableRead',
    });
    expect(months[0]).toEqual({
      month: '2026-05',
      submissions: 0,
      joinings: 1,
    });
    expect(months[5]).toEqual({
      month: '2026-10',
      submissions: 10,
      joinings: 11,
    });
    expect(prisma.invoice.aggregate).not.toHaveBeenCalled();
  });

  it('puts an India-day month boundary in the right month and scopes every count', async () => {
    const { service, prisma } = setup();
    // 2026-09-30 20:00 UTC is 2026-10-01 01:30 in India: October is the current month.
    const { months } = await service.get(
      caller('RECRUITER'),
      new Date('2026-09-30T20:00:00Z'),
    );
    expect(months[5].month).toBe('2026-10');
    expect(months[0].month).toBe('2026-05');
    const first = prisma.submission.count.mock.calls[10][0].where.AND;
    expect(first).toHaveLength(2);
    expect(JSON.stringify(first[1])).toContain('2026-09-30T18:30:00.000Z');
  });

  it.each([
    ['TL', { owner: { OR: [{ id: ME }, { reportsToId: ME }] } }],
    ['RECRUITER', { ownerId: ME }],
  ] as const)(
    'counts every row of a %s, a vendor’s included, in all twelve counts (T-2486a)',
    async (role, scope) => {
      const { service, prisma } = setup();
      await service.get(caller(role), NOW);
      const scopes = prisma.submission.count.mock.calls.map(
        (c) => (c[0] as { where: { AND: unknown[] } }).where.AND[0],
      );
      expect(scopes).toEqual(Array(12).fill(scope));
    },
  );

  it('crosses the year end', async () => {
    const { service } = setup();
    const { months } = await service.get(
      caller('RECRUITER'),
      new Date('2027-02-10T00:00:00Z'),
    );
    expect(months.map((m) => m.month)).toEqual([
      '2026-09',
      '2026-10',
      '2026-11',
      '2026-12',
      '2027-01',
      '2027-02',
    ]);
  });

  it('gives Accounts invoiced revenue per month and reads no submissions', async () => {
    const { service, prisma } = setup();
    let n = 0;
    prisma.invoice.aggregate.mockImplementation(() =>
      Promise.resolve({
        _sum: { totalPaise: n++ === 5 ? 590_000 : null, settledPaise: 0 },
      }),
    );
    const { months } = await service.get(caller('ACCOUNTS'), NOW);
    expect(months).toHaveLength(6);
    expect(months[0]).toEqual({ month: '2026-05', revenuePaise: 0 });
    expect(months[5]).toEqual({ month: '2026-10', revenuePaise: 590_000 });
    expect(prisma.invoice.aggregate).toHaveBeenCalledTimes(6);
    expect(prisma.submission.count).not.toHaveBeenCalled();
    expect(prisma.$transaction.mock.calls[0][1]).toMatchObject({
      isolationLevel: 'RepeatableRead',
    });
  });
});
