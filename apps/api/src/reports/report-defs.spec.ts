import { REPORTS } from './report-defs.js';
import type { ReportFilters } from './report-defs.js';
import type { Caller, Db } from './report-metrics.js';

const owner: Caller = {
  agencyId: '00000000-0000-4000-8000-000000000001',
  id: 'u1',
  role: 'BOSS',
  reportsToId: null,
};
const FILTERS: ReportFilters = { from: '2026-10-01', to: '2026-10-31' };
const PAGE = { skip: 0, take: 20 };
const TODAY = '2026-10-15';

const json = (value: unknown) => JSON.stringify(value);
const whereOf = (call: unknown[]) =>
  json((call[0] as { where: unknown }).where);

/** Every pipeline count answers `n`: submissions, interviews, selections and joinings are all `n`. */
function setup(n = 4) {
  const db = {
    user: {
      findMany: vi.fn().mockResolvedValue([]),
      count: vi.fn().mockResolvedValue(0),
    },
    client: {
      findMany: vi.fn().mockResolvedValue([]),
      count: vi.fn().mockResolvedValue(0),
    },
    requirement: {
      findMany: vi.fn().mockResolvedValue([]),
      count: vi.fn().mockResolvedValue(0),
      aggregate: vi.fn().mockResolvedValue({ _sum: { openings: null } }),
    },
    vendor: {
      findMany: vi.fn().mockResolvedValue([]),
      count: vi.fn().mockResolvedValue(0),
    },
    candidate: { count: vi.fn().mockResolvedValue(0) },
    submission: { count: vi.fn().mockResolvedValue(n) },
    interview: { count: vi.fn().mockResolvedValue(n) },
    joining: { count: vi.fn().mockResolvedValue(n) },
  };
  return { db, run: db as unknown as Db };
}

const PIPELINE = [
  'Submissions',
  'Interviews',
  'Selections',
  'Joinings',
  'Success %',
];

describe('pipeline report columns', () => {
  it('end every report with the five pipeline columns', () => {
    for (const kind of [
      'RECRUITER',
      'TEAM',
      'CLIENT',
      'JOB',
      'VENDOR',
    ] as const) {
      expect(REPORTS[kind].columns.slice(-5).map((c) => c.label)).toEqual(
        PIPELINE,
      );
    }
  });

  it('puts Candidates supplied between the vendor lead and the pipeline numbers only', () => {
    expect(REPORTS.VENDOR.columns.map((c) => c.label)).toEqual([
      'Vendor',
      'Code',
      'Status',
      'Candidates supplied',
      ...PIPELINE,
    ]);
    expect(REPORTS.RECRUITER.columns.some((c) => c.key === 'supplied')).toBe(
      false,
    );
  });
});

describe('RECRUITER report', () => {
  it('lists recruiters with their team lead and the pipeline cells', async () => {
    const { db, run } = setup(4);
    db.user.findMany.mockResolvedValue([
      { id: 'r1', name: 'Deepa', reportsTo: { name: 'Lead Deepa' } },
      { id: 'r2', name: 'Deepa Two', reportsTo: null },
    ]);
    db.user.count.mockResolvedValue(2);
    const body = await REPORTS.RECRUITER.run(run, owner, FILTERS, PAGE, TODAY);
    expect(body.total).toBe(2);
    expect(body.rows).toEqual([
      { id: 'r1', cells: ['Deepa', 'Lead Deepa', 4, 4, 4, 4, 100] },
      { id: 'r2', cells: ['Deepa Two', null, 4, 4, 4, 4, 100] },
    ]);
    expect(body.totals).toEqual(['Total', null, 4, 4, 4, 4, 100]);
  });

  it('shows no success percent when there were no submissions', async () => {
    const { db, run } = setup(0);
    db.user.findMany.mockResolvedValue([
      { id: 'r1', name: 'Deepa', reportsTo: null },
    ]);
    const body = await REPORTS.RECRUITER.run(run, owner, FILTERS, PAGE, TODAY);
    expect(body.rows[0].cells).toEqual(['Deepa', null, 0, 0, 0, 0, null]);
  });

  it('searches names, limits to live recruiters and slices submissions by owner', async () => {
    const { db, run } = setup();
    db.user.findMany.mockResolvedValue([
      { id: 'r1', name: 'Deepa', reportsTo: null },
    ]);
    await REPORTS.RECRUITER.run(
      run,
      owner,
      { ...FILTERS, q: 'dee' },
      PAGE,
      TODAY,
    );
    const where = whereOf(db.user.findMany.mock.calls[0]);
    expect(where).toContain('"role":"RECRUITER"');
    expect(where).toContain('"archivedAt":null');
    expect(where).toContain('"contains":"dee"');
    // The row counts by ownerId, the totals row by the whole matching set of owners.
    const subs = db.submission.count.mock.calls.map((c) => whereOf(c));
    expect(subs.some((s) => s.includes('"ownerId":"r1"'))).toBe(true);
    expect(subs.some((s) => s.includes('"owner":{'))).toBe(true);
  });

  it('count reads the match total without counting any pipeline numbers', async () => {
    const { db, run } = setup();
    db.user.count.mockResolvedValue(13);
    await expect(REPORTS.RECRUITER.count(run, owner, FILTERS)).resolves.toBe(
      13,
    );
    expect(db.submission.count).not.toHaveBeenCalled();
  });
});

