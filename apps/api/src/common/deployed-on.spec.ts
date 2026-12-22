import { deployedOn, isDeployedOn } from './deployed-on.js';

const on = (day: string) => new Date(`${day}T00:00:00.000Z`);

describe('deployedOn (T-2508, D-22508b)', () => {
  it('is active, started and not past its end date', () => {
    expect(deployedOn('2026-12-06')).toEqual({
      status: 'ACTIVE',
      startsOn: { lte: on('2026-12-06') },
      OR: [{ endsOn: null }, { endsOn: { gte: on('2026-12-06') } }],
    });
  });

  it.each([
    ['open ended', 'ACTIVE', '2026-01-01', null, true],
    ['on the first day', 'ACTIVE', '2026-12-06', null, true],
    ['on the last day', 'ACTIVE', '2026-01-01', '2026-12-06', true],
    ['the day after the end', 'ACTIVE', '2026-01-01', '2026-12-05', false],
    ['before the start', 'ACTIVE', '2026-12-07', null, false],
    ['on hold', 'ON_HOLD', '2026-01-01', null, false],
    ['ended', 'ENDED', '2026-01-01', '2026-12-31', false],
  ])(
    'reads a row the same way: %s',
    (_, status, startsOn, endsOn, expected) => {
      expect(
        isDeployedOn(
          {
            status,
            startsOn: on(startsOn),
            endsOn: endsOn ? on(endsOn) : null,
          },
          '2026-12-06',
        ),
      ).toBe(expected);
    },
  );
});
