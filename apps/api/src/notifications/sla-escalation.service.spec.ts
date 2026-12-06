import { SLA_ESCALATION_MULTIPLE, type Role } from '@fa/shared';
import type { AppSettingsService } from '../app-settings/app-settings.service.js';
import { createNotifications } from '../common/create-notifications.js';
import { interviewScope, submissionScope } from '../common/data-scope.js';
import {
  interviewStartWhere,
  interviewStart,
} from '../interviews/schedule-round.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import {
  DAY_MS,
  feedbackWhere,
  HOUR_MS,
  stageClockWhere,
} from '../sla/sla-clock.js';
import {
  SlaEscalationService,
  slaNoticeMessage,
} from './sla-escalation.service.js';

vi.mock('../common/create-notifications.js', () => ({
  createNotifications: vi.fn().mockResolvedValue(0),
}));

const AGENCY = '00000000-0000-4000-8000-000000000001';
const ME = '6f1c2a4e-0b7d-4c1e-9a55-2d3f4b5c6d7e';
const NOW = new Date('2026-12-06T08:00:00.000Z');
const NOTICE_WINDOW_MS = 7 * DAY_MS;
const caller = (role: Role, id = ME) => ({ id, role, agencyId: AGENCY });

// Targets: feedback 24 h, shortlist 48 h, joining 7 d.
const FEEDBACK_MS = 24 * HOUR_MS;
const SHORTLIST_MS = 48 * HOUR_MS;
const JOINING_MS = 7 * DAY_MS;

const brief = (name = 'Deepa') => ({
  candidate: { name },
  requirement: { title: 'Cook', client: { name: 'Acme' } },
});

const submissionRow = (id: string, startedAt: Date) => ({
  id,
  ...brief(),
  stageChanges: [{ createdAt: startedAt }],
});

const interviewRow = (
  id: string,
  scheduledAt: Date,
  timeSet = true,
  round = 2,
) => ({ id, round, scheduledAt, timeSet, submission: brief() });

function setup(told: (key: string) => boolean = () => false) {
  const prisma = {
    interview: { findMany: vi.fn().mockResolvedValue([]) },
    submission: { findMany: vi.fn().mockResolvedValue([]) },
    notification: {
      findMany: vi
        .fn()
        .mockImplementation((args: { where: { slaKey: { in: string[] } } }) =>
          Promise.resolve(
            args.where.slaKey.in
              .filter(told)
              .map((slaKey: string) => ({ slaKey })),
          ),
        ),
    },
  };
  const values: Record<string, number> = {
    'sla.feedbackHours': 24,
    'sla.shortlistHours': 48,
    'sla.joiningDays': 7,
  };
  const settings = {
    get: vi.fn((key: string) => Promise.resolve(values[key])),
  };
  const service = new SlaEscalationService(
    prisma as unknown as PrismaService,
    settings as unknown as AppSettingsService,
  );
  return { service, prisma, settings };
}

const notified = (call = 0) =>
  vi.mocked(createNotifications).mock.calls[call][1];

beforeEach(() => {
  vi.clearAllMocks();
});

describe('slaNoticeMessage', () => {
  it('says the clock, how long over, and the subject', () => {
    expect(slaNoticeMessage('FEEDBACK', 1, 5 * HOUR_MS, 'X for Y (Z)')).toBe(
      'Interview feedback SLA breached, 5h over: X for Y (Z).',
    );
  });

  it('leads level 2 with Escalated', () => {
    expect(slaNoticeMessage('JOINING', 2, 3 * DAY_MS, 'S')).toBe(
      'Escalated: Joining SLA breached, 3d over: S.',
    );
  });

  it('counts hours under two days and days from then on, rounding down', () => {
    expect(
      slaNoticeMessage('SHORTLIST', 1, 47 * HOUR_MS + 59_000, 'S'),
    ).toContain(', 47h over');
    expect(slaNoticeMessage('SHORTLIST', 1, 48 * HOUR_MS, 'S')).toContain(
      ', 2d over',
    );
    expect(slaNoticeMessage('SHORTLIST', 1, 0, 'S')).toContain(', 0h over');
  });
});