describe('TEAM report', () => {
  it('counts the live recruiters under each lead and under every matching lead', async () => {
    const { db, run } = setup(2);
    db.user.findMany.mockResolvedValue([{ id: 'tl1', name: 'Deepa Lead' }]);
    db.user.count.mockImplementation((args: { where: unknown }) => {
      const where = json(args.where);
      if (where.includes('"reportsToId":"tl1"')) return Promise.resolve(3);
      if (where.includes('"reportsTo"')) return Promise.resolve(7);
      return Promise.resolve(1); // the match total
    });
    const body = await REPORTS.TEAM.run(run, owner, FILTERS, PAGE, TODAY);
    expect(body.total).toBe(1);
    expect(body.rows[0]).toEqual({
      id: 'tl1',
      cells: ['Deepa Lead', 3, 2, 2, 2, 2, 100],
    });
    expect(body.totals).toEqual(['Total', 7, 2, 2, 2, 2, 100]);
  });

  it('counts the lead and the people reporting to them as one team', async () => {
    const { db, run } = setup();
    db.user.findMany.mockResolvedValue([{ id: 'tl1', name: 'Deepa Lead' }]);
    await REPORTS.TEAM.run(run, owner, FILTERS, PAGE, TODAY);
    const subs = db.submission.count.mock.calls.map((c) => whereOf(c));
    expect(
      subs.some((s) =>
        s.includes('{"OR":[{"id":"tl1"},{"reportsToId":"tl1"}]}'),
      ),
    ).toBe(true);
  });
});

describe('CLIENT report', () => {
  const client = {
    id: 'c1',
    code: 5,
    name: 'Acme',
    status: 'ACTIVE' as const,
    manager: { name: 'Deepa Manager' },
  };

  it('writes the client lead with padded code, status label, manager and open openings', async () => {
    const { db, run } = setup(1);
    db.client.findMany.mockResolvedValue([client]);
    db.client.count.mockResolvedValue(1);
    // Two open jobs: 5 openings with 2 joined, and 4 openings with 6 joined (over-filled, so none left, never -2).
    const job = (id: string, openings: number, joined: number) => ({
      id,
      clientId: 'c1',
      status: 'OPEN',
      openings,
      _count: { submissions: joined },
    });
    const mine = [job('r1', 5, 2), job('r2', 4, 6)];
    db.requirement.findMany.mockImplementation((args: { where: unknown }) =>
      Promise.resolve(
        json(args.where).includes('"clientId":"c1"')
          ? mine
          : [...mine, job('r3', 8, 0)],
      ),
    );
    const body = await REPORTS.CLIENT.run(run, owner, FILTERS, PAGE, TODAY);
    expect(body.rows[0].cells).toEqual([
      'Acme',
      'CLI-0005',
      'Active',
      'Deepa Manager',
      3,
      1,
      1,
      1,
      1,
      100,
    ]);
    expect(body.totals).toEqual([
      'Total',
      null,
      null,
      null,
      11,
      1,
      1,
      1,
      1,
      100,
    ]);
    expect(whereOf(db.requirement.findMany.mock.calls[0])).toContain(
      '"status":"OPEN"',
    );
  });

  it('shows zero openings when no open requirement has any', async () => {
    const { db, run } = setup(0);
    db.client.findMany.mockResolvedValue([client]);
    const body = await REPORTS.CLIENT.run(run, owner, FILTERS, PAGE, TODAY);
    expect(body.rows[0].cells[4]).toBe(0);
  });

  it('applies a valid status filter and ignores an unknown one', async () => {
    const { db, run } = setup();
    await REPORTS.CLIENT.run(
      run,
      owner,
      { ...FILTERS, status: 'ON_HOLD', q: 'ac' },
      PAGE,
      TODAY,
    );
    const where = whereOf(db.client.findMany.mock.calls[0]);
    expect(where).toContain('"status":"ON_HOLD"');
    expect(where).toContain('"contains":"ac"');

    const other = setup();
    await REPORTS.CLIENT.run(
      other.run,
      owner,
      { ...FILTERS, status: 'NOPE' },
      PAGE,
      TODAY,
    );
    expect(whereOf(other.db.client.findMany.mock.calls[0])).not.toContain(
      '"status":"NOPE"',
    );
  });
});

