import { matchesRow } from '../common/vendor-scope-spec.js';
import type { AppSettingsService } from '../app-settings/app-settings.service.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import {
  InterviewRemindersService,
  followUpInterviews,
  followUpMessage,
  pendingOutcomeInterviews,
  pendingOutcomeMessage,
  dueInterviews,
  reminderMessage,
} from './interview-reminders.service.js';
import { pendingInterviewWhere } from '../common/interview-outcome.js';

const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
// 10:00 India time.
const NOW = new Date('2026-10-31T04:30:00Z');
const MINUTE_MS = 60 * 1000;

describe('dueInterviews', () => {
  it('is a scheduled interview in the next 30 minutes on a live, undropped submission', () => {
    const where = dueInterviews(
      {
        agencyId: '00000000-0000-4000-8000-000000000001',
        id: id(1),
        role: 'RECRUITER',
      },
      NOW,
      30,
    );
    expect(where).toMatchObject({
      status: 'SCHEDULED',
      // A day-only interview has no time to remind before (T-2157).
      timeSet: true,
      scheduledAt: {
        gt: NOW,
        lte: new Date(NOW.getTime() + 30 * MINUTE_MS),
      },
    });
    expect(JSON.stringify(where.submission)).toContain(
      '"stage":{"not":"DROPPED"}',
    );
    expect(JSON.stringify(where.submission)).toContain('"archivedAt":null');
  });

  it('ends the window at the lead time it is given', () => {
    const where = dueInterviews(
      {
        agencyId: '00000000-0000-4000-8000-000000000001',
        id: id(1),
        role: 'RECRUITER',
      },
      NOW,
      90,
    );
    expect(where.scheduledAt).toEqual({
      gt: NOW,
      lte: new Date(NOW.getTime() + 90 * MINUTE_MS),
    });
  });

  it('names the submission owner only for a recruiter', () => {
    const where = dueInterviews(
      {
        agencyId: '00000000-0000-4000-8000-000000000001',
        id: id(1),
        role: 'RECRUITER',
      },
      NOW,
      30,
    );
    expect(where.submission).toEqual({
      AND: [
        expect.anything(),
        { stage: { not: 'DROPPED' } },
        { OR: [{ ownerId: id(1) }] },
      ],
    });
  });

  it("adds the team's submissions for a Team Lead, and not for a Manager", () => {
    const tl = dueInterviews(
      {
        agencyId: '00000000-0000-4000-8000-000000000001',
        id: id(2),
        role: 'TL',
      },
      NOW,
      30,
    );
    expect(JSON.stringify(tl.submission)).toContain(
      JSON.stringify({ owner: { reportsToId: id(2), archivedAt: null } }),
    );
    const manager = dueInterviews(
      {
        agencyId: '00000000-0000-4000-8000-000000000001',
        id: id(3),
        role: 'MANAGER',
      },
      NOW,
      30,
    );
    expect(JSON.stringify(manager.submission)).not.toContain('reportsToId');
  });
});

describe('a Team Lead is reminded of a vendor’s candidate only when put on the job (T-2486a)', () => {
  const tl = {
    agencyId: '00000000-0000-4000-8000-000000000001',
    id: id(2),
    role: 'TL' as const,
  };
  const OWNERS = {
    dueInterviews: dueInterviews(tl, NOW, 30).submission,
    followUpInterviews: followUpInterviews(tl, NOW).submission,
    pendingOutcomeInterviews: (
      pendingOutcomeInterviews(tl, NOW).AND as { submission?: unknown }[]
    )[2]?.submission,
  };
  const row = (over: {
    vendorId?: string;
    team?: string[];
    covering?: string[];
    ownerId?: string;
  }) => ({
    archivedAt: null,
    stage: 'SCREENING',
    ownerId: over.ownerId ?? id(1),
    owner: { reportsToId: id(2), archivedAt: null },
    candidate: { archivedAt: null, vendorId: over.vendorId ?? null },
    requirement: {
      archivedAt: null,
      assignments: (over.team ?? []).map((userId) => ({ userId })),
      covers: (over.covering ?? []).map((toUserId) => ({
        status: 'ACTIVE',
        toUserId,
      })),
    },
  });

  it.each(Object.entries(OWNERS))('%s', (_name, where) => {
    expect(matchesRow(where, row({}))).toBe(true);
    expect(matchesRow(where, row({ vendorId: 'v1' }))).toBe(false);
    expect(matchesRow(where, row({ vendorId: 'v1', team: [id(9)] }))).toBe(
      false,
    );
    expect(matchesRow(where, row({ vendorId: 'v1', team: [id(2)] }))).toBe(
      true,
    );
    // On the job only as a temporary cover.
    expect(
      matchesRow(
        where,
        row({ vendorId: 'v1', team: [id(2)], covering: [id(2)] }),
      ),
    ).toBe(false);
    expect(
      matchesRow(
        where,
        row({ vendorId: 'v1', team: [id(2)], covering: [id(9)] }),
      ),
    ).toBe(true);
    // Their own row, a vendor's included.
    expect(matchesRow(where, row({ vendorId: 'v1', ownerId: id(2) }))).toBe(
      true,
    );
  });
});

