import {
  ALERTS,
  APP_SETTINGS,
  STAGES,
  todaysInterviewsHref,
  type AppSettingKey,
  type Role,
} from '@fa/shared';
import { CandidatesService } from '../candidates/candidates.service.js';
import { ExpensesService } from '../expenses/expenses.service.js';
import { InterviewsService } from '../interviews/interviews.service.js';
import { JoiningsService } from '../joinings/joinings.service.js';
import { PaymentsService } from '../payments/payments.service.js';
import { RequirementsService } from '../requirements/requirements.service.js';
import { SubmissionsService } from '../submissions/submissions.service.js';
import { TasksService } from '../tasks/tasks.service.js';
import { PermissionsService } from '../permissions/permissions.service.js';
import {
  candidateScope,
  candidateTotalsScope,
  submissionScope,
  submissionTotalsScope,
} from '../common/data-scope.js';
import { DashboardService } from './dashboard.service.js';

/** The settings service of the lists; only `invoices.defaultDueDays` is read. */
const dueDays = { get: () => Promise.resolve(30) } as never;

/**
 * A dashboard number equals the total of the list its link opens (D-22395, T-2507). Each case runs the real list
 * service with the query of the linked page and compares its `where` with the dashboard's, so the two cannot drift.
 * One difference is meant (T-2486a, D-22486a): a TL or Recruiter tile counts through the totals scope, the list hides
 * vendor rows, so each side's scope term is read as the totals one (`asTotals`) and only the filters are compared.
 */
const ME = '6f1c2a4e-0b7d-4c1e-9a55-2d3f4b5c6d7e';
const NOW = new Date('2026-10-14T10:00:00Z');
const PAGED = { page: 1, pageSize: 20 };

const caller = (role: Role) => ({
  agencyId: '00000000-0000-4000-8000-000000000001',
  id: ME,
  name: 'Deepa',
  reportsToId: null,
  role,
});

const SCOPES = (['TL', 'RECRUITER'] as const).flatMap((role) => {
  const user = caller(role);
  return [
    [submissionScope(user), submissionTotalsScope(user)],
    [candidateScope(user), candidateTotalsScope(user)],
  ].map(([list, totals]) => ({ list: JSON.stringify(list), totals }));
});

/** The `where` with a list scope swapped for the totals scope the tiles use; every other term stays. */
function asTotals(where: unknown): unknown {
  if (where === null || typeof where !== 'object' || where instanceof Date) {
    return where;
  }
  const text = JSON.stringify(where);
  const scope = SCOPES.find((s) => s.list === text);
  if (scope) return scope.totals;
  if (Array.isArray(where)) return where.map(asTotals);
  return Object.fromEntries(
    Object.entries(where).map(([key, value]) => [key, asTotals(value)]),
  );
}

const settings = {
  get: (key: AppSettingKey) => Promise.resolve(APP_SETTINGS[key].default),
};

/** Every model answers empty and keeps the `where` of its counts and sums. */
function recorder() {
  const seen: Record<string, string[]> = {};
  const model = (name: string) => {
    seen[name] = [];
    const keep = (args?: { where?: unknown }) =>
      seen[name].push(normal(asTotals(args?.where)));
    return {
      fields: { totalPaise: 'totalPaise', settledPaise: 'settledPaise' },
      count: vi.fn((args?: { where?: unknown }) => {
        keep(args);
        return Promise.resolve(0);
      }),
      aggregate: vi.fn((args?: { where?: unknown }) => {
        keep(args);
        return Promise.resolve({ _count: { _all: 0 }, _sum: {} });
      }),
      findMany: vi.fn().mockResolvedValue([]),
      groupBy: vi.fn().mockResolvedValue([]),
    };
  };
  const models = new Map<string, unknown>();
  const db: Record<string, unknown> = new Proxy(
    {},
    {
      get(_target, key) {
        if (typeof key !== 'string' || key === 'then') return undefined;
        if (key === '$queryRaw') {
          return () => Promise.resolve([{ total: 0 }]);
        }
        if (key === '$transaction') {
          return (work: unknown) =>
            typeof work === 'function'
              ? (work as (tx: unknown) => unknown)(db)
              : Promise.all(work as Promise<unknown>[]);
        }
        if (!models.has(key)) models.set(key, model(key));
        return models.get(key);
      },
    },
  );
  return { db: db as never, seen };
}

