import { HttpException, HttpStatus, Injectable } from '@nestjs/common';

/** Failed sign-ins allowed per email in one window (T-108, D-020). */
export const MAX_FAILURES_PER_EMAIL = 5;
/** Failed sign-ins allowed per client IP in one window. Higher than per email: an office shares one IP. */
export const MAX_FAILURES_PER_IP = 20;
/** Length of a counting window, in milliseconds (15 minutes). */
export const FAILURE_WINDOW_MS = 15 * 60 * 1000;
/** Most keys each counter keeps, so a flood of made-up emails cannot grow memory without limit. */
export const MAX_TRACKED_KEYS = 10_000;

/** The time source of {@link LoginThrottle}. Unit tests pass a fake one. */
@Injectable()
export class Clock {
  now(): number {
    return Date.now();
  }
}

/** 429 for a sign-in while the email or IP is locked, with the wait for the `Retry-After` header. */
export class TooManyLoginAttemptsException extends HttpException {
  constructor(readonly retryAfterSeconds: number) {
    const minutes = Math.ceil(retryAfterSeconds / 60);
    super(
      {
        message: `Too many failed sign-in attempts. Try again in ${minutes} ${minutes === 1 ? 'minute' : 'minutes'}.`,
        error: 'Too Many Requests',
        statusCode: HttpStatus.TOO_MANY_REQUESTS,
      },
      HttpStatus.TOO_MANY_REQUESTS,
    );
  }
}

type Window = { count: number; windowStart: number };

/**
 * Failed sign-in counter with a fixed 15-minute window, one per email and one per IP (D-020).
 * In memory: one API instance only, and it resets when the API restarts.
 */
class FailureCounter {
  /** Insertion order is window-start order, because a new window re-inserts its key. */
  private readonly windows = new Map<string, Window>();

  constructor(
    private readonly limit: number,
    private readonly clock: Clock,
  ) {}

  /** Seconds until `key` may try again, or 0 when it is not locked. */
  retryAfterSeconds(key: string): number {
    const window = this.windows.get(key);
    if (!window || window.count < this.limit) return 0;
    const left = window.windowStart + FAILURE_WINDOW_MS - this.clock.now();
    return left > 0 ? Math.ceil(left / 1000) : 0;
  }

  recordFailure(key: string): void {
    const now = this.clock.now();
    this.prune(now);
    const window = this.windows.get(key);
    if (window && now - window.windowStart < FAILURE_WINDOW_MS) {
      window.count += 1;
      return;
    }
    this.windows.delete(key);
    if (this.windows.size >= MAX_TRACKED_KEYS) {
      // Full of live windows: drop the oldest.
      const oldest = this.windows.keys().next();
      if (!oldest.done) this.windows.delete(oldest.value);
    }
    this.windows.set(key, { count: 1, windowStart: now });
  }

  reset(key: string): void {
    this.windows.delete(key);
  }

  get size(): number {
    return this.windows.size;
  }

  /** Drops expired windows. They sit at the front, so this stops at the first live one. */
  private prune(now: number): void {
    for (const [key, window] of this.windows) {
      if (now - window.windowStart < FAILURE_WINDOW_MS) return;
      this.windows.delete(key);
    }
  }
}

/**
 * Throttles failed sign-ins (T-108, D-020): 5 per email and 20 per client IP in 15 minutes.
 * Only failures count, unknown emails included, so a 429 tells nothing about which emails exist.
 * A successful sign-in resets its email's counter, not its IP's.
 */
@Injectable()
export class LoginThrottle {
  private readonly byEmail: FailureCounter;
  private readonly byIp: FailureCounter;

  constructor(clock: Clock) {
    this.byEmail = new FailureCounter(MAX_FAILURES_PER_EMAIL, clock);
    this.byIp = new FailureCounter(MAX_FAILURES_PER_IP, clock);
  }

  /** Throws a 429 when the email or the IP is locked. `email` is already normalized. */
  assertAllowed(email: string, ip: string): void {
    const wait = Math.max(
      this.byEmail.retryAfterSeconds(email),
      this.byIp.retryAfterSeconds(ip),
    );
    if (wait > 0) throw new TooManyLoginAttemptsException(wait);
  }

  recordFailure(email: string, ip: string): void {
    this.byEmail.recordFailure(email);
    this.byIp.recordFailure(ip);
  }

  recordSuccess(email: string): void {
    this.byEmail.reset(email);
  }

  /** Number of emails and IPs being counted. For tests of the memory bound. */
  trackedKeys(): { emails: number; ips: number } {
    return { emails: this.byEmail.size, ips: this.byIp.size };
  }
}