describe('reminderMessage', () => {
  it('writes the start time in India time', () => {
    expect(
      reminderMessage(NOW, 'Deepa', 'Telecaller', 'Deepa Textiles', 2),
    ).toBe(
      'Interview at 10:00 am: Deepa for Telecaller (Deepa Textiles), round 2.',
    );
  });
});

describe('InterviewRemindersService.raiseFor', () => {
  const interview = {
    id: id(10),
    round: 1,
    scheduledAt: new Date(NOW.getTime() + 20 * MINUTE_MS),
    submission: {
      candidate: { name: 'Deepa' },
      requirement: { title: 'Telecaller', client: { name: 'Deepa Textiles' } },
    },
  };
  let findMany: ReturnType<typeof vi.fn>;
  let createMany: ReturnType<typeof vi.fn>;
  let getSetting: ReturnType<typeof vi.fn>;
  let service: InterviewRemindersService;

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    // The first read is the due list; the follow-up read after it finds nothing unless a test says so.
    findMany = vi.fn().mockResolvedValueOnce([interview]).mockResolvedValue([]);
    createMany = vi.fn().mockResolvedValue([]);
    getSetting = vi.fn().mockResolvedValue(30);
    service = new InterviewRemindersService(
      {
        interview: { findMany },
        notification: { createManyAndReturn: createMany },
        platformNotificationEvent: { findMany: vi.fn().mockResolvedValue([]) },
        notificationEventSetting: { findMany: vi.fn().mockResolvedValue([]) },
        user: { findMany: vi.fn().mockResolvedValue([]) },
      } as unknown as PrismaService,
      { get: getSetting } as unknown as AppSettingsService,
    );
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('writes one reminder per due interview and skips ones already written', async () => {
    await service.raiseFor({
      agencyId: '00000000-0000-4000-8000-000000000001',
      id: id(1),
      role: 'RECRUITER',
    });
    expect(createMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: [
          {
            userId: id(1),
            kind: 'INTERVIEW_REMINDER',
            interviewId: id(10),
            message:
              'Interview at 10:20 am: Deepa for Telecaller (Deepa Textiles), round 1.',
          },
        ],
        skipDuplicates: true,
      }),
    );
  });

  it('writes nothing when no interview is due', async () => {
    findMany.mockReset().mockResolvedValue([]);
    await service.raiseFor({
      agencyId: '00000000-0000-4000-8000-000000000001',
      id: id(1),
      role: 'RECRUITER',
    });
    expect(createMany).not.toHaveBeenCalled();
  });

  it("looks ahead by the Owner's lead time setting", async () => {
    getSetting.mockResolvedValueOnce(45);
    await service.raiseFor({
      agencyId: '00000000-0000-4000-8000-000000000001',
      id: id(1),
      role: 'RECRUITER',
    });
    expect(getSetting).toHaveBeenCalledWith(
      'interviews.reminderLeadMinutes',
      '00000000-0000-4000-8000-000000000001',
    );
    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          scheduledAt: {
            gt: NOW,
            lte: new Date(NOW.getTime() + 45 * MINUTE_MS),
          },
        }),
      }),
    );
  });

  it('reads a bounded page', async () => {
    await service.raiseFor({
      agencyId: '00000000-0000-4000-8000-000000000001',
      id: id(1),
      role: 'RECRUITER',
    });
    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({ take: 50 }),
    );
  });
});

