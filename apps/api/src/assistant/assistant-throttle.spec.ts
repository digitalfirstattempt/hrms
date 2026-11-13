import { Clock } from '../auth/login-throttle.js';
import {
  AssistantThrottle,
  MAX_TRACKED_USERS,
  QUESTION_WINDOW_MS,
  TooManyQuestionsException,
} from './assistant-throttle.js';

/** The Owner's setting `assistant.questionsPer10Min`, at its default. */
const QUESTIONS_PER_WINDOW = 20;

function build() {
  const time = { at: 5_000_000 };
  const throttle = new AssistantThrottle({
    now: () => time.at,
  } as unknown as Clock);
  /** Asks and finishes at once. */
  const ask = (id: string) => throttle.reserve(id, QUESTIONS_PER_WINDOW)();
  return { time, throttle, ask };
}

describe('AssistantThrottle', () => {
  it(`allows ${QUESTIONS_PER_WINDOW} questions in a window and refuses the next with the wait`, () => {
    const { ask, throttle, time } = build();
    for (let i = 0; i < QUESTIONS_PER_WINDOW; i++) ask('u1');
    time.at += 90_000;
    let thrown: unknown;
    try {
      throttle.reserve('u1', QUESTIONS_PER_WINDOW);
    } catch (error) {
      thrown = error;
    }
    expect(thrown).toBeInstanceOf(TooManyQuestionsException);
    // 10 minutes less the 90 seconds that have passed.
    expect(thrown).toMatchObject({ retryAfterSeconds: 510 });
    expect((thrown as Error).message).toBe(
      'You have asked 20 questions in the last 10 minutes. Try again in 9 minutes.',
    );
  });

  it('counts to the limit it is given, so an Owner change applies at once (T-791)', () => {
    const { throttle } = build();
    for (let i = 0; i < 3; i++) throttle.reserve('u1', 3)();
    expect(() => throttle.reserve('u1', 3)).toThrow(
      /You have asked 3 questions/,
    );
    // A higher limit lets the same person in again within the same window.
    expect(() => throttle.reserve('u1', 4)()).not.toThrow();
  });

  it('says "1 minute" in the singular', () => {
    const { ask, throttle, time } = build();
    for (let i = 0; i < QUESTIONS_PER_WINDOW; i++) ask('u1');
    time.at += QUESTION_WINDOW_MS - 30_000;
    expect(() => throttle.reserve('u1', QUESTIONS_PER_WINDOW)).toThrow(
      /Try again in 1 minute\./,
    );
  });

  it('starts a new window once the old one is over', () => {
    const { ask, throttle, time } = build();
    for (let i = 0; i < QUESTIONS_PER_WINDOW; i++) ask('u1');
    time.at += QUESTION_WINDOW_MS;
    expect(() => ask('u1')).not.toThrow();
    // The new window counts from this question: 19 more fit, the 21st does not.
    for (let i = 0; i < QUESTIONS_PER_WINDOW - 1; i++) ask('u1');
    expect(() => throttle.reserve('u1', QUESTIONS_PER_WINDOW)).toThrow(
      TooManyQuestionsException,
    );
  });

  it('keeps people apart', () => {
    const { ask, throttle } = build();
    for (let i = 0; i < QUESTIONS_PER_WINDOW; i++) ask('u1');
    expect(() => ask('u2')).not.toThrow();
    expect(throttle.trackedUsers).toBe(2);
  });

  it('allows one question at a time per person, with a short Retry-After', () => {
    const { throttle } = build();
    const free = throttle.reserve('u1', QUESTIONS_PER_WINDOW);
    let thrown: unknown;
    try {
      throttle.reserve('u1', QUESTIONS_PER_WINDOW);
    } catch (error) {
      thrown = error;
    }
    expect(thrown).toMatchObject({ retryAfterSeconds: 5 });
    expect((thrown as Error).message).toMatch(/still being answered/);
    // Another person is not held up by it.
    expect(() => throttle.reserve('u2', QUESTIONS_PER_WINDOW)).not.toThrow();
    free();
    expect(() => throttle.reserve('u1', QUESTIONS_PER_WINDOW)).not.toThrow();
  });

  it('does not count a question it refused because one was running', () => {
    const { throttle } = build();
    const free = throttle.reserve('u1', QUESTIONS_PER_WINDOW);
    for (let i = 0; i < 50; i++)
      expect(() => throttle.reserve('u1', QUESTIONS_PER_WINDOW)).toThrow();
    free();
    // One counted so far: 19 more fit.
    for (let i = 0; i < QUESTIONS_PER_WINDOW - 1; i++)
      throttle.reserve('u1', QUESTIONS_PER_WINDOW)();
    expect(() => throttle.reserve('u1', QUESTIONS_PER_WINDOW)).toThrow(
      /20 questions/,
    );
  });

  it('frees the slot once however often the release is called, and never frees a later question', () => {
    const { throttle } = build();
    const first = throttle.reserve('u1', QUESTIONS_PER_WINDOW);
    first();
    const second = throttle.reserve('u1', QUESTIONS_PER_WINDOW);
    first();
    expect(() => throttle.reserve('u1', QUESTIONS_PER_WINDOW)).toThrow(
      /still being answered/,
    );
    second();
  });

  it('forgets expired windows, and keeps memory bounded', () => {
    const { throttle, time } = build();
    for (let i = 0; i < MAX_TRACKED_USERS + 5; i++)
      throttle.reserve(`u${i}`, QUESTIONS_PER_WINDOW)();
    expect(throttle.trackedUsers).toBe(MAX_TRACKED_USERS);
    time.at += QUESTION_WINDOW_MS;
    throttle.reserve('fresh', QUESTIONS_PER_WINDOW)();
    expect(throttle.trackedUsers).toBe(1);
  });

  it('drops the oldest person when full of live windows, so a new one still gets in', () => {
    const { throttle } = build();
    for (let i = 0; i < MAX_TRACKED_USERS; i++)
      throttle.reserve(`u${i}`, QUESTIONS_PER_WINDOW)();
    throttle.reserve('newcomer', QUESTIONS_PER_WINDOW)();
    expect(throttle.trackedUsers).toBe(MAX_TRACKED_USERS);
    // u0 was dropped, so it starts afresh instead of being counted.
    for (let i = 0; i < QUESTIONS_PER_WINDOW; i++)
      throttle.reserve('u0', QUESTIONS_PER_WINDOW)();
  });
});

