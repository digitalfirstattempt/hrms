import { recruiterRows } from '../common/vendor-scope-spec.js';
import {
  POSITION_OUTCOMES,
  POST_INTERVIEW_STATUSES,
  STAGES,
  type PositionOutcome,
  type PostInterviewStatus,
  type Stage,
} from '@fa/shared';
import { submissionScope } from '../common/data-scope.js';
import { LIVE_SUBMISSION } from '../common/live-submission.js';
import type { Prisma } from '../generated/prisma/client.js';
import {
  emptyPositionCounts,
  positionCountsByRequirement,
  positionOutcome,
  positionOutcomeWhere,
  positionScope,
  type StageGroup,
} from './position-counts.js';

const g = (
  requirementId: string,
  stage: Stage,
  n: number,
  postInterviewStatus: PostInterviewStatus | null = null,
): StageGroup => ({
  requirementId,
  stage,
  postInterviewStatus,
  _count: { _all: n },
});

const OPEN_STAGES = STAGES.filter(
  (s) => !['SELECTED', 'DROPPED', 'JOINED'].includes(s),
);
const NEUTRAL_STATUSES = POST_INTERVIEW_STATUSES.filter(
  (s) => s !== 'SELECTED' && s !== 'REJECTED',
);

const ALL_OUTCOMES: (PostInterviewStatus | null)[] = [
  ...POST_INTERVIEW_STATUSES,
  null,
];

describe('positionOutcome (T-2482, D-22482)', () => {
  it.each(ALL_OUTCOMES)(
    'stage Joined is joined whatever the outcome (%s)',
    (status) => {
      expect(positionOutcome('JOINED', status)).toBe('joined');
    },
  );

  it.each(ALL_OUTCOMES)(
    'stage Dropped is rejected whatever the outcome (%s)',
    (status) => {
      expect(positionOutcome('DROPPED', status)).toBe('rejected');
    },
  );

  it.each(ALL_OUTCOMES)(
    'stage Selected is selected whatever the outcome (%s)',
    (status) => {
      expect(positionOutcome('SELECTED', status)).toBe('selected');
    },
  );

  it.each(OPEN_STAGES)(
    'an open stage %s with outcome Rejected is rejected',
    (stage) => {
      expect(positionOutcome(stage, 'REJECTED')).toBe('rejected');
    },
  );

  it.each(OPEN_STAGES)(
    'an open stage %s with outcome Selected is selected',
    (stage) => {
      expect(positionOutcome(stage, 'SELECTED')).toBe('selected');
    },
  );

  it.each(
    OPEN_STAGES.flatMap((st) => NEUTRAL_STATUSES.map((s) => [st, s] as const)),
  )('an open stage %s with outcome %s is no bucket', (stage, status) => {
    expect(positionOutcome(stage, status)).toBeNull();
  });

  it.each(OPEN_STAGES)(
    'an open stage %s with no outcome is no bucket',
    (stage) => {
      expect(positionOutcome(stage, null)).toBeNull();
    },
  );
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

  it.each(OPEN_STAGES)('a submission at %s is aligned only', (stage) => {
    expect(
      positionCountsByRequirement(['a'], [g('a', stage, 1)]).get('a'),
    ).toEqual({ aligned: 1, selected: 0, rejected: 0, joined: 0 });
  });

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

  it('counts the post-interview outcome once per submission (T-2482)', () => {
    const out = positionCountsByRequirement(
      ['a'],
      [
        g('a', 'INTERVIEW_COMPLETED', 2, 'REJECTED'),
        g('a', 'INTERVIEW_SCHEDULED', 1, 'SELECTED'),
        g('a', 'SELECTED', 1, 'SELECTED'),
        g('a', 'JOINED', 1, 'SELECTED'),
        g('a', 'DROPPED', 1, 'SELECTED'),
        g('a', 'DROPPED', 1, 'REJECTED'),
        g('a', 'SCREENING', 5, 'HR_SELECT'),
      ],
    );
    expect(out.get('a')).toEqual({
      aligned: 12,
      selected: 2,
      rejected: 4,
      joined: 1,
    });
  });

  it('the outcome buckets never add up to more than aligned', () => {
    const groups = STAGES.flatMap((stage) =>
      [...POST_INTERVIEW_STATUSES, null].map((s) => g('a', stage, 1, s)),
    );
    const c = positionCountsByRequirement(['a'], groups).get('a');
    expect(c).toBeDefined();
    if (!c) return;
    expect(c.aligned).toBe(groups.length);
    expect(c.selected + c.rejected + c.joined).toBeLessThanOrEqual(c.aligned);
  });

  it('emptyPositionCounts returns a fresh object each time', () => {
    const one = emptyPositionCounts();
    one.aligned = 5;
    expect(emptyPositionCounts().aligned).toBe(0);
  });
});

type Row = { stage: Stage; postInterviewStatus: PostInterviewStatus | null };