describe('SlaEscalationService.raiseFor roles and throttle', () => {
  it.each<Role>(['ACCOUNTS'])(
    'does nothing for a %s, which cannot read the SLA',
    async (role) => {
      const { service, settings, prisma } = setup();
      await service.raiseFor(caller(role), NOW);
      expect(settings.get).not.toHaveBeenCalled();
      expect(prisma.submission.findMany).not.toHaveBeenCalled();
      expect(createNotifications).not.toHaveBeenCalled();
    },
  );

  it('reads the targets of the caller own agency', async () => {
    const { service, settings } = setup();
    await service.raiseFor(caller('TL'), NOW);
    expect(settings.get).toHaveBeenCalledWith('sla.feedbackHours', AGENCY);
    expect(settings.get).toHaveBeenCalledWith('sla.shortlistHours', AGENCY);
    expect(settings.get).toHaveBeenCalledWith('sla.joiningDays', AGENCY);
  });

  it('checks a person at most once a minute, and each person on their own', async () => {
    const { service, settings } = setup();
    await service.raiseFor(caller('TL'), NOW);
    await service.raiseFor(caller('TL'), new Date(NOW.getTime() + 59_999));
    expect(settings.get).toHaveBeenCalledTimes(3);
    await service.raiseFor(caller('TL', 'other'), NOW);
    expect(settings.get).toHaveBeenCalledTimes(6);
    await service.raiseFor(caller('TL'), new Date(NOW.getTime() + 60_000));
    expect(settings.get).toHaveBeenCalledTimes(9);
  });

  it('does not start the throttle for a role that cannot read the SLA', async () => {
    const { service, settings } = setup();
    await service.raiseFor(caller('ACCOUNTS'), NOW);
    await service.raiseFor(caller('ACCOUNTS'), NOW);
    expect(settings.get).not.toHaveBeenCalled();
  });
});

describe('SlaEscalationService.raiseFor queries', () => {
  it('level 1 (TL, Recruiter) looks for clocks past their own target, inside the role scope', async () => {
    const { service, prisma } = setup();
    const who = caller('TL');
    await service.raiseFor(who, NOW);

    const feedbackCutoff = new Date(NOW.getTime() - FEEDBACK_MS);
    const feedbackFloor = new Date(feedbackCutoff.getTime() - NOTICE_WINDOW_MS);
    expect(prisma.interview.findMany).toHaveBeenCalledWith({
      where: {
        AND: [
          interviewScope(who),
          feedbackWhere(NOW, { state: 'BREACHED', cutoff: feedbackCutoff }),
          interviewStartWhere({ gte: feedbackFloor }),
        ],
      },
      select: expect.objectContaining({ id: true, round: true }),
      orderBy: [{ scheduledAt: 'asc' }, { id: 'asc' }],
      skip: 0,
      take: 100,
    });

    const shortlistCutoff = new Date(NOW.getTime() - SHORTLIST_MS);
    const shortlistFloor = new Date(
      shortlistCutoff.getTime() - NOTICE_WINDOW_MS,
    );
    const joiningCutoff = new Date(NOW.getTime() - JOINING_MS);
    const joiningFloor = new Date(joiningCutoff.getTime() - NOTICE_WINDOW_MS);
    const [shortlist, joining] = prisma.submission.findMany.mock.calls;
    expect(shortlist[0]).toEqual({
      where: {
        AND: [
          submissionScope(who),
          stageClockWhere('SHORTLIST', {
            state: 'BREACHED',
            cutoff: shortlistCutoff,
          }),
          { stageChanges: { some: { createdAt: { gte: shortlistFloor } } } },
        ],
      },
      select: expect.objectContaining({ id: true }),
      orderBy: [{ updatedAt: 'asc' }, { id: 'asc' }],
      skip: 0,
      take: 100,
    });
    expect(joining[0].where.AND[1]).toEqual(
      stageClockWhere('JOINING', { state: 'BREACHED', cutoff: joiningCutoff }),
    );
    expect(joining[0].where.AND[2]).toEqual({
      stageChanges: { some: { createdAt: { gte: joiningFloor } } },
    });
  });

  it.each<Role>(['BOSS', 'MANAGER'])(
    'level 2 (%s) waits for the escalation multiple of each target',
    async (role) => {
      const { service, prisma } = setup();
      const who = caller(role);
      await service.raiseFor(who, NOW);
      const cutoff = new Date(
        NOW.getTime() - FEEDBACK_MS * SLA_ESCALATION_MULTIPLE,
      );
      expect(prisma.interview.findMany.mock.calls[0][0].where.AND).toEqual([
        interviewScope(who),
        feedbackWhere(NOW, { state: 'BREACHED', cutoff }),
        interviewStartWhere({
          gte: new Date(cutoff.getTime() - NOTICE_WINDOW_MS),
        }),
      ]);
      const joiningCutoff = new Date(
        NOW.getTime() - JOINING_MS * SLA_ESCALATION_MULTIPLE,
      );
      expect(prisma.submission.findMany.mock.calls[1][0].where.AND[1]).toEqual(
        stageClockWhere('JOINING', {
          state: 'BREACHED',
          cutoff: joiningCutoff,
        }),
      );
    },
  );

  it('a Recruiter reads through the role scope, not the Owner one', async () => {
    const { service, prisma } = setup();
    const who = caller('RECRUITER');
    await service.raiseFor(who, NOW);
    expect(prisma.submission.findMany.mock.calls[0][0].where.AND[0]).toEqual(
      submissionScope(who),
    );
    expect(submissionScope(who)).not.toEqual(submissionScope(caller('BOSS')));
  });
});

