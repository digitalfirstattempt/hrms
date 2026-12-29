import { slaNoticeMessage } from '../notifications/sla-escalation.service.js';
import {
  ATTENDED_LATER,
  AWAITING_RESULT,
  pendingInterviewWhere,
} from '../common/interview-outcome.js';
import { LIVE_SUBMISSION } from '../common/live-submission.js';
import { interviewStartWhere } from '../interviews/schedule-round.js';
import {
  DAY_MS,
  HOUR_MS,
  feedbackWhere,
  sinceLabel,
  slaTargets,
  stageClockWhere,
} from './sla-clock.js';
import type { AppSettingsService } from '../app-settings/app-settings.service.js';

describe('sla clock', () => {
  it('reads the targets from the settings, joining in days', async () => {
    const values: Record<string, number> = {
      'sla.feedbackHours': 24,
      'sla.shortlistHours': 72,
      'sla.joiningDays': 30,
    };
    const settings = {
      get: (key: string) => Promise.resolve(values[key]),
    } as unknown as AppSettingsService;
    expect(
      await slaTargets(settings, '00000000-0000-4000-8000-000000000001'),
    ).toEqual({
      FEEDBACK: 24 * HOUR_MS,
      SHORTLIST: 72 * HOUR_MS,
      JOINING: 30 * DAY_MS,
    });
  });

  it('labels a duration in hours, then days from two days', () => {
    expect(sinceLabel(5.9 * HOUR_MS)).toBe('5h');
    expect(sinceLabel(47 * HOUR_MS)).toBe('47h');
    expect(sinceLabel(72 * HOUR_MS)).toBe('3d');
    expect(sinceLabel(-HOUR_MS)).toBe('0h');
  });

  it('words the notice by level', () => {
    expect(
      slaNoticeMessage('SHORTLIST', 1, 5 * HOUR_MS, 'Deepa for Job (Client)'),
    ).toBe('Shortlist SLA breached, 5h over: Deepa for Job (Client).');
    expect(slaNoticeMessage('JOINING', 2, 5 * DAY_MS, 'X')).toBe(
      'Escalated: Joining SLA breached, 5d over: X.',
    );
  });

  it('waits for feedback exactly on the rounds Interviews calls Pending: live, no result, not joined or dropped, no later round attended (T-2508, T-2560a)', () => {
    const now = new Date('2026-11-03T10:00:00Z');
    const where = feedbackWhere(now, null);
    expect(where.submission).toBe(LIVE_SUBMISSION);
    expect(where.AND).toContainEqual({
      status: 'SCHEDULED',
      result: null,
      submission: { stage: { notIn: ['JOINED', 'DROPPED'] } },
      NOT: ATTENDED_LATER,
    });
    expect(pendingInterviewWhere(now)).toMatchObject(AWAITING_RESULT);
    expect(where.AND).toContain(AWAITING_RESULT);
  });

  it('puts the window on the clock start', () => {
    const now = new Date('2026-11-03T10:00:00Z');
    const cutoff = new Date('2026-11-02T10:00:00Z');
    expect(feedbackWhere(now, { state: 'BREACHED', cutoff }).AND).toEqual([
      expect.objectContaining({ status: 'SCHEDULED' }),
      interviewStartWhere({ lte: cutoff }),
    ]);
    expect(feedbackWhere(now, { state: 'ON_TRACK', cutoff }).AND).toEqual([
      expect.objectContaining({ status: 'SCHEDULED' }),
      interviewStartWhere({ gt: cutoff, lte: now }),
    ]);
    // A day-only round starts its clock at the end of its India day (T-2157): on that day at
    // 15:30 India time (10:00 UTC) the clock of a round on 3 Nov has not started.
    const running = feedbackWhere(now, null).AND;
    expect(running).toContainEqual({
      OR: [
        { timeSet: true, scheduledAt: { lte: now } },
        {
          timeSet: false,
          scheduledAt: { lte: new Date('2026-11-02T10:00:00Z') },
        },
      ],
    });
    expect(
      JSON.stringify(stageClockWhere('JOINING', { state: 'BREACHED', cutoff })),
    ).toContain('"stage":"SELECTED"');
  });
});
