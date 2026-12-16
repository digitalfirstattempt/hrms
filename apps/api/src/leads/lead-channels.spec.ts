import { LEAD_SOURCES } from '@fa/shared';
import { BadRequestException } from '@nestjs/common';
import type { CandidatesService } from '../candidates/candidates.service.js';
import { leadScope } from '../common/data-scope.js';
import type { WebhookDeliveryService } from '../integrations/webhook-delivery.service.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { instants, pipelineMetrics } from '../reports/report-metrics.js';
import type { SubmissionsService } from '../submissions/submissions.service.js';
import { channelPerformance } from './lead-channels.js';
import { LeadsService } from './leads.service.js';

vi.mock('../reports/report-metrics.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../reports/report-metrics.js')>()),
  pipelineMetrics: vi.fn(),
}));

const caller = {
  agencyId: '00000000-0000-4000-8000-000000000001',
  id: '00000000-0000-4000-8000-000000000001',
  role: 'TL' as const,
  reportsToId: null,
};
const range = { from: '2026-10-01', to: '2026-10-31' };
const [first, second] = LEAD_SOURCES;

type Db = Parameters<typeof channelPerformance>[0];

function setup(added: unknown[], converted: unknown[]) {
  const groupBy = vi
    .fn()
    .mockResolvedValueOnce(added)
    .mockResolvedValueOnce(converted);
  return { db: { lead: { groupBy } } as unknown as Db, groupBy };
}

describe('channelPerformance', () => {
  beforeEach(() => {
    vi.mocked(pipelineMetrics).mockReset();
    vi.mocked(pipelineMetrics).mockResolvedValue({
      submissions: 0,
      interviews: 0,
      selections: 0,
      joinings: 0,
    });
  });

  it('groups leads by source under the lead scope: created and converted in the window', async () => {
    const { db, groupBy } = setup([], []);
    await channelPerformance(db, caller, range);
    const at = instants(range);
    const scope = leadScope(caller);
    expect(groupBy).toHaveBeenCalledTimes(2);
    expect(groupBy).toHaveBeenNthCalledWith(1, {
      by: ['source'],
      where: { AND: [scope, { createdAt: at }] },
      _count: { _all: true },
    });
    expect(groupBy).toHaveBeenNthCalledWith(2, {
      by: ['source'],
      where: { AND: [scope, { convertedAt: at }] },
      _count: { _all: true },
    });
  });

  it('returns one row per source in LEAD_SOURCES order, zero where a source has no leads', async () => {
    const { db } = setup([{ source: second, _count: { _all: 4 } }], []);
    const { items, totals } = await channelPerformance(db, caller, range);
    expect(items.map((i) => i.source)).toEqual([...LEAD_SOURCES]);
    expect(items.find((i) => i.source === first)).toEqual({
      source: first,
      leads: 0,
      candidates: 0,
      submissions: 0,
      joinings: 0,
      successPercent: null,
    });
    expect(items.find((i) => i.source === second)?.leads).toBe(4);
    expect(totals.leads).toBe(4);
  });

  it('asks pipelineMetrics once per source, sliced to that source inside the lead scope', async () => {
    const { db } = setup([], []);
    await channelPerformance(db, caller, range);
    const calls = vi.mocked(pipelineMetrics).mock.calls;
    expect(calls).toHaveLength(LEAD_SOURCES.length);
    calls.forEach(([passedDb, user, passedRange, slice], index) => {
      expect(passedDb).toBe(db);
      expect(user).toBe(caller);
      expect(passedRange).toBe(range);
      expect(slice).toEqual({
        candidate: {
          lead: { AND: [leadScope(caller), { source: LEAD_SOURCES[index] }] },
        },
      });
    });
  });

  it('sums every column into the totals and computes successPercent per row and overall', async () => {
    const { db } = setup(
      [
        { source: first, _count: { _all: 10 } },
        { source: second, _count: { _all: 5 } },
      ],
      [
        { source: first, _count: { _all: 6 } },
        { source: second, _count: { _all: 3 } },
      ],
    );
    vi.mocked(pipelineMetrics).mockImplementation(
      (_db, _user, _range, slice) => {
        const source = JSON.stringify(slice).includes(`"${first}"`)
          ? first
          : second;
        const metrics =
          source === first
            ? { submissions: 8, interviews: 4, selections: 3, joinings: 2 }
            : { submissions: 3, interviews: 1, selections: 1, joinings: 1 };
        return Promise.resolve(metrics);
      },
    );
    const { items, totals } = await channelPerformance(db, caller, range);
    const rowFirst = items.find((i) => i.source === first);
    const rowSecond = items.find((i) => i.source === second);
    expect(rowFirst).toEqual({
      source: first,
      leads: 10,
      candidates: 6,
      submissions: 8,
      joinings: 2,
      successPercent: 25,
    });
    expect(rowSecond?.successPercent).toBe(33.3);
    const sum = (key: 'leads' | 'candidates' | 'submissions' | 'joinings') =>
      items.reduce((total, item) => total + item[key], 0);
    expect(totals).toEqual({
      leads: 15,
      candidates: 9,
      submissions: sum('submissions'),
      joinings: sum('joinings'),
      successPercent:
        Math.round((sum('joinings') * 1000) / sum('submissions')) / 10,
    });
  });

  it('has a null successPercent in the totals when there were no submissions', async () => {
    const { db } = setup([{ source: first, _count: { _all: 2 } }], []);
    const { totals } = await channelPerformance(db, caller, range);
    expect(totals).toEqual({
      leads: 2,
      candidates: 0,
      submissions: 0,
      joinings: 0,
      successPercent: null,
    });
  });

  it('can pass 100 percent when joinings exceed submissions', async () => {
    const { db } = setup([], []);
    vi.mocked(pipelineMetrics).mockResolvedValueOnce({
      submissions: 1,
      interviews: 0,
      selections: 0,
      joinings: 2,
    });
    const { items } = await channelPerformance(db, caller, range);
    expect(items[0]?.successPercent).toBe(200);
  });
});