describe('SlaEscalationService.raiseFor notices', () => {
  const started = new Date(NOW.getTime() - 60 * HOUR_MS);

  it('raises one notice per stage breach, keyed by level, clock, subject and start', async () => {
    const { service, prisma } = setup();
    prisma.submission.findMany
      .mockResolvedValueOnce([submissionRow('s1', started)])
      .mockResolvedValueOnce([]);
    await service.raiseFor(caller('TL'), NOW);
    const shortlistCall = vi
      .mocked(createNotifications)
      .mock.calls.find((c) => c[1].length > 0);
    expect(shortlistCall?.[1]).toEqual([
      {
        userId: ME,
        kind: 'SLA_BREACHED',
        slaKey: `1:SHORTLIST:s1:${started.toISOString()}`,
        message: 'Shortlist SLA breached, 12h over: Deepa for Cook (Acme).',
      },
    ]);
    expect(shortlistCall?.[2]).toEqual({ skipDuplicates: true });
    expect(shortlistCall?.[0]).toBe(prisma);
  });

  it('a level 2 notice is escalated and keyed with level 2', async () => {
    const { service, prisma } = setup();
    prisma.submission.findMany
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([
        submissionRow('s2', new Date(NOW.getTime() - 20 * DAY_MS)),
      ]);
    await service.raiseFor(caller('BOSS'), NOW);
    const rows = vi.mocked(createNotifications).mock.calls.flatMap((c) => c[1]);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      userId: ME,
      kind: 'SLA_BREACHED',
      message:
        'Escalated: Joining SLA breached, 13d over: Deepa for Cook (Acme).',
    });
    expect(rows[0].slaKey).toMatch(/^2:JOINING:s2:/);
  });

  it('raises a feedback notice from the interview start, with the round', async () => {
    const { service, prisma } = setup();
    const at = new Date(NOW.getTime() - 30 * HOUR_MS);
    prisma.interview.findMany.mockResolvedValueOnce([
      interviewRow('i1', at, true, 2),
    ]);
    await service.raiseFor(caller('TL'), NOW);
    const rows = notified(0);
    expect(rows).toEqual([
      {
        userId: ME,
        kind: 'SLA_BREACHED',
        slaKey: `1:FEEDBACK:i1:${at.toISOString()}`,
        message:
          'Interview feedback SLA breached, 6h over: Deepa for Cook (Acme), round 2.',
      },
    ]);
  });

  it('starts a day-only interview at the end of its day', async () => {
    const { service, prisma } = setup();
    const day = new Date('2026-12-03T00:00:00.000Z');
    prisma.interview.findMany.mockResolvedValueOnce([
      interviewRow('i2', day, false),
    ]);
    await service.raiseFor(caller('TL'), NOW);
    const start = interviewStart({ scheduledAt: day, timeSet: false });
    expect(notified(0)[0].slaKey).toBe(`1:FEEDBACK:i2:${start.toISOString()}`);
  });

  it('writes an empty batch for a clock with no breach', async () => {
    const { service } = setup();
    await service.raiseFor(caller('TL'), NOW);
    expect(createNotifications).toHaveBeenCalledTimes(3);
    for (const call of vi.mocked(createNotifications).mock.calls) {
      expect(call[1]).toEqual([]);
    }
  });

  it('skips a breach the person was already told about', async () => {
    const { service, prisma } = setup((key) => key.includes(':s1:'));
    prisma.submission.findMany.mockResolvedValueOnce([
      submissionRow('s1', started),
      submissionRow('s3', started),
    ]);
    await service.raiseFor(caller('TL'), NOW);
    const keys = vi
      .mocked(createNotifications)
      .mock.calls.flatMap((c) => c[1])
      .map((r) => r.slaKey);
    expect(keys).toEqual([`1:SHORTLIST:s3:${started.toISOString()}`]);
  });

  it('looks up told notices only for the caller own keys', async () => {
    const { service, prisma } = setup();
    prisma.submission.findMany.mockResolvedValueOnce([
      submissionRow('s1', started),
    ]);
    await service.raiseFor(caller('TL'), NOW);
    expect(prisma.notification.findMany).toHaveBeenCalledWith({
      where: {
        userId: ME,
        slaKey: { in: [`1:SHORTLIST:s1:${started.toISOString()}`] },
      },
      select: { slaKey: true },
    });
  });

  it('does not tell a level 2 person that a level 1 notice was sent', async () => {
    const { service, prisma } = setup((key) => key.startsWith('1:'));
    prisma.submission.findMany.mockResolvedValueOnce([
      submissionRow('s1', started),
    ]);
    await service.raiseFor(caller('MANAGER'), NOW);
    const rows = vi.mocked(createNotifications).mock.calls.flatMap((c) => c[1]);
    expect(rows).toHaveLength(1);
    expect(rows[0].slaKey).toMatch(/^2:SHORTLIST:s1:/);
  });
});

