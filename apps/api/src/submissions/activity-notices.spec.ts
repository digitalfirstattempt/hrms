import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  notifyInterviewResult,
  notifyInterviewScheduled,
  notifyStageMoved,
} from './activity-notices.js';

const sent = vi.hoisted(() => ({
  calls: [] as {
    actor: { id: string; agencyId: string };
    notice: {
      kind: string;
      message: (by: string) => string;
      userIds: (string | null)[];
      clientId?: string;
    };
  }[],
}));
vi.mock('../common/activity-notice.js', () => ({
  notifyActivity: vi.fn(
    (
      _tx: unknown,
      actor: { id: string; agencyId: string },
      notice: (typeof sent.calls)[number]['notice'],
    ) => {
      sent.calls.push({ actor, notice });
      return Promise.resolve(1);
    },
  ),
}));

const submission = (over: object = {}) => ({
  owner: { id: 'recruiter', reportsTo: { id: 'tl', role: 'TL' } },
  candidate: { name: 'Deepa', vendorId: null as string | null },
  requirement: {
    assignments: [] as { userId: string }[],
    covers: [] as { toUserId: string }[],
    client: { id: 'c1', name: 'Acme', managerId: 'manager', agencyId: 'a1' },
  },
  ...over,
});

function build(row = submission(), rules: object[] = []) {
  const findUniqueOrThrow = vi.fn().mockResolvedValue(row);
  return {
    tx: {
      submission: { findUniqueOrThrow },
      pipelineStageRule: { findMany: vi.fn().mockResolvedValue(rules) },
    } as never,
    findUniqueOrThrow,
  };
}

beforeEach(() => {
  sent.calls.length = 0;
});

