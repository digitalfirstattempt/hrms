import { BadRequestException } from '@nestjs/common';
import { CUSTOM_COLUMN_PREFIX } from '@fa/shared';
import { vi } from 'vitest';
import {
  candidateScope,
  invoiceScope,
  joiningScope,
  submissionScope,
} from '../common/data-scope.js';
import { JOINED_JOINING } from '../common/joined-joining.js';
import { LIVE_SUBMISSION } from '../common/live-submission.js';
import {
  BUILDER_DATASET_DEFS,
  builderFilterValue,
  offeredColumns,
} from './report-builder.js';
import type { Db } from './report-metrics.js';

const AGENCY = '00000000-0000-4000-8000-000000000001';
const manager = { agencyId: AGENCY, id: 'mgr1', role: 'MANAGER' as const, reportsToId: null };
const owner = { agencyId: AGENCY, id: 'owner1', role: 'BOSS' as const, reportsToId: null };
const f = { from: '2026-10-01', to: '2026-10-31' };
const page = { skip: 10, take: 5 };
const d = (day: string) => new Date(`${day}T00:00:00Z`);
const window = { gte: new Date('2026-09-30T18:30:00Z'), lt: new Date('2026-10-31T18:30:00Z') };
const TODAY = '2026-11-13';

describe('builderFilterValue', () => {
  it('has no filter when none is asked', () => {
    expect(builderFilterValue('SUBMISSIONS', undefined)).toBeUndefined();
    expect(builderFilterValue('SUBMISSIONS', '')).toBeUndefined();
  });

  it('refuses a filter on a dataset that has none', () => {
    expect(() => builderFilterValue('CANDIDATES', 'X')).toThrow('This dataset has no filter.');
    expect(() => builderFilterValue('JOININGS', 'X')).toThrow(BadRequestException);
  });

  it('accepts a stage or a standing and refuses any other value, naming the noun', () => {
    expect(builderFilterValue('SUBMISSIONS', 'SELECTED')).toBe('SELECTED');
    expect(builderFilterValue('INVOICES', 'OVERDUE')).toBe('OVERDUE');
    expect(() => builderFilterValue('SUBMISSIONS', 'NOPE')).toThrow('Choose a valid stage.');
    expect(() => builderFilterValue('INVOICES', 'NOPE')).toThrow('Choose a valid standing.');
  });
});

describe('offeredColumns', () => {
  it('offers the fixed columns for a dataset other than candidates without reading fields', async () => {
    const db = { candidateField: { findMany: vi.fn() } };
    const cols = await offeredColumns(db as never, owner, 'INVOICES');
    expect(cols.length).toBeGreaterThan(0);
    expect(db.candidateField.findMany).not.toHaveBeenCalled();
  });

  it('adds one column per live custom field, and hides from a Manager the fields hidden from the role', async () => {
    const db = {
      candidateField: {
        findMany: vi.fn().mockResolvedValue([{ id: 'f1', label: 'Level' }]),
      },
    };
    const forOwner = await offeredColumns(db as never, owner, 'CANDIDATES');
    expect(forOwner.at(-1)).toMatchObject({ key: `${CUSTOM_COLUMN_PREFIX}f1` });
    expect(db.candidateField.findMany).toHaveBeenLastCalledWith(
      expect.objectContaining({
        where: { agencyId: AGENCY, archivedAt: null },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      }),
    );
    await offeredColumns(db as never, manager, 'CANDIDATES');
    expect(db.candidateField.findMany).toHaveBeenLastCalledWith(
      expect.objectContaining({
        where: {
          agencyId: AGENCY,
          archivedAt: null,
          NOT: { hiddenFromRoles: { has: 'MANAGER' } },
        },
      }),
    );
  });
});

