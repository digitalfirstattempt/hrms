import { HttpException, HttpStatus, Injectable } from '@nestjs/common';
import { Clock } from '../auth/login-throttle.js';

/** Length of a counting window, in milliseconds (10 minutes). */
export const QUESTION_WINDOW_MS = 10 * 60 * 1000;
/** Most people the counter keeps, so a flood of sessions cannot grow memory without limit. */
export const MAX_TRACKED_USERS = 10_000;
/** What `Retry-After` says while the person's last question is still being answered. */
const STILL_ANSWERING_SECONDS = 5;

/** 429 for a question over the limit, with the wait for the `Retry-After` header. */
export class TooManyQuestionsException extends HttpException {
  constructor(
    message: string,
    readonly retryAfterSeconds: number,
  ) {
    super(
      {
        message,
        error: 'Too Many Requests',
        statusCode: HttpStatus.TOO_MANY_REQUESTS,
      },
      HttpStatus.TOO_MANY_REQUESTS,
    );
  }
}

type Window = { count: number; windowStart: number };

/**
 * Limits what the assistant can spend per person (T-603, D-094): one question being answered at a
 * time and `limit` per 10 minutes (the Owner's setting `assistant.questionsPer10Min`, T-791), counted when a question starts, so a failed one
 * counts too. In memory, like the sign-in throttle (D-020): one API instance, and it resets when
 * the API restarts. Not a spend cap: that needs a number from the Owner.
 */
@Injectable()
export class AssistantThrottle {
  /** Insertion order is window-start order, because a new window re-inserts its key. */
  private readonly windows = new Map<string, Window>();
  private readonly answering = new Set<string>();

  constructor(private readonly clock: Clock) {}

  /**
   * Takes a question slot for `userId` (at most `limit` per window), or throws a 429. Synchronous,
   * so the check and the take cannot be split by a parallel question (two cannot both pass); call
   * it before the question's first model call. Returns the function that frees the "being
   * answered" slot; call it in a `finally`. Calling it twice does nothing.
   */
  reserve(userId: string, limit: number): () => void {
    if (this.answering.has(userId)) {
      throw new TooManyQuestionsException(
        'Your last question is still being answered. Wait for it, then ask again.',
        STILL_ANSWERING_SECONDS,
      );
    }
    const now = this.clock.now();
    this.prune(now);
    const window = this.windows.get(userId);
    if (window && window.count >= limit) {
      const wait = Math.ceil(
        (window.windowStart + QUESTION_WINDOW_MS - now) / 1000,
      );
      const minutes = Math.ceil(wait / 60);
      throw new TooManyQuestionsException(
        `You have asked ${limit} questions in the last 10 minutes. Try again in ${minutes} ${minutes === 1 ? 'minute' : 'minutes'}.`,
        wait,
      );
    }
    if (window) {
      window.count += 1;
    } else {
      if (this.windows.size >= MAX_TRACKED_USERS) {
        // Full of live windows: drop the oldest.
        const oldest = this.windows.keys().next();
        if (!oldest.done) this.windows.delete(oldest.value);
      }
      this.windows.set(userId, { count: 1, windowStart: now });
    }
    this.answering.add(userId);
    let freed = false;
    return () => {
      if (freed) return;
      freed = true;
      this.answering.delete(userId);
    };
  }

  /** Number of people being counted. For tests of the memory bound. */
  get trackedUsers(): number {
    return this.windows.size;
  }

  /** Drops expired windows. They sit at the front, so this stops at the first live one. */
  private prune(now: number): void {
    for (const [key, window] of this.windows) {
      if (now - window.windowStart < QUESTION_WINDOW_MS) return;
      this.windows.delete(key);
    }
  }
}