describe('SlaEscalationService.raiseFor paging', () => {
  const rows = (from: number, count: number, prefix = 's') =>
    Array.from({ length: count }, (_, i) =>
      submissionRow(
        `${prefix}${from + i}`,
        new Date(NOW.getTime() - (60 + i) * HOUR_MS),
      ),
    );

  it('stops after a short page without asking for another', async () => {
    const { service, prisma } = setup();
    prisma.submission.findMany.mockResolvedValueOnce(rows(0, 99));
    await service.raiseFor(caller('TL'), NOW);
    // SHORTLIST once, JOINING once.
    expect(prisma.submission.findMany).toHaveBeenCalledTimes(2);
    expect(notified(1)).toHaveLength(50);
  });

  it('writes at most 50 notices for one clock, the most overdue first', async () => {
    const { service, prisma } = setup();
    prisma.submission.findMany.mockResolvedValueOnce(rows(0, 100));
    await service.raiseFor(caller('TL'), NOW);
    expect(notified(1)).toHaveLength(50);
    expect(notified(1)[0].slaKey).toContain(':s0:');
    expect(notified(1)[49].slaKey).toContain(':s49:');
    // The cap is reached on the first page, so no second page is read for it.
    expect(prisma.submission.findMany).toHaveBeenCalledTimes(2);
  });

  it('skips pages of already-told breaches until fresh ones turn up', async () => {
    const { service, prisma } = setup((key) => key.includes(':old'));
    prisma.submission.findMany
      .mockResolvedValueOnce(rows(0, 100, 'old'))
      .mockResolvedValueOnce(rows(0, 30, 'new'));
    await service.raiseFor(caller('TL'), NOW);
    const calls = prisma.submission.findMany.mock.calls;
    expect(calls[0][0].skip).toBe(0);
    expect(calls[1][0].skip).toBe(100);
    expect(notified(1)).toHaveLength(30);
    expect(notified(1)[0].slaKey).toContain(':new0:');
  });

  it('gives up after five pages that are all told', async () => {
    const { service, prisma } = setup((key) => key.includes(':old'));
    prisma.submission.findMany.mockResolvedValue(rows(0, 100, 'old'));
    await service.raiseFor(caller('TL'), NOW);
    // Five pages for SHORTLIST, five for JOINING.
    expect(prisma.submission.findMany).toHaveBeenCalledTimes(10);
    expect(
      prisma.submission.findMany.mock.calls.slice(0, 5).map((c) => c[0].skip),
    ).toEqual([0, 100, 200, 300, 400]);
    expect(notified(1)).toEqual([]);
  });

  it('collects fresh breaches across pages up to the cap', async () => {
    const { service, prisma } = setup((key) => key.includes(':old'));
    prisma.submission.findMany
      .mockResolvedValueOnce([...rows(0, 70, 'old'), ...rows(0, 30, 'a')])
      .mockResolvedValueOnce(rows(0, 100, 'b'));
    await service.raiseFor(caller('TL'), NOW);
    const out = notified(1);
    expect(out).toHaveLength(50);
    expect(out.slice(0, 30).every((r) => r.slaKey?.includes(':a'))).toBe(true);
    expect(out[30].slaKey).toContain(':b0:');
  });
});