describe('JOB report', () => {
  const base = {
    id: 'j1',
    code: 42,
    title: 'Backend Engineer',
    openings: 3,
    createdAt: new Date('2026-10-01T10:00:00Z'),
    client: { name: 'Acme' },
  };

  it('ages an open requirement in days from the day it was added', async () => {
    const { db, run } = setup(1);
    db.requirement.findMany.mockResolvedValue([{ ...base, status: 'OPEN' }]);
    db.requirement.count.mockResolvedValue(1);
    db.requirement.aggregate.mockResolvedValue({ _sum: { openings: 3 } });
    const body = await REPORTS.JOB.run(run, owner, FILTERS, PAGE, TODAY);
    expect(body.rows[0].cells).toEqual([
      'Backend Engineer',
      'REQ-0042',
      'Acme',
      'Open',
      3,
      14,
      1,
      1,
      1,
      1,
      100,
    ]);
    expect(body.totals.slice(0, 6)).toEqual([
      'Total',
      null,
      null,
      null,
      3,
      null,
    ]);
  });

  it('leaves the age empty for a closed requirement and never goes negative', async () => {
    const { db, run } = setup(1);
    db.requirement.findMany.mockResolvedValue([
      { ...base, status: 'CLOSED' },
      {
        ...base,
        id: 'j2',
        status: 'OPEN',
        createdAt: new Date('2026-12-01T10:00:00Z'),
      },
    ]);
    const body = await REPORTS.JOB.run(run, owner, FILTERS, PAGE, TODAY);
    expect(body.rows[0].cells[3]).toBe('Closed');
    expect(body.rows[0].cells[5]).toBeNull();
    expect(body.rows[1].cells[5]).toBe(0);
  });

  it('shows zero total openings when the sum is empty', async () => {
    const { run } = setup();
    const body = await REPORTS.JOB.run(run, owner, FILTERS, PAGE, TODAY);
    expect(body.totals[4]).toBe(0);
  });

  it('searches the title or the client name, filters status and orders newest code first', async () => {
    const { db, run } = setup();
    await REPORTS.JOB.run(
      run,
      owner,
      { ...FILTERS, q: 'eng', status: 'CLOSED' },
      PAGE,
      TODAY,
    );
    const args = db.requirement.findMany.mock.calls[0][0] as {
      orderBy: unknown;
    };
    const where = json(args);
    expect(where).toContain('"status":"CLOSED"');
    expect(where).toContain('"title":{"contains":"eng"');
    expect(where).toContain('"client":{"name":{"contains":"eng"');
    expect(args.orderBy).toEqual([{ code: 'desc' }]);
  });
});

describe('VENDOR report', () => {
  it('adds candidates supplied (live, in the window) to rows and totals', async () => {
    const { db, run } = setup(2);
    db.vendor.findMany.mockResolvedValue([
      { id: 'v1', code: 3, name: 'Deepa Staffing', status: 'ON_HOLD' },
    ]);
    db.vendor.count.mockResolvedValue(1);
    db.candidate.count.mockImplementation((args: { where: unknown }) =>
      Promise.resolve(json(args.where).includes('"vendorId":"v1"') ? 5 : 9),
    );
    const body = await REPORTS.VENDOR.run(run, owner, FILTERS, PAGE, TODAY);
    expect(body.rows[0].cells).toEqual([
      'Deepa Staffing',
      'VEN-0003',
      'On hold',
      5,
      2,
      2,
      2,
      2,
      100,
    ]);
    expect(body.totals).toEqual(['Total', null, null, 9, 2, 2, 2, 2, 100]);
    expect(body.totals).toHaveLength(REPORTS.VENDOR.columns.length);
    const cand = whereOf(db.candidate.count.mock.calls[0]);
    expect(cand).toContain('"archivedAt":null');
    expect(cand).toContain('"createdAt"');
  });

  it('slices submissions by the candidate vendor', async () => {
    const { db, run } = setup();
    db.vendor.findMany.mockResolvedValue([
      { id: 'v1', code: 3, name: 'Deepa Staffing', status: 'ACTIVE' },
    ]);
    await REPORTS.VENDOR.run(
      run,
      owner,
      { ...FILTERS, status: 'INACTIVE', q: 'dee' },
      PAGE,
      TODAY,
    );
    const subs = db.submission.count.mock.calls.map((c) => whereOf(c));
    expect(subs.some((s) => s.includes('"candidate":{"vendorId":"v1"}'))).toBe(
      true,
    );
    expect(subs.some((s) => s.includes('"candidate":{"vendor":'))).toBe(true);
    const where = whereOf(db.vendor.findMany.mock.calls[0]);
    expect(where).toContain('"status":"INACTIVE"');
    expect(where).toContain('"contains":"dee"');
  });
});

describe('REPORTS map', () => {
  it('has a runnable report for every kind, finance included', () => {
    expect(Object.keys(REPORTS).sort()).toEqual(
      [
        'APPLICATION_SOURCES',
        'BILLING_DISPUTES',
        'CLIENT',
        'CLIENT_BILLING',
        'CLIENT_PROFITABILITY',
        'EXPENSES',
        'JOB',
        'PLACEMENT_PROFITABILITY',
        'RECRUITER',
        'TEAM',
        'VENDOR',
      ].sort(),
    );
  });
});
