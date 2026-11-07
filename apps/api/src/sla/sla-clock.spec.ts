import { slaNoticeMessage } from '../notifications/sla-escalation.service.js';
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

  it('puts the window on the clock start', () => {
    const now = new Date('2026-11-03T10:00:00Z');
    const cutoff = new Date('2026-11-02T10:00:00Z');
    expect(feedbackWhere(now, { state: 'BREACHED', cutoff })).toMatchObject({
      status: 'SCHEDULED',
      scheduledAt: { lte: cutoff },
    });
    expect(feedbackWhere(now, { state: 'ON_TRACK', cutoff })).toMatchObject({
      scheduledAt: { gt: cutoff, lte: now },
    });
    expect(
      JSON.stringify(stageClockWhere('JOINING', { state: 'BREACHED', cutoff })),
    ).toContain('"stage":"SELECTED"');
  });
});