/**
 * A tiny reading of the `where` shapes `positionOutcomeWhere` builds (`AND`, `OR`, an equal value and `notIn`), so the
 * parity table checks the filter Postgres runs against the rule the counts use. Any other key fails the spec.
 */
function matches(where: Prisma.SubmissionWhereInput, row: Row): boolean {
  return Object.entries(where).every(([key, value]) => {
    if (key === 'AND')
      return (value as Prisma.SubmissionWhereInput[]).every((w) =>
        matches(w, row),
      );
    if (key === 'OR')
      return (value as Prisma.SubmissionWhereInput[]).some((w) =>
        matches(w, row),
      );
    if (key !== 'stage' && key !== 'postInterviewStatus')
      throw new Error(`unexpected key ${key}`);
    const actual = row[key];
    if (typeof value === 'string') return actual === value;
    const { notIn, ...rest } = value as { notIn?: string[] };
    if (Object.keys(rest).length > 0 || !notIn)
      throw new Error(`unexpected filter on ${key}`);
    return actual !== null && !notIn.includes(actual);
  });
}

const ROWS: Row[] = STAGES.flatMap((stage) =>
  ALL_OUTCOMES.map((postInterviewStatus) => ({ stage, postInterviewStatus })),
);

describe('positionOutcomeWhere (T-2493, D-22493)', () => {
  it('aligned adds no filter', () => {
    expect(positionOutcomeWhere('aligned')).toEqual({});
  });

  it('joined is stage Joined', () => {
    expect(positionOutcomeWhere('joined')).toEqual({ stage: 'JOINED' });
  });

  it('rejected is stage Dropped, or a Rejected outcome at an undecided stage', () => {
    expect(positionOutcomeWhere('rejected')).toEqual({
      OR: [
        { stage: 'DROPPED' },
        {
          AND: [
            { stage: { notIn: ['JOINED', 'DROPPED', 'SELECTED'] } },
            { postInterviewStatus: 'REJECTED' },
          ],
        },
      ],
    });
  });

  it('selected is stage Selected, or a Selected outcome at an undecided stage', () => {
    expect(positionOutcomeWhere('selected')).toEqual({
      OR: [
        { stage: 'SELECTED' },
        {
          AND: [
            { stage: { notIn: ['JOINED', 'DROPPED', 'SELECTED'] } },
            { postInterviewStatus: 'SELECTED' },
          ],
        },
      ],
    });
  });

  it.each<PositionOutcome>([...POSITION_OUTCOMES])(
    '%s picks exactly the rows the counts put in it, over every stage and outcome',
    (outcome) => {
      const where = positionOutcomeWhere(outcome);
      for (const row of ROWS) {
        const counted =
          outcome === 'aligned' ||
          positionOutcome(row.stage, row.postInterviewStatus) === outcome;
        expect({ row, picked: matches(where, row) }).toEqual({
          row,
          picked: counted,
        });
      }
    },
  );

  it('the filtered totals equal the folded counts for one mixed requirement', () => {
    const groups = ROWS.map((r, i) =>
      g('a', r.stage, (i % 3) + 1, r.postInterviewStatus),
    );
    const counts = positionCountsByRequirement(['a'], groups).get('a');
    for (const outcome of POSITION_OUTCOMES) {
      const where = positionOutcomeWhere(outcome);
      const total = groups
        .filter((gr) => matches(where, gr))
        .reduce((n, gr) => n + gr._count._all, 0);
      expect({ outcome, total }).toEqual({ outcome, total: counts?.[outcome] });
    }
  });

  it('an empty bucket picks nothing: no joined row at an open stage', () => {
    const where = positionOutcomeWhere('joined');
    expect(
      ROWS.filter((r) => r.stage !== 'JOINED').some((r) => matches(where, r)),
    ).toBe(false);
  });

  it('a null post-interview outcome at an open stage is only aligned', () => {
    const row: Row = { stage: 'SCREENING', postInterviewStatus: null };
    expect(
      POSITION_OUTCOMES.filter((o) => matches(positionOutcomeWhere(o), row)),
    ).toEqual(['aligned']);
  });
});

describe('positionScope (T-2493)', () => {
  const agencyId = '0b1c2d3e-4f5a-4b6c-8d7e-9f0a1b2c3d4e';
  const me = '1a2b3c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d';

  it.each(['BOSS', 'MANAGER', 'TL', 'RECRUITER', 'ACCOUNTS'] as const)(
    'is the live rule plus the %s submission scope',
    (role) => {
      const caller = { id: me, role, agencyId };
      expect(positionScope(caller)).toEqual([
        LIVE_SUBMISSION,
        submissionScope(caller),
      ]);
    },
  );

  it('a Recruiter reaches their own and the vendor rows of their jobs, a Manager their clients', () => {
    expect(positionScope({ id: me, role: 'RECRUITER', agencyId })[1]).toEqual(
      recruiterRows(me, agencyId),
    );
    expect(positionScope({ id: me, role: 'MANAGER', agencyId })[1]).toEqual({
      requirement: { client: { managerId: me } },
    });
  });
});
