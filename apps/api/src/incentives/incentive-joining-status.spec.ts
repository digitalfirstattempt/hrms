import { describe, expect, it } from 'vitest';
import { joiningStatusOf } from './incentive-joining-status.js';

const day = new Date('2026-11-01');

describe('joiningStatusOf (T-2304)', () => {
  it('is Joined until a manager confirms the joiner is working', () => {
    expect(
      joiningStatusOf({
        activeSince: null,
        droppedOn: null,
        replacementCases: [],
      }),
    ).toBe('JOINED');
  });
  it('is Active once confirmed', () => {
    expect(
      joiningStatusOf({
        activeSince: day,
        droppedOn: null,
        replacementCases: [],
      }),
    ).toBe('ACTIVE');
  });
  it('is Dropped with no fulfilled replacement, Replaced with one', () => {
    expect(
      joiningStatusOf({
        activeSince: null,
        droppedOn: day,
        replacementCases: [],
      }),
    ).toBe('DROPPED');
    expect(
      joiningStatusOf({
        activeSince: null,
        droppedOn: day,
        replacementCases: [{}],
      }),
    ).toBe('REPLACED');
  });
});
