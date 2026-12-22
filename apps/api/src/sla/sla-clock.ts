import type { SlaClock, SlaState } from '@fa/shared';
import { AppSettingsService } from '../app-settings/app-settings.service.js';
import { AWAITING_RESULT } from '../common/interview-outcome.js';
import { LIVE_SUBMISSION } from '../common/live-submission.js';
import type { Prisma } from '../generated/prisma/client.js';
import {
  interviewStartWhere,
  type StartBound,
} from '../interviews/schedule-round.js';

export const HOUR_MS = 60 * 60 * 1000;
export const DAY_MS = 24 * HOUR_MS;

/** The target of each clock in milliseconds, from the Owner's settings (D-198). */
export type SlaTargets = Record<SlaClock, number>;

export async function slaTargets(
  settings: AppSettingsService,
  agencyId: string,
): Promise<SlaTargets> {
  const [feedbackHours, shortlistHours, joiningDays] = await Promise.all([
    settings.get('sla.feedbackHours', agencyId),
    settings.get('sla.shortlistHours', agencyId),
    settings.get('sla.joiningDays', agencyId),
  ]);
  return {
    FEEDBACK: feedbackHours * HOUR_MS,
    SHORTLIST: shortlistHours * HOUR_MS,
    JOINING: joiningDays * DAY_MS,
  };
}

/**
 * A state and the moment the clock must have started by (or after) to be in it: BREACHED is a clock
 * that started at or before `cutoff` (now minus the target, or a multiple of it), ON_TRACK one that
 * started after it. `null` means every running clock.
 */
export type SlaWindow = { state: SlaState; cutoff: Date } | null;

/**
 * Interviews whose feedback clock is running (D-198): waiting for a result (`AWAITING_RESULT`, the rule of the Pending
 * list, so a candidate who joined or was dropped waits for nothing, T-2508) and already started. The clock
 * starts when the round starts (`interviewStart`: `scheduledAt`, or the end of the day for a
 * day-only round, T-2157), so the window is a filter on that.
 */
export function feedbackWhere(
  now: Date,
  window: SlaWindow,
): Prisma.InterviewWhereInput {
  const started: StartBound = !window
    ? { lte: now }
    : window.state === 'BREACHED'
      ? { lte: window.cutoff }
      : { gt: window.cutoff, lte: now };
  return {
    submission: LIVE_SUBMISSION,
    AND: [AWAITING_RESULT, interviewStartWhere(started)],
  };
}

/** The stage a submission waits in while each stage clock runs. */
export const CLOCK_STAGE = {
  SHORTLIST: 'CV_SUBMITTED',
  JOINING: 'SELECTED',
} as const satisfies Record<
  Exclude<SlaClock, 'FEEDBACK'>,
  Prisma.SubmissionWhereInput['stage']
>;

/**
 * Submissions whose shortlist or joining clock is running (D-198): in the clock's stage now. A
 * submission in a stage got there by its newest stage change, so the clock started at that row: it
 * is breached when no stage change is newer than `cutoff`, on track when one is.
 */
export function stageClockWhere(
  clock: Exclude<SlaClock, 'FEEDBACK'>,
  window: SlaWindow,
): Prisma.SubmissionWhereInput {
  const stage = CLOCK_STAGE[clock];
  const newer = (cutoff: Date) => ({ createdAt: { gt: cutoff } });
  return {
    AND: [
      LIVE_SUBMISSION,
      { stage },
      // The clock starts at a stage change, so a submission with none (never written by the app) has no clock.
      { stageChanges: { some: {} } },
      ...(window
        ? [
            {
              stageChanges:
                window.state === 'BREACHED'
                  ? { none: newer(window.cutoff) }
                  : { some: newer(window.cutoff) },
            },
          ]
        : []),
    ],
  };
}

/** `5h` under two days, `3d` from then on; whole units, rounded down. */
export function sinceLabel(ms: number): string {
  const hours = Math.max(0, Math.floor(ms / HOUR_MS));
  return hours < 48 ? `${hours}h` : `${Math.floor(hours / 24)}d`;
}
