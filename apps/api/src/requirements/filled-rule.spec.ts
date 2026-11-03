import { describe, expect, it } from 'vitest';
import { decideStatus } from './filled-rule.js';

const base = {
  status: 'OPEN' as const,
  openings: 2,
  filledRule: 'CLOSE' as const,
  autoReopen: true,
  autoStatusAt: null,
};
const byRule = new Date('2026-11-03T00:00:00Z');

describe('decideStatus', () => {
  it('leaves an open job alone while openings are not filled', () => {
    expect(decideStatus(base, 1)).toBeNull();
  });

  it('closes or holds an open job once joined reaches openings', () => {
    expect(decideStatus(base, 2)).toBe('CLOSED');
    expect(decideStatus({ ...base, filledRule: 'HOLD' }, 3)).toBe('ON_HOLD');
  });

  it('does nothing when the rule is off', () => {
    expect(decideStatus({ ...base, filledRule: 'OFF' }, 5)).toBeNull();
  });

  it('never touches a job a person put on hold or closed', () => {
    expect(decideStatus({ ...base, status: 'CLOSED' }, 0)).toBeNull();
    expect(decideStatus({ ...base, status: 'ON_HOLD' }, 2)).toBeNull();
  });

  it('opens a job the rule closed once it is no longer filled', () => {
    const closed = { ...base, status: 'CLOSED' as const, autoStatusAt: byRule };
    expect(decideStatus(closed, 1)).toBe('OPEN');
    expect(decideStatus(closed, 2)).toBeNull();
  });

  it('keeps a rule-closed job closed when reopening is off', () => {
    const closed = {
      ...base,
      status: 'CLOSED' as const,
      autoStatusAt: byRule,
      autoReopen: false,
    };
    expect(decideStatus(closed, 0)).toBeNull();
  });

  it('does not reopen a rule-closed job whose rule was switched off while still filled', () => {
    const closed = {
      ...base,
      status: 'CLOSED' as const,
      autoStatusAt: byRule,
      filledRule: 'OFF' as const,
    };
    expect(decideStatus(closed, 2)).toBeNull();
  });
});
