import { INTERVIEW_OUTCOMES } from '@fa/shared';
import { describe, expect, it } from 'vitest';
import { MAX_ROUND } from '../interviews/dto/create-interview.dto.js';
import { matches } from '../submissions/lineup-states-spec.js';
import {
  ATTENDED_LATER,
  interviewOutcomeWhere,
  interviewResultFilterWhere,
} from './interview-outcome.js';

describe('interviewOutcomeWhere', () => {
  it('ALL is every round not cancelled, the total of the four segments (T-2507)', () => {
    expect(interviewOutcomeWhere('ALL')).toEqual({
      status: { not: 'CANCELLED' },
    });
  });

  it('uses the status for Scheduled and No show', () => {
    expect(interviewOutcomeWhere('SCHEDULED')).toEqual({ status: 'SCHEDULED' });
    expect(interviewOutcomeWhere('NO_SHOW')).toEqual({ status: 'NO_SHOW' });
  });

  it('splits Completed by the stage: Selected and Joined are Selected, every other stage is Completed', () => {
    expect(interviewOutcomeWhere('SELECTED')).toEqual({
      status: 'COMPLETED',
      submission: { stage: { in: ['SELECTED', 'JOINED'] } },
    });
    expect(interviewOutcomeWhere('COMPLETED')).toEqual({
      status: 'COMPLETED',
      submission: { stage: { notIn: ['SELECTED', 'JOINED'] } },
    });
  });

  it('never covers a cancelled interview', () => {
    for (const outcome of INTERVIEW_OUTCOMES) {
      expect(interviewOutcomeWhere(outcome)).not.toMatchObject({
        status: 'CANCELLED',
      });
    }
  });
});

describe('interviewResultFilterWhere (T-2332)', () => {
  const now = new Date('2026-12-10T10:00:00Z');
  it('maps each recorded result to a Completed interview with it', () => {
    for (const result of [
      'SELECTED',
      'REJECTED',
      'NOT_INTERESTED',
      'HOLD',
    ] as const) {
      expect(interviewResultFilterWhere(result, now)).toEqual({
        status: 'COMPLETED',
        result,
      });
    }
  });
  it('maps Pending to a past Scheduled interview with no result, of a candidate who neither joined nor was dropped (T-2507)', () => {
    expect(interviewResultFilterWhere('PENDING', now)).toEqual({
      status: 'SCHEDULED',
      result: null,
      submission: { stage: { notIn: ['JOINED', 'DROPPED'] } },
      NOT: ATTENDED_LATER,
      OR: [
        { timeSet: true, scheduledAt: { lt: now } },
        {
          timeSet: false,
          scheduledAt: { lt: new Date('2026-12-09T10:00:00Z') },
        },
      ],
    });
  });
});

describe('ATTENDED_LATER (T-2560a)', () => {
  /** Whether round `round` counts as passed, for a candidate with these rounds. */
  const later = (round: number, rounds: [number, string][]) =>
    matches(ATTENDED_LATER, {
      round,
      submission: {
        interviews: rounds.map(([n, status]) => ({ round: n, status })),
      },
    });

  it('is true only when a later round was attended', () => {
    expect(
      later(1, [
        [1, 'NO_SHOW'],
        [2, 'COMPLETED'],
      ]),
    ).toBe(true);
    expect(later(1, [[1, 'SCHEDULED']])).toBe(false);
    for (const status of ['SCHEDULED', 'NO_SHOW', 'CANCELLED']) {
      expect(
        later(1, [
          [1, 'NO_SHOW'],
          [2, status],
        ]),
      ).toBe(false);
    }
    // An earlier attended round says nothing of the next one.
    expect(
      later(2, [
        [1, 'COMPLETED'],
        [2, 'SCHEDULED'],
      ]),
    ).toBe(false);
  });

  it('covers every round but the last, which has none after it', () => {
    expect(
      later(MAX_ROUND - 1, [
        [MAX_ROUND - 1, 'NO_SHOW'],
        [MAX_ROUND, 'COMPLETED'],
      ]),
    ).toBe(true);
    expect(later(MAX_ROUND, [[MAX_ROUND, 'COMPLETED']])).toBe(false);
  });
});
