import { HttpException, HttpStatus, Injectable } from '@nestjs/common';
import { Clock } from '../auth/login-throttle.js';

/** Requests of any kind one IP may make to the public intake in one window (T-830, D-324). */
export const INTAKE_REQUESTS_PER_IP = 60;
/** Submissions (the form itself) one IP may make in one hour. */
export const INTAKE_SUBMITS_PER_IP = 5;
/** Document uploads one IP may make in one hour. */
export const INTAKE_UPLOADS_PER_IP = 40;
export const INTAKE_WINDOW_MS = 15 * 60 * 1000;
export const INTAKE_HOUR_MS = 60 * 60 * 1000;
/** Most keys kept, so a flood of addresses cannot grow memory without limit. */
export const INTAKE_MAX_KEYS = 10_000;

export class TooManyIntakeRequestsException extends HttpException {
  constructor(readonly retryAfterSeconds: number) {
    const minutes = Math.max(1, Math.ceil(retryAfterSeconds / 60));
    super(
      {
        message: `Too many requests. Try again in ${minutes} ${minutes === 1 ? 'minute' : 'minutes'}.`,
        error: 'Too Many Requests',
        statusCode: HttpStatus.TOO_MANY_REQUESTS,
      },
      HttpStatus.TOO_MANY_REQUESTS,
    );
  }
}

type Window = { count: number; start: number };

/**
 * Fixed-window rate limit of the public client intake, per client IP (T-830, D-324): every request
 * counts against `requests`, and the form and the uploads count against their own hourly caps too.
 * In memory, one API instance (as the sign-in throttle, D-020); the check and the count are one
 * synchronous step, so parallel requests cannot all pass.
 */
@Injectable()
export class IntakeThrottle {
  private readonly windows = new Map<string, Window>();

  constructor(private readonly clock: Clock) {}

  /** Counts one request of `kind`; throws 429 over the limits. */
  hit(ip: string, kind: 'request' | 'submit' | 'upload' = 'request'): void {
    this.count(`all:${ip}`, INTAKE_REQUESTS_PER_IP, INTAKE_WINDOW_MS);
    if (kind === 'submit') {
      this.count(`submit:${ip}`, INTAKE_SUBMITS_PER_IP, INTAKE_HOUR_MS);
    } else if (kind === 'upload') {
      this.count(`upload:${ip}`, INTAKE_UPLOADS_PER_IP, INTAKE_HOUR_MS);
    }
  }

  private count(key: string, limit: number, windowMs: number): void {
    const now = this.clock.now();
    let window = this.windows.get(key);
    if (!window || now - window.start >= windowMs) {
      this.prune(now);
      window = { count: 0, start: now };
      // Re-insert so the map stays in window-start order.
      this.windows.delete(key);
      this.windows.set(key, window);
    }
    if (window.count >= limit) {
      throw new TooManyIntakeRequestsException(
        Math.ceil((window.start + windowMs - now) / 1000),
      );
    }
    window.count += 1;
  }

  /** Drops the oldest windows when the map is full, and any that are over an hour old. */
  private prune(now: number): void {
    for (const [key, window] of this.windows) {
      if (
        this.windows.size < INTAKE_MAX_KEYS &&
        now - window.start < INTAKE_HOUR_MS
      ) {
        break;
      }
      this.windows.delete(key);
    }
  }
}