describe('SlaEscalationService.raiseFor feedback paging and empty scans', () => {
  const interviews = (from: number, count: number, prefix: string) =>
    Array.from({ length: count }, (_, i) =>
      interviewRow(
        `${prefix}${from + i}`,
        new Date(NOW.getTime() - (30 + i) * HOUR_MS),
      ),
    );

  it('an empty first page stops without asking for the told list and writes an empty batch', async () => {
    const { service, prisma } = setup();
    await service.raiseFor(caller('TL'), NOW);
    expect(prisma.interview.findMany).toHaveBeenCalledTimes(1);
    expect(prisma.notification.findMany).not.toHaveBeenCalled();
    expect(notified(0)).toEqual([]);
  });

  it('skips pages of told interviews, then pages on from skip 100 until a short page', async () => {
    const { service, prisma } = setup((key) => key.includes(':old'));
    prisma.interview.findMany
      .mockResolvedValueOnce(interviews(0, 100, 'old'))
      .mockResolvedValueOnce(interviews(0, 30, 'new'));
    await service.raiseFor(caller('TL'), NOW);
    const calls = prisma.interview.findMany.mock.calls;
    expect(calls.map((c) => c[0].skip)).toEqual([0, 100]);
    expect(calls.every((c) => c[0].take === 100)).toBe(true);
    expect(notified(0)).toHaveLength(30);
    expect(notified(0)[0].slaKey).toContain(':FEEDBACK:new0:');
  });

  it('stops at 50 feedback notices, the most overdue (first by start) first, without a second page', async () => {
    const { service, prisma } = setup();
    prisma.interview.findMany.mockResolvedValueOnce(interviews(0, 100, 'i'));
    await service.raiseFor(caller('TL'), NOW);
    expect(prisma.interview.findMany).toHaveBeenCalledTimes(1);
    expect(notified(0)).toHaveLength(50);
    expect(notified(0)[0].slaKey).toContain(':i0:');
    expect(notified(0)[49].slaKey).toContain(':i49:');
  });

  it('gives up on feedback after five pages that are all told', async () => {
    const { service, prisma } = setup((key) => key.includes(':old'));
    prisma.interview.findMany.mockResolvedValue(interviews(0, 100, 'old'));
    await service.raiseFor(caller('TL'), NOW);
    expect(prisma.interview.findMany.mock.calls.map((c) => c[0].skip)).toEqual([
      0, 100, 200, 300, 400,
    ]);
    expect(notified(0)).toEqual([]);
  });
});

describe('SlaEscalationService.raiseFor failures', () => {
  it('retries a person on the next check when the targets could not be read', async () => {
    const { service, settings, prisma } = setup();
    settings.get.mockRejectedValueOnce(new Error('settings down'));
    await expect(service.raiseFor(caller('TL'), NOW)).rejects.toThrow(
      'settings down',
    );
    expect(prisma.interview.findMany).not.toHaveBeenCalled();
    // Thirty seconds later: a failed check must not hold the person off for the whole minute.
    const hours: Record<string, number> = {
      'sla.feedbackHours': 24,
      'sla.shortlistHours': 48,
      'sla.joiningDays': 7,
    };
    settings.get.mockImplementation((key: string) =>
      Promise.resolve(hours[key]),
    );
    await service.raiseFor(caller('TL'), new Date(NOW.getTime() + 30_000));
    expect(prisma.interview.findMany).toHaveBeenCalledTimes(1);
    expect(createNotifications).toHaveBeenCalledTimes(3);
  });

  it('lets a database error from the notice write reach the caller, runs no later clock, and retries next time', async () => {
    const { service, prisma } = setup();
    vi.mocked(createNotifications).mockRejectedValueOnce(new Error('db down'));
    await expect(service.raiseFor(caller('TL'), NOW)).rejects.toThrow(
      'db down',
    );
    // FEEDBACK is the first clock; SHORTLIST and JOINING never ran.
    expect(createNotifications).toHaveBeenCalledTimes(1);
    expect(prisma.submission.findMany).not.toHaveBeenCalled();
    await service.raiseFor(caller('TL'), new Date(NOW.getTime() + 1000));
    expect(createNotifications).toHaveBeenCalledTimes(4);
  });

  it('keeps the throttle after a check that worked', async () => {
    const { service, settings } = setup();
    await service.raiseFor(caller('TL'), NOW);
    await service.raiseFor(caller('TL'), new Date(NOW.getTime() + 1000));
    expect(settings.get).toHaveBeenCalledTimes(3);
  });
});