describe('LeadsService.channels', () => {
  function build() {
    const tx = { lead: { groupBy: vi.fn().mockResolvedValue([]) } };
    const prisma = {
      $transaction: vi.fn((fn: (t: typeof tx) => unknown, _options?: object) =>
        fn(tx),
      ),
    };
    vi.mocked(pipelineMetrics).mockResolvedValue({
      submissions: 0,
      interviews: 0,
      selections: 0,
      joinings: 0,
    });
    const service = new LeadsService(
      prisma as unknown as PrismaService,
      {} as CandidatesService,
      {} as SubmissionsService,
      {} as WebhookDeliveryService,
    );
    return { prisma, tx, service };
  }

  it('runs the channel counts in one read transaction and echoes the window', async () => {
    const { prisma, tx, service } = build();
    const res = await service.channels(caller, range);
    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
    expect(prisma.$transaction.mock.calls[0]?.[1]).toMatchObject({
      isolationLevel: 'RepeatableRead',
    });
    expect(tx.lead.groupBy).toHaveBeenCalledTimes(2);
    expect(res.from).toBe('2026-10-01');
    expect(res.to).toBe('2026-10-31');
    expect(res.items).toHaveLength(LEAD_SOURCES.length);
    expect(res.totals.leads).toBe(0);
  });

  it('defaults the window to this month so far in India time', async () => {
    const { service } = build();
    const res = await service.channels(
      caller,
      {},
      new Date('2026-10-31T20:00:00Z'),
    );
    // 20:00 UTC on 31 Oct is 01:30 on 1 Nov in India.
    expect(res.from).toBe('2026-11-01');
    expect(res.to).toBe('2026-11-01');
  });

  it('refuses a window that ends before it starts (400) before any read', async () => {
    const { prisma, service } = build();
    await expect(
      service.channels(caller, { from: '2026-10-31', to: '2026-10-01' }),
    ).rejects.toThrow(BadRequestException);
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });
});