/** A `where` as its sorted `AND` terms: nesting, order, empty terms and repeats say nothing about the rows. */
function terms(where: unknown): string[] {
  if (where === null || typeof where !== 'object') return [];
  return Object.entries(where).flatMap(([key, value]) => {
    if (value === undefined) return [];
    if (key === 'AND') return [value].flat().flatMap(terms);
    if (key === 'submission' || key === 'submissions') {
      const inner =
        key === 'submissions' ? (value as { some: unknown }).some : value;
      const parts = terms(inner);
      // `submissions.some` is one row matching all, so its terms stay together; `submission` is one row anyway.
      return key === 'submissions'
        ? [`submissions.some(${[...new Set(parts)].sort().join('&')})`]
        : parts.map((part) => `submission.${part}`);
    }
    // Range bounds: two terms `gte` and `lt` of one field are the same as one term with both.
    if (
      ['receivedOn', 'joiningDate', 'scheduledAt', 'dueDate'].includes(key) &&
      value !== null &&
      typeof value === 'object' &&
      !(value instanceof Date)
    ) {
      return Object.entries(value).map(
        ([op, bound]) => `${key}.${op}=${JSON.stringify(bound)}`,
      );
    }
    return [`${key}=${JSON.stringify(value)}`];
  });
}
const normal = (where: unknown) => [...new Set(terms(where))].sort().join('\n');

async function dashboard(role: Role) {
  const { db, seen } = recorder();
  const body = await new DashboardService(
    db,
    settings as never,
    new PermissionsService(db),
  ).get(caller(role), NOW);
  return { body, seen };
}

/** The `where` the list counts its total with. */
async function listWhere(model: string, run: (db: never) => Promise<unknown>) {
  const { db, seen } = recorder();
  await run(db);
  expect(seen[model]?.length).toBeGreaterThan(0);
  return seen[model][0];
}

const interviews = (role: Role, query: object) =>
  listWhere('interview', (db) =>
    new InterviewsService(db, settings as never, {} as never).list(
      caller(role),
      { ...PAGED, ...query },
    ),
  );
const joinings = (role: Role, query: object) =>
  listWhere('joining', (db) =>
    new JoiningsService(db, {} as never, dueDays).list(caller(role), {
      ...PAGED,
      ...query,
    }),
  );
const tasks = (role: Role, query: object) =>
  listWhere('task', (db) =>
    new TasksService(db).list(caller(role), {
      ...PAGED,
      view: 'MINE',
      ...query,
    }),
  );
const expenses = (role: Role, query: object) =>
  listWhere('expense', (db) =>
    new ExpensesService(db).list(caller(role), { ...PAGED, ...query }),
  );

const hrefOf = (
  body: Awaited<ReturnType<typeof dashboard>>['body'],
  key: string,
) => body.tiles.find((t) => t.key === key)?.href;

const RECRUITING = ['BOSS', 'MANAGER', 'TL', 'RECRUITER'] as const;

