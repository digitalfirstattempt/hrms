import { HttpException, HttpStatus, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Clock } from '../auth/login-throttle.js';

/** Requests of any kind one IP may make to the public intake in one window (T-830, D-324). */
export const INTAKE_REQUESTS_PER_IP = 60;
/** Shipped cap of submissions (the form itself) one IP may make in one hour; `INTAKE_SUBMITS_PER_IP` in the environment sets it (T-1475). */
export const INTAKE_SUBMITS_PER_IP = 5;

/** Reads `INTAKE_SUBMITS_PER_IP`: a whole number from 1 up, else the API refuses to start. */
export function intakeSubmitsPerIp(config: ConfigService): number {
  const raw = config.getOrThrow<string | number>('INTAKE_SUBMITS_PER_IP');
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 1) {
    throw new Error('INTAKE_SUBMITS_PER_IP must be a whole number, 1 or more.');
  }
  return n;
}
/** Document uploads one IP may make in one hour. */
export const INTAKE_UPLOADS_PER_IP = 40;
/**
 * The public job page (T-1712): one office, college or campus network often sends many applicants from one address,
 * so its own counters are far wider than the client intake's. The per-phone cap on stored forms (D-1707) still holds.
 */
export const JOB_REQUESTS_PER_IP = 600;
/** Application forms one IP may send in one hour on the job page. */
export const JOB_SUBMITS_PER_IP = 200;
/** Forms with a resume one IP may send in one hour on the job page. */
export const JOB_UPLOADS_PER_IP = 100;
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

type Window = { count: number; start: number; windowMs: number };

/**
 * The key one client counts under: an IPv4 address (or an IPv4-mapped IPv6 one) as it is, any
 * other IPv6 address by its /64 prefix, since one subscriber holds a whole /64 and can rotate
 * addresses inside it at will. Anything unparseable is kept as it is.
 */
export function intakeClientKey(ip: string): string {
  const bare = ip.split('%')[0]!.toLowerCase();
  const mapped = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/.exec(bare);
  if (mapped) return mapped[1]!;
  if (!bare.includes(':')) return bare;
  const [head, tail, ...rest] = bare.split('::');
  if (
    rest.length > 0 ||
    (tail === undefined && head!.split(':').length !== 8)
  ) {
    return bare;
  }
  const front = head === '' ? [] : head!.split(':');
  const back = tail === undefined || tail === '' ? [] : tail.split(':');
  const missing = 8 - front.length - back.length;
  if (missing < 0 || (tail !== undefined && missing < 1)) return bare;
  const groups = [...front, ...Array<string>(missing).fill('0'), ...back];
  if (groups.length !== 8 || !groups.every((g) => /^[0-9a-f]{1,4}$/.test(g))) {
    return bare;
  }
  return `${groups
    .slice(0, 4)
    .map((g) => g.padStart(4, '0'))
    .join(':')}::/64`;
}

/**
 * Fixed-window rate limit of the public client intake, per client IP (T-830, D-324): every request
 * counts against `requests`, and the form and the uploads count against their own hourly caps too.
 * IPv6 clients count by /64. In memory, one API instance (as the sign-in throttle, D-020); the
 * check and the count are one synchronous step, so parallel requests cannot all pass. When the
 * map is full of live windows a new client is refused (429) rather than evicting live counters.
 */
@Injectable()
export class IntakeThrottle {
  private readonly windows = new Map<string, Window>();

  private readonly submitsPerIp: number;

  constructor(
    private readonly clock: Clock,
    config: ConfigService,
  ) {
    this.submitsPerIp = intakeSubmitsPerIp(config);
  }

  /** Counts one request of `kind`; throws 429 over the limits. */
  hit(ip: string, kind: 'request' | 'submit' | 'upload' = 'request'): void {
    const client = intakeClientKey(ip);
    this.count(`all:${client}`, INTAKE_REQUESTS_PER_IP, INTAKE_WINDOW_MS);
    if (kind === 'submit') {
      this.count(`submit:${client}`, this.submitsPerIp, INTAKE_HOUR_MS);
    } else if (kind === 'upload') {
      this.count(`upload:${client}`, INTAKE_UPLOADS_PER_IP, INTAKE_HOUR_MS);
    }
  }

  /**
   * Counts one request of the public job page (T-1712) on its own wider counters, so a shared office address is not
   * shut out after a handful of applicants. A form with a resume counts as a submit and an upload.
   */
  hitJob(ip: string, kind: 'request' | 'submit' | 'upload'): void {
    const client = intakeClientKey(ip);
    this.count(`job:${client}`, JOB_REQUESTS_PER_IP, INTAKE_WINDOW_MS);
    if (kind === 'request') return;
    this.count(`job-submit:${client}`, JOB_SUBMITS_PER_IP, INTAKE_HOUR_MS);
    if (kind === 'upload') {
      this.count(`job-upload:${client}`, JOB_UPLOADS_PER_IP, INTAKE_HOUR_MS);
    }
  }

  private count(key: string, limit: number, windowMs: number): void {
    const now = this.clock.now();
    let window = this.windows.get(key);
    if (!window || now - window.start >= windowMs) {
      if (!window) this.admit(now);
      window = { count: 0, start: now, windowMs };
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

  /** Makes room for a new key by dropping expired windows; refuses when every window is live. */
  private admit(now: number): void {
    // Cheap pass: the oldest windows are the likeliest to be over.
    for (const [key, window] of this.windows) {
      if (now - window.start < window.windowMs) break;
      this.windows.delete(key);
    }
    if (this.windows.size < INTAKE_MAX_KEYS) return;
    let soonest = Infinity;
    for (const [key, window] of this.windows) {
      const end = window.start + window.windowMs;
      if (end <= now) this.windows.delete(key);
      else soonest = Math.min(soonest, end);
    }
    if (this.windows.size < INTAKE_MAX_KEYS) return;
    throw new TooManyIntakeRequestsException(Math.ceil((soonest - now) / 1000));
  }
}
