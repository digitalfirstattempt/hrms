import { describe, expect, it } from 'vitest';
import {
  addMonths,
  escalationDueState,
  nextEscalationDay,
  proposeFromOf,
} from './rate-escalations.js';

describe('addMonths', () => {
  it('keeps the day and crosses a year', () => {
    expect(addMonths('2026-11-15', 3)).toBe('2027-02-15');
    expect(addMonths('2026-04-01', 12)).toBe('2027-04-01');
  });
  it('clamps to the last day of a shorter month', () => {
    expect(addMonths('2026-01-31', 1)).toBe('2026-02-28');
    expect(addMonths('2027-12-31', 2)).toBe('2028-02-29');
  });
});

describe('nextEscalationDay', () => {
  it('is null for a one-off', () => {
    expect(nextEscalationDay('2027-04-01', null, '2027-04-01')).toBeNull();
  });
  it('moves one period on', () => {
    expect(nextEscalationDay('2027-04-01', 12, '2027-04-01')).toBe(
      '2028-04-01',
    );
  });
  it('skips periods already gone', () => {
    expect(nextEscalationDay('2024-04-01', 12, '2026-11-06')).toBe(
      '2027-04-01',
    );
  });
  it('chains advances from the anchor so the day comes back where the month allows', () => {
    let day = '2027-01-31';
    const seen: string[] = [];
    for (let i = 0; i < 3; i += 1) {
      day = nextEscalationDay('2027-01-31', 1, day) as string;
      seen.push(day);
    }
    expect(seen).toEqual(['2027-02-28', '2027-03-31', '2027-04-30']);
    let leap = '2028-02-29';
    for (let i = 0; i < 4; i += 1)
      leap = nextEscalationDay('2028-02-29', 12, leap) as string;
    expect(leap).toBe('2032-02-29');
  });
});

describe('escalationDueState', () => {
  const nextOn = new Date('2027-04-01');
  const proposeFrom = new Date(proposeFromOf('2027-04-01', 30));
  it('waits before the lead window', () => {
    expect(escalationDueState({ nextOn, proposeFrom }, '2027-02-01')).toBe(
      'SCHEDULED',
    );
  });
  it('is due inside the window, through the day itself', () => {
    expect(escalationDueState({ nextOn, proposeFrom }, '2027-03-02')).toBe(
      'DUE',
    );
    expect(escalationDueState({ nextOn, proposeFrom }, '2027-04-01')).toBe(
      'DUE',
    );
  });
  it('is overdue once the day has passed', () => {
    expect(escalationDueState({ nextOn, proposeFrom }, '2027-04-02')).toBe(
      'OVERDUE',
    );
  });
});