describe('a dashboard number and the list it opens', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(NOW);
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it.each(RECRUITING)('Interviews today, %s', async (role) => {
    const { body, seen } = await dashboard(role);
    expect(hrefOf(body, 'interviewsToday')).toBe(todaysInterviewsHref());
    expect(todaysInterviewsHref()).toBe('/interviews?when=TODAY&outcome=ALL');
    expect(seen.interview).toContain(
      await interviews(role, { when: 'TODAY', outcome: 'ALL' }),
    );
  });

  it.each(['BOSS', 'MANAGER'] as const)(
    'every donut segment, %s',
    async (role) => {
      const { body, seen } = await dashboard(role);
      for (const { outcome } of body.interviewOutcomes ?? []) {
        expect(seen.interview).toContain(
          await interviews(role, { when: 'TODAY', outcome }),
        );
      }
      expect(body.interviewOutcomes).toHaveLength(4);
    },
  );

  it.each(['BOSS', 'MANAGER', 'TL'] as const)(
    'Joinings this month, %s',
    async (role) => {
      const { body, seen } = await dashboard(role);
      expect(hrefOf(body, 'joiningsThisMonth')).toBe(
        '/joinings?view=joined&month=2026-10',
      );
      expect(seen.joining).toContain(
        await joinings(role, { joined: true, month: '2026-10' }),
      );
    },
  );

  it.each(['BOSS', 'MANAGER'] as const)(
    'the joinings and interviews alerts, %s',
    async (role) => {
      const { seen } = await dashboard(role);
      expect(ALERTS.JOININGS_TOMORROW.href).toBe('/joinings?view=tomorrow');
      expect(seen.joining).toContain(
        await joinings(role, { from: '2026-10-15', to: '2026-10-15' }),
      );
      expect(ALERTS.INTERVIEWS_TO_UPDATE.href).toBe(
        '/interviews?when=PAST&status=PENDING',
      );
      // The Pending tab also sends `when=PAST` and the pre-attendance phase; a pending round is always both.
      expect(seen.interview).toContain(
        await interviews(role, { result: 'PENDING' }),
      );
    },
  );

  it('the Recruiter tasks and follow-ups due', async () => {
    const { body, seen } = await dashboard('RECRUITER');
    expect(hrefOf(body, 'tasksDue')).toBe('/tasks?due=DUE');
    expect(seen.task).toContain(
      await tasks('RECRUITER', { kind: 'TASK', due: 'DUE' }),
    );
    expect(hrefOf(body, 'followUpsDue')).toBe('/follow-ups?due=DUE');
    expect(seen.task).toContain(
      await tasks('RECRUITER', { kind: 'FOLLOW_UP', due: 'DUE' }),
    );
  });

  it('the Accounts expenses tiles, by approval month and not by the day spent', async () => {
    const { body, seen } = await dashboard('ACCOUNTS');
    for (const key of [
      'approvedExpensesThisMonth',
      'approvedExpensesAmountThisMonth',
    ]) {
      expect(hrefOf(body, key)).toBe('/expenses?approved=2026-10');
    }
    expect(seen.expense).toContain(
      await expenses('ACCOUNTS', { approvedMonth: '2026-10' }),
    );
    expect(hrefOf(body, 'pendingExpenses')).toBe('/expenses?status=PENDING');
    expect(seen.expense).toContain(
      await expenses('ACCOUNTS', { status: 'PENDING' }),
    );
  });

  it.each(['BOSS', 'MANAGER', 'ACCOUNTS'] as const)(
    'Collected this month, %s',
    async (role) => {
      const { body, seen } = await dashboard(role);
      expect(hrefOf(body, 'revenueCollectedThisMonth')).toBe(
        '/payments?month=2026-10',
      );
      expect(seen.payment).toContain(
        await listWhere('payment', (db) =>
          new PaymentsService(db, {} as never).list(caller(role), {
            ...PAGED,
            from: '2026-10-01',
            to: '2026-10-31',
          }),
        ),
      );
    },
  );

  it.each(RECRUITING)('Open requirements, %s', async (role) => {
    const { body, seen } = await dashboard(role);
    expect(hrefOf(body, 'openRequirements')).toBe('/requirements?status=OPEN');
    expect(seen.requirement).toContain(
      await listWhere('requirement', (db) =>
        new RequirementsService(db, dueDays).list(caller(role), {
          ...PAGED,
          status: 'OPEN',
        }),
      ),
    );
  });

  it.each(RECRUITING)('every pipeline step, %s', async (role) => {
    const { body, seen } = await dashboard(role);
    expect(body.pipeline?.map((p) => p.stage)).toEqual([...STAGES]);
    for (const stage of STAGES) {
      if (stage === 'SELECTED') {
        // The Selected page lists submissions (`GET /submissions?stage=SELECTED`).
        expect(seen.submission).toContain(
          await listWhere('submission', (db) =>
            new SubmissionsService(db, {} as never, {} as never, dueDays).list(
              caller(role),
              { ...PAGED, stage },
            ),
          ),
        );
      } else {
        expect(seen.candidate).toContain(
          await listWhere('candidate', (db) =>
            new CandidatesService(db, {} as never, {} as never).list(
              caller(role),
              { ...PAGED, stage },
            ),
          ),
        );
      }
    }
  });
});
