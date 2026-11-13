import { SLA_CLOCKS } from '@fa/shared';
import type { AppSettingsService } from '../app-settings/app-settings.service.js';
import type { PrismaService } from '../prisma/prisma.service.js';

const targets = vi.hoisted(() => vi.fn());
vi.mock('./sla-clock.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./sla-clock.js')>()),
  slaTargets: targets,
}));

import { SlaService } from './sla.service.js';

const AGENCY = '00000000-0000-4000-8000-0000000000aa';
const mgr = { id: 'mgr', role: 'MANAGER' as const, reportsToId: 'boss', agencyId: AGENCY };
const accounts = { id: 'acc', role: 'ACCOUNTS' as const, reportsToId: 'mgr', agencyId: AGENCY };
const NOW = new Date('2026-11-13T06:00:00Z');
const HOUR = 3_600_000;

const brief = {
  id: 's1', owner: { id: 'rec', name: 'Deepa' }, candidate: { id: 'c1', code: 1, name: 'Asha' },
  requirement: { id: 'r1', code: 5, title: 'Java', client: { id: 'cl', name: 'Acme' } },
};

function setup() {
  const tx = {
    interview: { count: vi.fn().mockResolvedValue(0), findMany: vi.fn().mockResolvedValue([]) },
    submission: { count: vi.fn().mockResolvedValue(0), findMany: vi.fn().mockResolvedValue([]) },
  };
  const db = { $transaction: vi.fn(async (fn: (t: typeof tx) => unknown) => fn(tx)) };
  return { service: new SlaService(db as unknown as PrismaService, {} as unknown as AppSettingsService), tx };
}

beforeEach(() => {
  targets.mockResolvedValue(Object.fromEntries(SLA_CLOCKS.map((c) => [c, 24 * HOUR])));
});

const nonFeedback = SLA_CLOCKS.find((c) => c !== 'FEEDBACK') as (typeof SLA_CLOCKS)[number];

describe('list of the feedback clock', () => {
  it('reads interviews waiting for feedback through the caller interview scope, with the clients and search applied to the submission', async () => {
    const { service, tx } = setup();
    const started = new Date(NOW.getTime() - 30 * HOUR);
    tx.interview.findMany.mockResolvedValue([{ id: 'i1', round: 2, scheduledAt: started, submission: brief }]);
    tx.interview.count.mockResolvedValue(1);
    const out = await service.list(mgr, { clock: 'FEEDBACK', page: 1, pageSize: 10, clientId: 'cl', q: 'asha', state: 'BREACHED' } as never, NOW);
    const and = tx.interview.findMany.mock.calls[0][0].where.AND;
    expect(and).toContainEqual({ submission: { requirement: { clientId: 'cl' } } });
    expect(and).toHaveLength(4);
    expect(out.items[0]).toMatchObject({
      clock: 'FEEDBACK', interviewId: 'i1', round: 2, submissionId: 's1', state: 'BREACHED', elapsedHours: 30, overdueHours: 6,
      client: { name: 'Acme' }, owner: { name: 'Deepa' }, requirement: { code: 5, title: 'Java' },
    });
    expect(out.items[0].dueAt).toBe(new Date(started.getTime() + 24 * HOUR).toISOString());
    expect(out.total).toBe(1);
  });

  it('shows a clock still inside its target as on track with no overdue hours', async () => {
    const { service, tx } = setup();
    tx.interview.findMany.mockResolvedValue([{ id: 'i1', round: 1, scheduledAt: new Date(NOW.getTime() - 5 * HOUR), submission: brief }]);
    const out = await service.list(mgr, { clock: 'FEEDBACK', page: 1, pageSize: 10 } as never, NOW);
    expect(out.items[0]).toMatchObject({ state: 'ON_TRACK', overdueHours: 0, elapsedHours: 5 });
  });

  it('never shows a negative elapsed time for a start in the future', async () => {
    const { service, tx } = setup();
    tx.interview.findMany.mockResolvedValue([{ id: 'i1', round: 1, scheduledAt: new Date(NOW.getTime() + 2 * HOUR), submission: brief }]);
    expect((await service.list(mgr, { clock: 'FEEDBACK', page: 1, pageSize: 10 } as never, NOW)).items[0].elapsedHours).toBe(0);
  });
});

describe('list of a stage clock', () => {
  it('reads submissions through the caller submission scope, and starts the clock at the newest stage change', async () => {
    const { service, tx } = setup();
    const started = new Date(NOW.getTime() - 48 * HOUR);
    tx.submission.findMany.mockResolvedValue([{ ...brief, stageChanges: [{ createdAt: started }] }]);
    const out = await service.list(mgr, { clock: nonFeedback, page: 1, pageSize: 10 } as never, NOW);
    expect(tx.submission.findMany.mock.calls[0][0].select.stageChanges).toMatchObject({ take: 1 });
    expect(out.items[0]).toMatchObject({ clock: nonFeedback, interviewId: null, round: null, startedAt: started.toISOString(), state: 'BREACHED', overdueHours: 24 });
  });

  it('gives Accounts no submissions at all (the scope matches nothing)', async () => {
    const { service, tx } = setup();
    await service.list(accounts, { clock: nonFeedback, page: 1, pageSize: 10 } as never, NOW);
    expect(JSON.stringify(tx.submission.findMany.mock.calls[0][0].where.AND[0])).toContain('"in":[]');
  });
});

describe('counts', () => {
  it('answers, for every clock, how many are running and how many are breached, and the target in hours', async () => {
    const { service, tx } = setup();
    tx.interview.count.mockImplementation(async () => 3);
    tx.submission.count.mockImplementation(async () => 2);
    const out = await service.list(mgr, { clock: 'FEEDBACK', page: 1, pageSize: 10 } as never, NOW);
    expect(out.counts.map((c) => c.clock)).toEqual([...SLA_CLOCKS]);
    expect(out.counts[0]).toMatchObject({ clock: SLA_CLOCKS[0], targetHours: 24 });
    const feedback = out.counts.find((c) => c.clock === 'FEEDBACK');
    expect(feedback).toMatchObject({ running: 3, breached: 3 });
    expect(out.counts.find((c) => c.clock === nonFeedback)).toMatchObject({ running: 2, breached: 2 });
  });
});