describe('notifyStageMoved (T-2452)', () => {
  it.each([
    ['INTERESTED', 'CV_SUBMITTED'],
    ['SCREENING', 'INTERVIEW_SCHEDULED'],
    ['INTERVIEW_COMPLETED', 'DROPPED'],
    ['DROPPED', 'INTERESTED'],
  ] as const)('writes for %s to %s, naming both stages', async (from, to) => {
    const { tx } = build();
    await notifyStageMoved(tx, {
      submissionId: 's1',
      from,
      to,
      changedById: 'mover',
    });
    expect(sent.calls).toHaveLength(1);
    expect(sent.calls[0]!.actor).toEqual({ id: 'mover', agencyId: 'a1' });
    expect(sent.calls[0]!.notice).toMatchObject({
      kind: 'STAGE_MOVED',
      userIds: ['recruiter', 'tl', 'manager'],
      clientId: 'c1',
    });
    expect(sent.calls[0]!.notice.message('Tina')).toMatch(
      /^Tina moved Deepa from .+ to .+ at Acme\.$/,
    );
  });

  it.each([
    ['SCREENING', 'SELECTED'],
    ['SELECTED', 'JOINED'],
    ['INTERVIEW_COMPLETED', 'JOINED'],
    ['JOINED', 'DROPPED'],
    ['SCREENING', 'SCREENING'],
  ] as const)(
    'writes nothing for %s to %s, which has its own notice or is no move, and reads nothing',
    async (from, to) => {
      const { tx, findUniqueOrThrow } = build();
      await notifyStageMoved(tx, {
        submissionId: 's1',
        from,
        to,
        changedById: 'mover',
      });
      expect(sent.calls).toEqual([]);
      expect(findUniqueOrThrow).not.toHaveBeenCalled();
    },
  );

  it('names the stages as the agency renamed them (T-2508)', async () => {
    const { tx } = build(submission(), [
      { stage: 'INTERESTED', label: 'New profile', allowedFrom: [] },
    ]);
    await notifyStageMoved(tx, {
      submissionId: 's1',
      from: 'INTERESTED',
      to: 'SCREENING',
      changedById: 'mover',
    });
    expect(sent.calls[0]!.notice.message('Tina')).toBe(
      'Tina moved Deepa from New profile to Screening at Acme.',
    );
  });

  it("names the recruiter's Team Lead only when the line above is a Team Lead", async () => {
    const { tx } = build(
      submission({
        owner: { id: 'recruiter', reportsTo: { id: 'm', role: 'MANAGER' } },
      }),
    );
    await notifyStageMoved(tx, {
      submissionId: 's1',
      from: 'SCREENING',
      to: 'DROPPED',
      changedById: 'mover',
    });
    expect(sent.calls[0]!.notice.userIds).toEqual([
      'recruiter',
      null,
      'manager',
    ]);
    sent.calls.length = 0;
    const none = build(
      submission({ owner: { id: 'recruiter', reportsTo: null } }),
    );
    await notifyStageMoved(none.tx, {
      submissionId: 's1',
      from: 'SCREENING',
      to: 'DROPPED',
      changedById: 'mover',
    });
    expect(sent.calls[0]!.notice.userIds).toEqual([
      'recruiter',
      null,
      'manager',
    ]);
  });

  it.each([
    ['on the job (not on it)', [{ userId: 'other' }], [], null],
    [
      'on the job (put on it)',
      [{ userId: 'other' }, { userId: 'tl' }],
      [],
      'tl',
    ],
    ['on the job (a cover)', [{ userId: 'tl' }], [{ toUserId: 'tl' }], null],
  ])(
    'tells the Team Lead of a vendor’s candidate only when they are %s (T-2486a)',
    async (_label, assignments, covers, lead) => {
      const { requirement } = submission();
      const { tx, findUniqueOrThrow } = build(
        submission({
          candidate: { name: 'Deepa', vendorId: 'v1' },
          requirement: { ...requirement, assignments, covers },
        }),
      );
      await notifyStageMoved(tx, {
        submissionId: 's1',
        from: 'SCREENING',
        to: 'DROPPED',
        changedById: 'mover',
      });
      await notifyInterviewScheduled(tx, 'mover', {
        submissionId: 's1',
        scheduledAt: new Date('2026-12-11T06:00:00Z'),
      });
      await notifyInterviewResult(tx, 'mover', {
        submissionId: 's1',
        label: 'Selected',
      });
      expect(sent.calls.map((c) => c.notice.userIds)).toEqual(
        Array(3).fill(['recruiter', lead, 'manager']),
      );
      expect(findUniqueOrThrow.mock.calls[0]![0].select).toMatchObject({
        candidate: { select: { vendorId: true } },
        requirement: {
          select: {
            assignments: { select: { userId: true } },
            covers: { where: { status: 'ACTIVE' }, select: { toUserId: true } },
          },
        },
      });
    },
  );

  it('reads the placement by id once and lets a missing one propagate', async () => {
    const { tx, findUniqueOrThrow } = build();
    await notifyStageMoved(tx, {
      submissionId: 's1',
      from: 'SCREENING',
      to: 'DROPPED',
      changedById: 'mover',
    });
    expect(findUniqueOrThrow).toHaveBeenCalledTimes(1);
    expect(findUniqueOrThrow.mock.calls[0]![0].where).toEqual({ id: 's1' });
    findUniqueOrThrow.mockRejectedValueOnce(new Error('gone'));
    await expect(
      notifyStageMoved(tx, {
        submissionId: 's1',
        from: 'SCREENING',
        to: 'DROPPED',
        changedById: 'mover',
      }),
    ).rejects.toThrow('gone');
  });
});

describe('notifyInterviewScheduled (T-2452)', () => {
  it('names the candidate, the client and the day in India time', async () => {
    const { tx } = build();
    // 20:00 UTC on 11 Dec is already 12 Dec in India.
    await notifyInterviewScheduled(tx, 'actor', {
      submissionId: 's1',
      scheduledAt: new Date('2026-12-11T20:00:00Z'),
    });
    expect(sent.calls[0]!.actor).toEqual({ id: 'actor', agencyId: 'a1' });
    expect(sent.calls[0]!.notice).toMatchObject({
      kind: 'INTERVIEW_SCHEDULED',
      userIds: ['recruiter', 'tl', 'manager'],
      clientId: 'c1',
    });
    expect(sent.calls[0]!.notice.message('Tina')).toBe(
      'Tina scheduled an interview for Deepa at Acme on 12 Dec 2026.',
    );
  });
});

describe('notifyInterviewResult (T-2452)', () => {
  it('names the result as the app words it', async () => {
    const { tx } = build();
    await notifyInterviewResult(tx, 'actor', {
      submissionId: 's1',
      label: 'Selected',
    });
    expect(sent.calls[0]!.notice).toMatchObject({
      kind: 'INTERVIEW_RESULT',
      userIds: ['recruiter', 'tl', 'manager'],
    });
    expect(sent.calls[0]!.notice.message('Tina')).toBe(
      'Tina recorded the interview result of Deepa at Acme: Selected.',
    );
  });
});
