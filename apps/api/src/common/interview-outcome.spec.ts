import { INTERVIEW_OUTCOMES } from '@fa/shared';
import { describe, expect, it } from 'vitest';
import { interviewOutcomeWhere } from './interview-outcome.js';

describe('interviewOutcomeWhere', () => {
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
