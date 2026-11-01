/**
 * Opt-in (T-799): `E2E_NOW=2026-12-01T00:05:00+05:30 pnpm --filter @fa/api test:e2e` runs the suite with
 * the clock starting at that moment and then running at normal speed, so the date-dependent rules (a
 * month boundary, a Monday, India's midnight against UTC's) can be exercised on any day. Only `new Date()`
 * and `Date.now()` move, in each spec file's own process (the API runs inside it); the machine clock is
 * not touched. The database's own `now()` is real, so a spec must not compare it with this clock.
 * Unset, the suite is unchanged. (Vitest's fake timers tick in 20 ms steps, which would give rows
 * written a few milliseconds apart the same `createdAt`.)
 */
const start = process.env.E2E_NOW;
if (start) {
  if (Number.isNaN(Date.parse(start))) {
    throw new Error(`E2E_NOW is not a date: ${start}`);
  }
  const RealDate = Date;
  const offset = RealDate.parse(start) - RealDate.now();
  class OffsetDate extends RealDate {
    constructor(...args: [] | [number | string | Date] | number[]) {
      if (args.length === 0) super(RealDate.now() + offset);
      else super(...(args as [number]));
    }
    static now() {
      return RealDate.now() + offset;
    }
  }
  globalThis.Date = OffsetDate as DateConstructor;
}
