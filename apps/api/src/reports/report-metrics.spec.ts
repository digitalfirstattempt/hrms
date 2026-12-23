import { ROLES, type Role } from '@fa/shared';
import { joiningScope, submissionTotalsScope } from '../common/data-scope.js';
import { toDbDate } from '../common/date-only.js';
import { JOINED_JOINING } from '../common/joined-joining.js';
import { LIVE_SUBMISSION } from '../common/live-submission.js';
import {
  instants,
  metricCells,
  metricsLess,
  percentOf,
  pipelineMetrics,
  reportWindow,
  successPercent,
  type Db,
} from './report-metrics.js';

const caller = (role: Role) => ({
  id: `${role}-1`,
  role,
  reportsToId: null,
  agencyId: '00000000-0000-4000-8000-000000000001',
});
const RANGE = { from: '2026-10-01', to: '2026-10-28' };

/** A database whose counts are the numbers given, and that remembers what it was asked. */
function setup(
  counts: Partial<
    Record<'submission' | 'interview' | 'joining', number[]>
  > = {},
) {
  const make = (rows: number[] = [0]) => {
    const queue = [...rows];
    return {
      count: vi.fn((_args?: unknown) =>
        Promise.resolve(
          queue.length > 1 ? (queue.shift() as number) : (queue[0] as number),
        ),
      ),
    };
  };
  const db = {
    submission: make(counts.submission),
    interview: make(counts.interview),
    joining: make(counts.joining),
  };
  return db;
}

/** The `AND` list of the `n`th count of a model. */
const andOf = (model: { count: ReturnType<typeof vi.fn> }, n = 0) => {
  const [args] = model.count.mock.calls[n] as [{ where: { AND: unknown[] } }];
  return args.where.AND;
};

describe('instants', () => {
  it('runs from 00:00 India time on the first day to 00:00 on the day after the last', () => {
    expect(instants(RANGE)).toEqual({
      gte: new Date('2026-09-30T18:30:00.000Z'),
      lt: new Date('2026-10-28T18:30:00.000Z'),
    });
  });
});

describe('reportWindow (T-2508)', () => {
  const now = new Date('2026-10-14T19:00:00Z');
  it('is the whole India month by default, so rounds still to come are counted', () => {
    expect(reportWindow({}, now)).toEqual({
      from: '2026-10-01',
      to: '2026-10-31',
    });
    // 01:30 on 1 March in India, in a leap year's next month.
    expect(reportWindow({}, new Date('2028-02-29T20:00:00Z'))).toEqual({
      from: '2028-03-01',
      to: '2028-03-31',
    });
  });

  it('keeps the dates asked for and refuses a window that ends before it starts', () => {
    expect(reportWindow({ from: '2026-09-02', to: '2026-09-02' }, now)).toEqual(
      { from: '2026-09-02', to: '2026-09-02' },
    );
    expect(() => reportWindow({ from: '2026-11-01' }, now)).toThrow(
      'The from date must be on or before the to date.',
    );
  });
});

describe('metricsLess', () => {
  it('takes each count of the part from the whole', () => {
    expect(
      metricsLess(
        { submissions: 86, interviews: 17, selections: 9, joinings: 31 },
        { submissions: 38, interviews: 17, selections: 4, joinings: 13 },
      ),
    ).toEqual({ submissions: 48, interviews: 0, selections: 5, joinings: 18 });
  });
});

