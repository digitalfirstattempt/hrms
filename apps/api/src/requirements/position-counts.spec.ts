import { STAGES, type Stage } from '@fa/shared';
import {
  emptyPositionCounts,
  positionCountsByRequirement,
  type StageGroup,
} from './position-counts.js';

const g = (requirementId: string, stage: Stage, n: number): StageGroup => ({
  requirementId,
  stage,
  _count: { _all: n },
});

describe('positionCountsByRequirement (T-2466, D-22466)', () => {
  it('gives every asked id all zeros when there are no groups', () => {
    const out = positionCountsByRequirement(['a', 'b'], []);
    expect([...out.entries()]).toEqual([
      ['a', emptyPositionCounts()],
      ['b', emptyPositionCounts()],
    ]);
  });

  it('returns an empty map for no ids, ignoring stray groups', () => {
    expect(positionCountsByRequirement([], [g('a', 'JOINED', 3)]).size).toBe(0);
  });

  it('maps Selected, Dropped and Joined and counts every stage as aligned', () => {
    const out = positionCountsByRequirement(
      ['a'],
      [
        g('a', 'INTERESTED', 4),
        g('a', 'SELECTED', 2),
        g('a', 'DROPPED', 1),
        g('a', 'JOINED', 3),
      ],
    );
    expect(out.get('a')).toEqual({
      aligned: 10,
      selected: 2,
      rejected: 1,
      joined: 3,
    });
  });

  it.each(STAGES.filter((s) => !['SELECTED', 'DROPPED', 'JOINED'].includes(s)))(
    'a submission at %s is aligned only',
    (stage) => {
      expect(
        positionCountsByRequirement(['a'], [g('a', stage, 1)]).get('a'),
      ).toEqual({ aligned: 1, selected: 0, rejected: 0, joined: 0 });
    },
  );

  it('keeps each requirement apart and ignores ids not asked for', () => {
    const out = positionCountsByRequirement(
      ['a', 'b'],
      [g('a', 'JOINED', 1), g('b', 'SELECTED', 2), g('zzz', 'JOINED', 9)],
    );
    expect(out.get('a')).toEqual({
      aligned: 1,
      selected: 0,
      rejected: 0,
      joined: 1,
    });
    expect(out.get('b')).toEqual({
      aligned: 2,
      selected: 2,
      rejected: 0,
      joined: 0,
    });
    expect(out.has('zzz')).toBe(false);
  });

  it('a group with a zero count adds nothing', () => {
    expect(
      positionCountsByRequirement(['a'], [g('a', 'JOINED', 0)]).get('a'),
    ).toEqual(emptyPositionCounts());
  });

  it('emptyPositionCounts returns a fresh object each time', () => {
    const one = emptyPositionCounts();
    one.aligned = 5;
    expect(emptyPositionCounts().aligned).toBe(0);
  });
});