{
  class FakeClock extends Clock {
    at = 5_000_000;
    override now(): number {
      return this.at;
    }
  }

  describe('Assistant: throttle', () => {
    it('lets one question run at a time and a number per window, and frees both', () => {
      const clock = new FakeClock();
      const throttle = new AssistantThrottle(clock);
      const free = throttle.reserve('u1', 2);
      expect(() => throttle.reserve('u1', 2)).toThrow(/still being answered/);
      free();
      free();
      throttle.reserve('u1', 2)();
      try {
        throttle.reserve('u1', 2);
        throw new Error('should have been refused');
      } catch (error) {
        expect(error).toBeInstanceOf(TooManyQuestionsException);
        expect((error as TooManyQuestionsException).message).toContain(
          'You have asked 2 questions in the last 10 minutes. Try again in 10 minutes.',
        );
        expect((error as TooManyQuestionsException).retryAfterSeconds).toBe(
          600,
        );
      }
      clock.at += QUESTION_WINDOW_MS - 30_000;
      try {
        throttle.reserve('u1', 2);
      } catch (error) {
        expect((error as TooManyQuestionsException).message).toContain(
          '1 minute.',
        );
      }
      clock.at += 31_000;
      throttle.reserve('u1', 2)();
      expect(throttle.trackedUsers).toBe(1);
    });

    it('keeps its memory bounded', () => {
      const clock = new FakeClock();
      const throttle = new AssistantThrottle(clock);
      for (let i = 0; i < MAX_TRACKED_USERS + 10; i += 1) {
        throttle.reserve(`u${i}`, 5)();
      }
      expect(throttle.trackedUsers).toBe(MAX_TRACKED_USERS);
      clock.at += QUESTION_WINDOW_MS + 1;
      throttle.reserve('late', 5)();
      expect(throttle.trackedUsers).toBe(1);
    });
  });
}