describe('CANDIDATES dataset', () => {
  function db(rows: object[] = []) {
    return {
      candidate: {
        count: vi.fn().mockResolvedValue(7),
        findMany: vi.fn().mockResolvedValue(rows),
      },
    };
  }

  it.each([
    ['CAND-0042', 42],
    ['cand42', 42],
    ['42', 42],
  ])('matches %s by name and by code %i, inside the caller scope, unarchived, in the window', async (q, code) => {
    const x = db();
    await expect(BUILDER_DATASET_DEFS.CANDIDATES.count(x as unknown as Db, manager, { ...f, q }, TODAY)).resolves.toBe(7);
    const contains = { contains: q, mode: 'insensitive' };
    expect(x.candidate.count).toHaveBeenCalledWith({
      where: {
        AND: [
          candidateScope(manager),
          { archivedAt: null },
          { createdAt: window },
          { OR: [{ name: contains }, { code }] },
        ],
      },
    });
  });

  it('searches only by name for text that is not a code, and adds no search for none', async () => {
    const x = db();
    await BUILDER_DATASET_DEFS.CANDIDATES.count(x as unknown as Db, manager, { ...f, q: 'Deepa' }, TODAY);
    const withName = (x.candidate.count.mock.calls[0]![0] as { where: { AND: object[] } }).where.AND[3];
    expect(withName).toEqual({ OR: [{ name: { contains: 'Deepa', mode: 'insensitive' } }] });
    await BUILDER_DATASET_DEFS.CANDIDATES.count(x as unknown as Db, manager, f, TODAY);
    expect((x.candidate.count.mock.calls[1]![0] as { where: { AND: object[] } }).where.AND[3]).toEqual({});
  });

  it('shows each candidate with padded code, owner, vendor and stored custom values as Yes or No', async () => {
    const x = db([
      {
        id: 'c1',
        code: 7,
        name: 'Deepa',
        currentCompany: 'Acme',
        currentLocation: 'Pune',
        experienceMonths: 36,
        noticePeriodDays: 30,
        education: 'BTech',
        createdAt: new Date('2026-10-05T20:00:00Z'),
        customFields: { f1: true, f2: false, f3: 'L2', f4: 9 },
        owner: { name: 'Rec' },
        vendor: null,
      },
      {
        id: 'c2',
        code: 8,
        name: 'Asha',
        currentCompany: null,
        currentLocation: null,
        experienceMonths: null,
        noticePeriodDays: null,
        education: null,
        createdAt: new Date('2026-10-06T05:00:00Z'),
        customFields: null,
        owner: { name: 'Rec' },
        vendor: { name: 'Acme Staffing' },
      },
    ]);
    const rows = await BUILDER_DATASET_DEFS.CANDIDATES.find(x as unknown as Db, manager, f, page, TODAY, false);
    expect(rows[0]).toEqual({
      id: 'c1',
      values: {
        [`${CUSTOM_COLUMN_PREFIX}f1`]: 'Yes',
        [`${CUSTOM_COLUMN_PREFIX}f2`]: 'No',
        [`${CUSTOM_COLUMN_PREFIX}f3`]: 'L2',
        [`${CUSTOM_COLUMN_PREFIX}f4`]: 9,
        code: 'CAND-0007',
        name: 'Deepa',
        recruiter: 'Rec',
        vendor: null,
        currentCompany: 'Acme',
        currentLocation: 'Pune',
        experienceMonths: 36,
        noticePeriodDays: 30,
        education: 'BTech',
        // 20:00 UTC on 5 Oct is already 6 Oct in India
        added: '2026-10-06',
      },
    });
    expect(rows[1]?.values.vendor).toBe('Acme Staffing');
    expect(x.candidate.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ skip: 10, take: 5, orderBy: [{ createdAt: 'desc' }, { id: 'asc' }] }),
    );
  });
});

describe('SUBMISSIONS and JOININGS datasets', () => {
  const submission = (fee: number | null | undefined = 100_000) => ({
    candidate: { code: 7, name: 'Deepa' },
    owner: { name: 'Rec' },
    requirement: {
      code: 12,
      title: 'Java Dev',
      client: { name: 'Acme' },
      ...(fee === undefined ? {} : { feePaise: fee }),
    },
  });

  function db() {
    return {
      pipelineStageRule: { findMany: vi.fn().mockResolvedValue([]) },
      submission: {
        count: vi.fn().mockResolvedValue(3),
        findMany: vi.fn().mockResolvedValue([
          {
            id: 's1',
            stage: 'SELECTED',
            createdAt: new Date('2026-10-05T20:00:00Z'),
            updatedAt: new Date('2026-10-07T05:00:00Z'),
            ...submission(null),
          },
        ]),
      },
      joining: {
        count: vi.fn().mockResolvedValue(2),
        findMany: vi.fn().mockResolvedValue([
          { id: 'j1', joiningDate: d('2026-10-15'), submission: submission() },
        ]),
      },
    };
  }

  it('counts live submissions in scope and window, with the stage and search filters when given', async () => {
    const x = db();
    await BUILDER_DATASET_DEFS.SUBMISSIONS.count(x as unknown as Db, manager, { ...f, filter: 'SELECTED', q: 'java' }, TODAY);
    const and = (x.submission.count.mock.calls[0]![0] as { where: { AND: object[] } }).where.AND;
    expect(and.slice(0, 3)).toEqual([submissionScope(manager), LIVE_SUBMISSION, { createdAt: window }]);
    expect(and[3]).toEqual({ stage: 'SELECTED' });
    expect(Object.keys(and[4] ?? {}).length).toBeGreaterThan(0);
    await BUILDER_DATASET_DEFS.SUBMISSIONS.count(x as unknown as Db, manager, f, TODAY);
    const plain = (x.submission.count.mock.calls[1]![0] as { where: { AND: object[] } }).where.AND;
    expect(plain.slice(3)).toEqual([{}, {}]);
  });

  it('shows a submission with the stage name from the agency rules, India days and a null fee when none was read', async () => {
    const x = db();
    const rows = await BUILDER_DATASET_DEFS.SUBMISSIONS.find(x as unknown as Db, manager, f, page, TODAY, false);
    expect(rows[0]).toEqual({
      id: 's1',
      values: {
        candidateCode: 'CAND-0007',
        candidate: 'Deepa',
        jobCode: 'REQ-0012',
        job: 'Java Dev',
        client: 'Acme',
        recruiter: 'Rec',
        jobFee: null,
        stage: expect.any(String),
        submitted: '2026-10-06',
        updated: '2026-10-07',
      },
    });
    const select = (x.submission.findMany.mock.calls[0]![0] as { select: { requirement: { select: object } } }).select;
    expect(select.requirement.select).not.toHaveProperty('feePaise');
    expect(x.pipelineStageRule.findMany).toHaveBeenCalledWith({ where: { agencyId: AGENCY }, take: 8 });
  });

  it('reads the job fee only when the caller may', async () => {
    const x = db();
    await BUILDER_DATASET_DEFS.SUBMISSIONS.find(x as unknown as Db, owner, f, page, TODAY, true);
    const select = (x.submission.findMany.mock.calls[0]![0] as { select: { requirement: { select: object } } }).select;
    expect(select.requirement.select).toHaveProperty('feePaise', true);
  });

  it('counts joinings that still count, in the window, with an optional search on the submission', async () => {
    const x = db();
    await BUILDER_DATASET_DEFS.JOININGS.count(x as unknown as Db, manager, { ...f, q: 'java' }, TODAY);
    const and = (x.joining.count.mock.calls[0]![0] as { where: { AND: object[] } }).where.AND;
    expect(and.slice(0, 3)).toEqual([
      joiningScope(manager),
      JOINED_JOINING,
      { joiningDate: { gte: d('2026-10-01'), lte: d('2026-10-31') } },
    ]);
    expect(Object.keys((and[3] as { submission: object }).submission).length).toBeGreaterThan(0);
    await BUILDER_DATASET_DEFS.JOININGS.count(x as unknown as Db, manager, f, TODAY);
    expect((x.joining.count.mock.calls[1]![0] as { where: { AND: object[] } }).where.AND[3]).toEqual({});
  });

  it('shows a joining with the candidate, job and client of its submission and the joining day', async () => {
    const x = db();
    const rows = await BUILDER_DATASET_DEFS.JOININGS.find(x as unknown as Db, owner, f, page, TODAY, true);
    expect(rows[0]).toEqual({
      id: 'j1',
      values: {
        candidateCode: 'CAND-0007',
        candidate: 'Deepa',
        jobCode: 'REQ-0012',
        job: 'Java Dev',
        client: 'Acme',
        recruiter: 'Rec',
        jobFee: 100_000,
        joiningDate: '2026-10-15',
      },
    });
  });
});

