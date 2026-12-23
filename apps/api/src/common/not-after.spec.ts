import { validateSync } from 'class-validator';
import { NotAfter } from './not-after.js';

class Range {
  @NotAfter('to', 'Wrong order.')
  from?: unknown;
  to?: unknown;
}

const errors = (from: unknown, to: unknown) =>
  validateSync(Object.assign(new Range(), { from, to })).map((e) => [
    e.property,
    Object.values(e.constraints ?? {}),
  ]);

describe('NotAfter (T-2512)', () => {
  it('refuses a first day after the last one', () => {
    expect(errors('2026-12-02', '2026-12-01')).toEqual([
      ['from', ['Wrong order.']],
    ]);
  });

  it.each([
    ['2026-12-01', '2026-12-01'],
    ['2026-11-30', '2026-12-01'],
    ['2026-12-01', undefined],
    [undefined, '2026-12-01'],
    [5, '2026-12-01'],
    // Not real days: their own rules say so.
    ['2026-02-31', '2026-01-01'],
    ['2026-12-01', 'x'],
  ])('lets %j to %j pass', (from, to) => {
    expect(errors(from, to)).toEqual([]);
  });
});
