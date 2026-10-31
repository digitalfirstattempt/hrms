import { presenceStatus } from './presence.js';

const NOW = new Date('2026-10-13T10:00:00Z');
const minutesAgo = (m: number) => new Date(NOW.getTime() - m * 60_000);
const base = { openDay: true, onBreak: false, idleMinutes: 10, now: NOW };

describe('presenceStatus (T-798)', () => {
  it('is online while the last activity is inside the threshold', () => {
    expect(presenceStatus({ ...base, lastActiveAt: minutesAgo(9) })).toBe(
      'ONLINE',
    );
  });

  it('turns idle at the threshold, not after it', () => {
    expect(presenceStatus({ ...base, lastActiveAt: minutesAgo(10) })).toBe(
      'IDLE',
    );
    expect(presenceStatus({ ...base, lastActiveAt: minutesAgo(45) })).toBe(
      'IDLE',
    );
  });

  it('is idle when checked in with no activity recorded', () => {
    expect(presenceStatus({ ...base, lastActiveAt: null })).toBe('IDLE');
  });

  it('shows an open break whatever the activity', () => {
    expect(
      presenceStatus({ ...base, onBreak: true, lastActiveAt: minutesAgo(0) }),
    ).toBe('ON_BREAK');
  });

  it('is offline without an open check-in, even with fresh activity or a stray break', () => {
    expect(
      presenceStatus({ ...base, openDay: false, lastActiveAt: minutesAgo(0) }),
    ).toBe('OFFLINE');
    expect(
      presenceStatus({
        ...base,
        openDay: false,
        onBreak: true,
        lastActiveAt: null,
      }),
    ).toBe('OFFLINE');
  });

  it('follows the threshold it is given', () => {
    const lastActiveAt = minutesAgo(3);
    expect(presenceStatus({ ...base, idleMinutes: 5, lastActiveAt })).toBe(
      'ONLINE',
    );
    expect(presenceStatus({ ...base, idleMinutes: 2, lastActiveAt })).toBe(
      'IDLE',
    );
  });
});