describe('INVOICES dataset', () => {
  function db(rows: object[] = []) {
    return {
      invoice: {
        fields: { totalPaise: 'TOTAL', settledPaise: 'SETTLED' },
        count: vi.fn().mockResolvedValue(4),
        findMany: vi.fn().mockResolvedValue(rows),
      },
    };
  }

  it('counts invoices in scope dated in the window with the standing and the client or number search', async () => {
    const x = db();
    await BUILDER_DATASET_DEFS.INVOICES.count(x as unknown as Db, manager, { ...f, filter: 'OVERDUE', q: 'acme' }, TODAY);
    const and = (x.invoice.count.mock.calls[0]![0] as { where: { AND: object[] } }).where.AND;
    expect(and[0]).toEqual(invoiceScope(manager));
    expect(and[1]).toEqual({ invoiceDate: { gte: d('2026-10-01'), lte: d('2026-10-31') } });
    expect(Object.keys(and[2] ?? {}).length).toBeGreaterThan(0);
    const contains = { contains: 'acme', mode: 'insensitive' };
    expect(and[3]).toEqual({ OR: [{ clientName: contains }, { number: contains }] });
    await BUILDER_DATASET_DEFS.INVOICES.count(x as unknown as Db, manager, f, TODAY);
    expect((x.invoice.count.mock.calls[1]![0] as { where: { AND: object[] } }).where.AND.slice(2)).toEqual([{}, {}]);
  });

  it('shows the standing in words, GST as the sum of its three parts and what is outstanding', async () => {
    const x = db([
      {
        id: 'i1',
        number: 'FA/26-27/0001',
        clientName: 'Acme',
        invoiceDate: d('2026-10-01'),
        dueDate: d('2026-10-31'),
        status: 'ISSUED',
        subtotalPaise: 100_000,
        cgstPaise: 9_000,
        sgstPaise: 9_000,
        igstPaise: 0,
        totalPaise: 118_000,
        settledPaise: 18_000,
      },
    ]);
    const rows = await BUILDER_DATASET_DEFS.INVOICES.find(x as unknown as Db, manager, f, page, TODAY, false);
    expect(rows[0]?.values).toMatchObject({
      number: 'FA/26-27/0001',
      client: 'Acme',
      invoiceDate: '2026-10-01',
      dueDate: '2026-10-31',
      subtotal: 100_000,
      gst: 18_000,
      total: 118_000,
      settled: 18_000,
      outstanding: 100_000,
    });
    expect(rows[0]?.values.standing).toBe('Overdue');
  });
});