describe('pipelineMetrics', () => {
  it('counts joinings by joining date in the window, inclusive at both ends, for submissions live and at Joined now (T-432, D-095)', async () => {
    const db = setup({ joining: [2] });
    const metrics = await pipelineMetrics(
      db as unknown as Db,
      caller('MANAGER'),
      RANGE,
      {},
    );
    expect(metrics.joinings).toBe(2);
    expect(db.joining.count).toHaveBeenCalledTimes(1);
    expect(db.joining.count).toHaveBeenCalledWith({
      where: {
        AND: [
          joiningScope(caller('MANAGER')),
          JOINED_JOINING,
          { submission: { AND: [LIVE_SUBMISSION, {}] } },
          {
            joiningDate: {
              gte: toDbDate('2026-10-01'),
              lte: toDbDate('2026-10-28'),
            },
          },
        ],
      },
    });
  });

  it('never reads the stage log for joinings', async () => {
    const db = setup();
    await pipelineMetrics(db as unknown as Db, caller('BOSS'), RANGE, {});
    const joining = JSON.stringify(db.joining.count.mock.calls[0]?.[0]);
    expect(joining).toContain('"stage":"JOINED"');
    expect(joining).not.toContain('stageChanges');
  });

  const ME = 'person-1';

  it.each(ROLES)(
    'applies the data scope of %s to the joinings, submissions and interviews',
    async (role) => {
      const db = setup();
      await pipelineMetrics(db as unknown as Db, caller(role), RANGE, {});
      const and = (model: { count: ReturnType<typeof vi.fn> }) => andOf(model);
      const scope = submissionTotalsScope(caller(role));
      expect(and(db.joining)[0]).toEqual({ submission: scope });
      expect(and(db.submission)[0]).toEqual(scope);
      expect(and(db.interview)[0]).toEqual({ submission: scope });
    },
  );

  it.each([
    ['TL', { owner: { OR: [{ id: ME }, { reportsToId: ME }] } }],
    ['RECRUITER', { ownerId: ME }],
  ] as const)(
    'counts every row of a %s, a vendor’s included, as before they were hidden from lists (T-2486a)',
    async (role, scope) => {
      const db = setup();
      await pipelineMetrics(
        db as unknown as Db,
        { ...caller(role), id: ME },
        RANGE,
        {},
      );
      expect(andOf(db.submission)[0]).toEqual(scope);
      expect(andOf(db.joining)[0]).toEqual({ submission: scope });
      expect(andOf(db.interview)[0]).toEqual({ submission: scope });
    },
  );

  it("narrows every count to the row's own slice, on top of the live rule", async () => {
    const db = setup();
    const slice = { ownerId: 'recruiter-9' };
    await pipelineMetrics(db as unknown as Db, caller('BOSS'), RANGE, slice);
    const expected = { AND: [LIVE_SUBMISSION, slice] };
    const first = (model: { count: ReturnType<typeof vi.fn> }) =>
      JSON.stringify(model.count.mock.calls[0]?.[0]);
    expect(first(db.submission)).toContain(JSON.stringify(expected));
    expect(first(db.interview)).toContain(JSON.stringify(expected));
    expect(first(db.joining)).toContain(JSON.stringify(expected));
  });

  it('counts submissions by creation time and leaves cancelled interviews out', async () => {
    const db = setup({ submission: [8, 3] });
    await pipelineMetrics(db as unknown as Db, caller('BOSS'), RANGE, {});
    const at = instants(RANGE);
    expect(andOf(db.submission, 0)).toContainEqual({
      createdAt: at,
    });
    expect(andOf(db.interview, 0)).toContainEqual({
      status: { not: 'CANCELLED' },
    });
    expect(andOf(db.interview, 0)).toContainEqual({
      scheduledAt: at,
    });
  });

  it('counts a selection once, by its move to Selected in the window', async () => {
    const db = setup({ submission: [8, 3] });
    const metrics = await pipelineMetrics(
      db as unknown as Db,
      caller('BOSS'),
      RANGE,
      {},
    );
    expect(metrics).toEqual({
      submissions: 8,
      interviews: 0,
      selections: 3,
      joinings: 0,
    });
    expect(andOf(db.submission, 1)).toContainEqual({
      stageChanges: {
        some: { toStage: 'SELECTED', createdAt: instants(RANGE) },
      },
    });
  });
});

describe('percentOf', () => {
  it('is one decimal, can pass 100, and is nothing over a whole of 0', () => {
    expect(percentOf(1, 3)).toBe(33.3);
    expect(percentOf(12, 8)).toBe(150);
    expect(percentOf(0, 5)).toBe(0);
    expect(percentOf(4, 0)).toBeNull();
  });
});

describe('successPercent and metricCells', () => {
  it('is joinings over submissions to one decimal, and nothing over no submissions', () => {
    expect(
      successPercent({
        submissions: 3,
        interviews: 0,
        selections: 0,
        joinings: 1,
      }),
    ).toBe(33.3);
    expect(
      successPercent({
        submissions: 8,
        interviews: 0,
        selections: 0,
        joinings: 2,
      }),
    ).toBe(25);
    expect(
      successPercent({
        submissions: 0,
        interviews: 4,
        selections: 2,
        joinings: 2,
      }),
    ).toBeNull();
  });

  it('lists the cells in column order', () => {
    expect(
      metricCells({
        submissions: 8,
        interviews: 5,
        selections: 3,
        joinings: 2,
      }),
    ).toEqual([8, 5, 3, 2, 25]);
    expect(
      metricCells({
        submissions: 0,
        interviews: 0,
        selections: 0,
        joinings: 0,
      }),
    ).toEqual([0, 0, 0, 0, null]);
  });
});