describe('followUpInterviews', () => {
  const caller = {
    agencyId: '00000000-0000-4000-8000-000000000001',
    id: id(1),
  };

  it('is a still-scheduled future interview moved before today, within three days', () => {
    const where = followUpInterviews({ ...caller, role: 'RECRUITER' }, NOW);
    // Today (India) starts 2026-10-30T18:30:00Z.
    const today = new Date('2026-10-30T18:30:00Z');
    expect(where).toMatchObject({
      status: 'SCHEDULED',
      scheduledAt: { gt: NOW },
      changes: {
        some: {
          rescheduleSide: { not: null },
          createdAt: {
            gte: new Date(today.getTime() - 3 * 24 * 3600 * 1000),
            lt: today,
          },
        },
      },
    });
    expect(JSON.stringify(where)).toContain(id(1));
  });

  it('adds the Team Lead team and leaves it out for a Recruiter', () => {
    const lead = JSON.stringify(
      followUpInterviews({ ...caller, role: 'TL' }, NOW),
    );
    const rec = JSON.stringify(
      followUpInterviews({ ...caller, role: 'RECRUITER' }, NOW),
    );
    expect(lead).toContain('reportsToId');
    expect(rec).not.toContain('reportsToId');
  });
});

describe('followUpMessage', () => {
  it('names who asked, the new time and the reason', () => {
    expect(
      followUpMessage(
        'CLIENT',
        new Date('2026-11-04T05:30:00Z'),
        'Deepa',
        'Telecaller',
        'Deepa Textiles',
        'Panel busy',
      ),
    ).toBe(
      'Client rescheduled: Deepa for Telecaller (Deepa Textiles), now 4 Nov, 11:00 am. Reason: Panel busy',
    );
  });
});

describe('InterviewRemindersService follow-up', () => {
  it('writes one follow-up per rescheduled interview', async () => {
    const createMany = vi.fn().mockResolvedValue({ count: 1 });
    const findMany = vi
      .fn()
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([
        {
          id: id(11),
          scheduledAt: new Date('2026-11-04T05:30:00Z'),
          submission: {
            candidate: { name: 'Deepa' },
            requirement: {
              title: 'Telecaller',
              client: { name: 'Deepa Textiles' },
            },
          },
          changes: [{ rescheduleSide: 'CANDIDATE', note: 'Travelling' }],
        },
      ])
      .mockResolvedValueOnce([]);
    const service = new InterviewRemindersService(
      {
        interview: { findMany },
        notification: { createMany },
        platformNotificationEvent: { findMany: vi.fn().mockResolvedValue([]) },
        notificationEventSetting: { findMany: vi.fn().mockResolvedValue([]) },
        user: { findMany: vi.fn().mockResolvedValue([]) },
      } as unknown as PrismaService,
      { get: vi.fn().mockResolvedValue(30) } as unknown as AppSettingsService,
    );
    await service.raiseFor({
      agencyId: '00000000-0000-4000-8000-000000000001',
      id: id(1),
      role: 'RECRUITER',
    });
    expect(createMany).toHaveBeenCalledWith({
      data: [
        {
          userId: id(1),
          kind: 'INTERVIEW_RESCHEDULE_FOLLOW_UP',
          interviewId: id(11),
          message:
            'Candidate rescheduled: Deepa for Telecaller (Deepa Textiles), now 4 Nov, 11:00 am. Reason: Travelling',
        },
      ],
      skipDuplicates: true,
    });
  });
});

describe('pendingOutcomeInterviews (T-2332)', () => {
  const caller = {
    agencyId: '00000000-0000-4000-8000-000000000001',
    id: id(1),
  };

  it('is a still-scheduled interview with no result dated before today, within three days', () => {
    const where = pendingOutcomeInterviews(
      { ...caller, role: 'RECRUITER' },
      NOW,
    );
    const today = new Date('2026-10-30T18:30:00Z');
    // The list's own Pending rule, so a joined or dropped candidate is not reminded about (T-2507).
    expect(where.AND).toContainEqual(pendingInterviewWhere(NOW));
    expect(where.AND).toContainEqual({
      scheduledAt: {
        gte: new Date(today.getTime() - 3 * 24 * 3600 * 1000),
        lt: today,
      },
    });
    expect(JSON.stringify(where)).toContain('"archivedAt":null');
    expect(JSON.stringify(where)).toContain(id(1));
  });

  it('adds the Team Lead team and leaves it out for a Recruiter', () => {
    expect(
      JSON.stringify(pendingOutcomeInterviews({ ...caller, role: 'TL' }, NOW)),
    ).toContain('reportsToId');
    expect(
      JSON.stringify(
        pendingOutcomeInterviews({ ...caller, role: 'RECRUITER' }, NOW),
      ),
    ).not.toContain('reportsToId');
  });

  it('words the reminder with the candidate, job, client and date', () => {
    expect(
      pendingOutcomeMessage(
        new Date('2026-10-30T05:30:00Z'),
        'Deepa',
        'Telecaller',
        'Deepa Textiles',
      ),
    ).toContain('Result pending: Deepa for Telecaller (Deepa Textiles)');
  });
});
