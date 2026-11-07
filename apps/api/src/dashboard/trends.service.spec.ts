import type { PrismaService } from '../prisma/prisma.service.js';
import { TrendsService } from './trends.service.js';

const ME = '6f1c2a4e-0b7d-4c1e-9a55-2d3f4b5c6d7e';
const NOW = new Date('2026-10-14T10:00:00Z');

function setup() {
  const db = {
    submission: { count: vi.fn().mockResolvedValue(0) },
    invoice: { aggregate: vi.fn().mockResolvedValue({ _sum: {} }) },
  };
  const prisma = {
    $transaction: vi.fn((fn: (tx: typeof db) => unknown, _options?: unknown) =>
      fn(db),
    ),
  };
  return {
    db,
    prisma,
    service: new TrendsService(prisma as unknown as PrismaService),
  };
}

describe('TrendsService', () => {
  it('gives six India months, oldest first, ending with this one', async () => {
    const { service } = setup();
    const { months } = await service.get(
      {
        agencyId: '00000000-0000-4000-8000-000000000001',
        id: ME,
        reportsToId: null,
        role: 'RECRUITER',
      },
      NOW,
    );
    expect(months.map((m) => m.month)).toEqual([
      '2026-05',
      '2026-06',
      '2026-07',
      '2026-08',
      '2026-09',
      '2026-10',
    ]);
  });

  it('counts submissions then joinings per month for a pipeline role, in one repeatable-read transaction', async () => {
    const { service, db, prisma } = setup();
    db.submission.count.mockImplementation(() => Promise.resolve(4));
    const { months } = await service.get(
      {
        agencyId: '00000000-0000-4000-8000-000000000001',
        id: ME,
        reportsToId: null,
        role: 'MANAGER',
      },
      NOW,
    );
    expect(months[5]).toEqual({
      month: '2026-10',
      submissions: 4,
      joinings: 4,
    });
    expect(db.submission.count).toHaveBeenCalledTimes(12);
    expect(db.invoice.aggregate).not.toHaveBeenCalled();
    expect(prisma.$transaction.mock.calls[0][1]).toMatchObject({
      isolationLevel: 'RepeatableRead',
    });
  });

  it('gives Accounts invoiced revenue and reads no submissions', async () => {
    const { service, db } = setup();
    db.invoice.aggregate.mockResolvedValue({
      _sum: { totalPaise: 590_000, settledPaise: 0 },
    });
    const { months } = await service.get(
      {
        agencyId: '00000000-0000-4000-8000-000000000001',
        id: ME,
        reportsToId: null,
        role: 'ACCOUNTS',
      },
      NOW,
    );
    expect(months).toHaveLength(6);
    expect(months[5]).toEqual({ month: '2026-10', revenuePaise: 590_000 });
    expect(db.submission.count).not.toHaveBeenCalled();
  });
});
