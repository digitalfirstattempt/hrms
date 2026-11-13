import { SLA_CLOCKS, SLA_ESCALATION_MULTIPLE } from '@fa/shared';
import type { AppSettingsService } from '../app-settings/app-settings.service.js';
import type { PrismaService } from '../prisma/prisma.service.js';

const created = vi.hoisted(() => vi.fn());
vi.mock('../common/create-notifications.js', () => ({ createNotifications: created }));
const targets = vi.hoisted(() => vi.fn());
vi.mock('../sla/sla-clock.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../sla/sla-clock.js')>()),
  slaTargets: targets,
}));

import { SlaEscalationService, slaNoticeMessage } from './sla-escalation.service.js';

const AGENCY = '00000000-0000-4000-8000-0000000000aa';
const boss = { id: 'boss', role: 'BOSS' as const, agencyId: AGENCY };
const recruiter = { id: 'rec', role: 'RECRUITER' as const, agencyId: AGENCY };
const accounts = { id: 'acc', role: 'ACCOUNTS' as const, agencyId: AGENCY };
const NOW = new Date('2026-11-13T06:00:00Z');
const HOUR = 3_600_000;

const brief = { candidate: { name: 'Deepa' }, requirement: { title: 'Java', client: { name: 'Acme' } } };

function setup() {
  const prisma = {
    interview: { findMany: vi.fn().mockResolvedValue([]) },
    submission: { findMany: vi.fn().mockResolvedValue([]) },
    notification: { findMany: vi.fn().mockResolvedValue([]) },
  };
  const service = new SlaEscalationService(prisma as unknown as PrismaService, {} as unknown as AppSettingsService);
  return { service, prisma };
}

beforeEach(() => {
  created.mockClear();
  targets.mockResolvedValue(Object.fromEntries(SLA_CLOCKS.map((c) => [c, 24 * HOUR])));
});

describe('who is told and how often', () => {
  it('tells nobody who may not read the SLA tracker, and reads nothing for them', async () => {
    const { service, prisma } = setup();
    await service.raiseFor(accounts, NOW);
    expect(targets).not.toHaveBeenCalled();
    expect(prisma.interview.findMany).not.toHaveBeenCalled();
  });

  it('checks a person at most once a minute', async () => {
    const { service } = setup();
    await service.raiseFor(recruiter, NOW);
    await service.raiseFor(recruiter, new Date(NOW.getTime() + 59_000));
    expect(targets).toHaveBeenCalledTimes(1);
    await service.raiseFor(recruiter, new Date(NOW.getTime() + 61_000));
    expect(targets).toHaveBeenCalledTimes(2);
  });

  it('a Recruiter hears at the target (level 1) and the Owner only past the escalation multiple (level 2)', async () => {
    const r = setup();
    await r.service.raiseFor(recruiter, NOW);
    const b = setup();
    await b.service.raiseFor(boss, NOW);
    const cutoffOf = (p: ReturnType<typeof setup>['prisma'], clock: string) =>
      clock === 'FEEDBACK' ? p.interview.findMany.mock.calls[0][0].where.AND[2].scheduledAt.gte : null;
    // the floor is the cutoff less the 7 day notice window; level 2 reaches further back by the multiple
    const rf = cutoffOf(r.prisma, 'FEEDBACK') as Date;
    const bf = cutoffOf(b.prisma, 'FEEDBACK') as Date;
    expect(rf.getTime() - bf.getTime()).toBe(24 * HOUR * (SLA_ESCALATION_MULTIPLE - 1));
    expect(created.mock.calls[0][1]).toEqual([]);
  });
});

describe('what is written', () => {
  it('writes one notice per breached interview feedback keyed by level, clock, interview and start, with the candidate, job, client and round', async () => {
    const { service, prisma } = setup();
    const at = new Date('2026-11-10T06:00:00Z');
    prisma.interview.findMany.mockResolvedValue([{ id: 'i1', round: 2, scheduledAt: at, submission: brief }]);
    await service.raiseFor(recruiter, NOW);
    const calls = created.mock.calls.filter((c) => c[1].length > 0);
    expect(calls).toHaveLength(1);
    const [, rows, opts] = calls[0];
    expect(opts).toEqual({ skipDuplicates: true });
    expect(rows[0]).toMatchObject({ userId: 'rec', kind: 'SLA_BREACHED', slaKey: `1:FEEDBACK:i1:${at.toISOString()}` });
    expect(rows[0].message).toContain('Deepa for Java (Acme), round 2');
    expect(rows[0].message.startsWith('Escalated')).toBe(false);
  });

  it('writes a stage-clock breach from the submission with the latest stage change time, and an escalated sentence at level 2', async () => {
    const { service, prisma } = setup();
    const at = new Date('2026-11-01T06:00:00Z');
    prisma.submission.findMany.mockResolvedValue([{ id: 's1', ...brief, stageChanges: [{ createdAt: at }] }]);
    await service.raiseFor(boss, NOW);
    const sent = created.mock.calls.filter((c) => c[1].length > 0);
    expect(sent.length).toBeGreaterThan(0);
    expect(sent[0][1][0].slaKey).toMatch(new RegExp(`^2:[A-Z_]+:s1:${at.toISOString()}$`));
    expect(sent[0][1][0].message.startsWith('Escalated: ')).toBe(true);
    expect(sent[0][1][0].message).not.toContain('round');
  });

  it('skips a breach the person already has a notice for', async () => {
    const { service, prisma } = setup();
    const at = new Date('2026-11-10T06:00:00Z');
    prisma.interview.findMany.mockResolvedValue([{ id: 'i1', round: 1, scheduledAt: at, submission: brief }]);
    prisma.notification.findMany.mockResolvedValue([{ slaKey: `1:FEEDBACK:i1:${at.toISOString()}` }]);
    await service.raiseFor(recruiter, NOW);
    expect(created.mock.calls.every((c) => c[1].length === 0)).toBe(true);
    expect(prisma.notification.findMany.mock.calls[0][0].where.userId).toBe('rec');
  });

  it('keeps scanning past a full page of already-told breaches and stops at fifty new ones or the page limit', async () => {
    const { service, prisma } = setup();
    const at = new Date('2026-11-10T06:00:00Z');
    const page = (from: number) => Array.from({ length: 100 }, (_v, i) => ({ id: `i${from + i}`, round: 1, scheduledAt: at, submission: brief }));
    prisma.interview.findMany.mockResolvedValueOnce(page(0)).mockResolvedValueOnce(page(100)).mockResolvedValue([]);
    prisma.notification.findMany.mockImplementationOnce(async () => page(0).map((r) => ({ slaKey: `1:FEEDBACK:${r.id}:${at.toISOString()}` })));
    await service.raiseFor(recruiter, NOW);
    expect(prisma.interview.findMany.mock.calls[1][0].skip).toBe(100);
    const sent = created.mock.calls.find((c) => c[1].length > 0);
    expect(sent?.[1]).toHaveLength(50);
  });
});

describe('slaNoticeMessage', () => {
  it('names the clock, how long it is over and the subject, with a lead for level 2', () => {
    const one = slaNoticeMessage('FEEDBACK', 1, 5 * HOUR, 'Deepa for Java (Acme)');
    const two = slaNoticeMessage('FEEDBACK', 2, 5 * HOUR, 'Deepa for Java (Acme)');
    expect(one).toContain('SLA breached');
    expect(one).toContain('Deepa for Java (Acme).');
    expect(two).toBe(`Escalated: ${one}`);
  });
});
