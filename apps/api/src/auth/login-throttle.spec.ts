import { HttpStatus } from '@nestjs/common';
import {
  Clock,
  FAILURE_WINDOW_MS,
  LoginThrottle,
  MAX_FAILURES_PER_EMAIL,
  MAX_FAILURES_PER_IP,
  MAX_TRACKED_KEYS,
  TooManyLoginAttemptsException,
} from './login-throttle.js';

const EMAIL = 'deepa@example.com';
const IP = '203.0.113.7';

/** The 429 `assertAllowed` throws, or undefined when it lets the sign-in through. */
function lockOf(
  throttle: LoginThrottle,
  email: string,
  ip: string,
): TooManyLoginAttemptsException | undefined {
  try {
    throttle.assertAllowed(email, ip);
    return undefined;
  } catch (err) {
    if (err instanceof TooManyLoginAttemptsException) return err;
    throw err;
  }
}

describe('LoginThrottle', () => {
  let now: number;
  let throttle: LoginThrottle;

  function fail(times: number, email = EMAIL, ip = IP) {
    for (let i = 0; i < times; i++) throttle.recordFailure(email, ip);
  }

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-10-09T10:00:00Z'));
    now = Date.now();
    throttle = new LoginThrottle(new Clock());
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('allows an email until it reaches the failure limit', () => {
    fail(MAX_FAILURES_PER_EMAIL - 1);
    expect(lockOf(throttle, EMAIL, IP)).toBeUndefined();

    fail(1);
    const lock = lockOf(throttle, EMAIL, IP);
    expect(lock?.getStatus()).toBe(HttpStatus.TOO_MANY_REQUESTS);
    expect(lock?.retryAfterSeconds).toBe(FAILURE_WINDOW_MS / 1000);
    expect(lock?.getResponse()).toEqual({
      message: 'Too many failed sign-in attempts. Try again in 15 minutes.',
      error: 'Too Many Requests',
      statusCode: 429,
    });
  });

  it('locks the email from any IP but leaves other emails alone', () => {
    fail(MAX_FAILURES_PER_EMAIL);
    expect(lockOf(throttle, EMAIL, '198.51.100.1')).toBeDefined();
    expect(
      lockOf(throttle, 'other@example.com', '198.51.100.1'),
    ).toBeUndefined();
  });

  it('locks an IP after its limit across many emails', () => {
    for (let i = 0; i < MAX_FAILURES_PER_IP - 1; i++) {
      throttle.recordFailure(`deepa+${i}@example.com`, IP);
    }
    expect(lockOf(throttle, 'fresh@example.com', IP)).toBeUndefined();

    throttle.recordFailure('last@example.com', IP);
    expect(lockOf(throttle, 'fresh@example.com', IP)).toBeDefined();
    expect(
      lockOf(throttle, 'fresh@example.com', '198.51.100.1'),
    ).toBeUndefined();
  });

  it('counts down Retry-After and unlocks when the window ends', () => {
    fail(MAX_FAILURES_PER_EMAIL);

    vi.advanceTimersByTime(FAILURE_WINDOW_MS - 61_000);
    const lock = lockOf(throttle, EMAIL, IP);
    expect(lock?.retryAfterSeconds).toBe(61);
    expect(lock?.message).toBe(
      'Too many failed sign-in attempts. Try again in 2 minutes.',
    );

    vi.advanceTimersByTime(60_500);
    expect(lockOf(throttle, EMAIL, IP)?.message).toBe(
      'Too many failed sign-in attempts. Try again in 1 minute.',
    );

    vi.advanceTimersByTime(500);
    expect(lockOf(throttle, EMAIL, IP)).toBeUndefined();
  });

  it('starts a new window after the old one ends', () => {
    fail(MAX_FAILURES_PER_EMAIL - 1);
    vi.advanceTimersByTime(FAILURE_WINDOW_MS);

    fail(MAX_FAILURES_PER_EMAIL - 1);
    expect(lockOf(throttle, EMAIL, IP)).toBeUndefined();
    fail(1);
    expect(lockOf(throttle, EMAIL, IP)?.retryAfterSeconds).toBe(
      FAILURE_WINDOW_MS / 1000,
    );
  });

  it('a success resets the email counter but not the IP counter', () => {
    for (let i = 0; i < MAX_FAILURES_PER_IP - 1; i++) {
      throttle.recordFailure(EMAIL, IP);
    }
    expect(lockOf(throttle, EMAIL, IP)).toBeDefined();

    throttle.recordSuccess(EMAIL);
    expect(lockOf(throttle, EMAIL, '198.51.100.1')).toBeUndefined();

    throttle.recordFailure('other@example.com', IP);
    expect(lockOf(throttle, 'fresh@example.com', IP)).toBeDefined();
  });

  it('drops expired windows when it records a failure', () => {
    fail(1, 'a@example.com', '198.51.100.1');
    fail(1, 'b@example.com', '198.51.100.2');
    expect(throttle.trackedKeys()).toEqual({ emails: 2, ips: 2 });

    vi.advanceTimersByTime(FAILURE_WINDOW_MS);
    fail(1, 'c@example.com', '198.51.100.3');
    expect(throttle.trackedKeys()).toEqual({ emails: 1, ips: 1 });
  });

  it('keeps at most MAX_TRACKED_KEYS keys, dropping the oldest', () => {
    for (let i = 0; i < MAX_TRACKED_KEYS + 5; i++) {
      throttle.recordFailure(`deepa+${i}@example.com`, IP);
    }
    expect(throttle.trackedKeys()).toEqual({
      emails: MAX_TRACKED_KEYS,
      ips: 1,
    });

    // The newest email is still counted; the first one was dropped.
    const newest = `deepa+${MAX_TRACKED_KEYS + 4}@example.com`;
    fail(MAX_FAILURES_PER_EMAIL - 1, newest, '198.51.100.9');
    expect(lockOf(throttle, newest, '198.51.100.9')).toBeDefined();
    fail(MAX_FAILURES_PER_EMAIL - 1, 'deepa+0@example.com', '198.51.100.9');
    expect(
      lockOf(throttle, 'deepa+0@example.com', '198.51.100.8'),
    ).toBeUndefined();
  });

  it('reads time from the clock it is given', () => {
    const clock = { now: () => now };
    const fixed = new LoginThrottle(clock);
    for (let i = 0; i < MAX_FAILURES_PER_EMAIL; i++)
      fixed.recordFailure(EMAIL, IP);
    now += FAILURE_WINDOW_MS;
    expect(lockOf(fixed, EMAIL, IP)).toBeUndefined();
  });
});
