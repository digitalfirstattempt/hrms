import {
  BUILDER_DATASETS,
  BUILDER_FILTER,
  CANDIDATE_FIELDS_MAX,
  INVOICE_STANDINGS,
  STAGES,
  VENDOR_STATUS_LABEL,
  type BuilderDataset,
  type Role,
} from '@fa/shared';
import { BadRequestException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import {
  candidateScope,
  clientScope,
  invoiceScope,
  joiningScope,
  requirementScope,
  submissionScope,
  vendorScope,
} from '../common/data-scope.js';
import { toDbDate } from '../common/date-only.js';
import { JOINED_JOINING } from '../common/joined-joining.js';
import {
  LIVE_SUBMISSION,
  submissionSearch,
} from '../common/live-submission.js';
import { standingWhere } from '../invoices/invoice-totals.js';
import {
  BUILDER_DATASET_DEFS,
  builderFilterValue,
  offeredColumns,
} from './report-builder.js';
import { instants, type Caller, type Db } from './report-metrics.js';

const AGENCY = '00000000-0000-4000-8000-000000000001';
const caller = (role: Role, id = 'u1'): Caller => ({
  agencyId: AGENCY,
  id,
  role,
  reportsToId: null,
});
const RANGE = { from: '2026-11-01', to: '2026-11-30' };
const PAGE = { skip: 20, take: 10 };
const TODAY = '2026-11-29';
const insensitive = (q: string) => ({ contains: q, mode: 'insensitive' });

/** A model with `findMany` and `count` that answers `rows`. */
const model = (rows: unknown[] = []) => ({
  findMany: vi.fn().mockResolvedValue(rows),
  count: vi.fn().mockResolvedValue(rows.length),
});
const asDb = (db: object) => db as unknown as Db;

describe('builderFilterValue', () => {
  it('treats an empty value as no filter', () => {
    expect(builderFilterValue('SUBMISSIONS', undefined)).toBeUndefined();
    expect(builderFilterValue('SUBMISSIONS', '')).toBeUndefined();
    // even on a dataset without a filter
    expect(builderFilterValue('CANDIDATES', '')).toBeUndefined();
  });

  it('refuses a filter on a dataset that has none', () => {
    for (const dataset of BUILDER_DATASETS) {
      if (BUILDER_FILTER[dataset]) continue;
      const run = () => builderFilterValue(dataset, 'JOINED');
      expect(run).toThrow(BadRequestException);
      expect(run).toThrow('This dataset has no filter.');
    }
  });

  it('refuses a value outside the list, naming the noun', () => {
    expect(() => builderFilterValue('SUBMISSIONS', 'NOPE')).toThrow(
      'Choose a valid stage.',
    );
    expect(() => builderFilterValue('INVOICES', 'JOINED')).toThrow(
      'Choose a valid standing.',
    );
    // a stage is case sensitive
    expect(() => builderFilterValue('SUBMISSIONS', 'joined')).toThrow(
      BadRequestException,
    );
  });

  it('returns every stage and standing it is given', () => {
    for (const stage of STAGES) {
      expect(builderFilterValue('SUBMISSIONS', stage)).toBe(stage);
    }
    for (const standing of INVOICE_STANDINGS) {
      expect(builderFilterValue('INVOICES', standing)).toBe(standing);
    }
  });
});

describe('BUILDER_DATASET_DEFS', () => {
  it('has a count and a find for every dataset', () => {
    expect(Object.keys(BUILDER_DATASET_DEFS).sort()).toEqual(
      [...BUILDER_DATASETS].sort(),
    );
    for (const dataset of BUILDER_DATASETS) {
      expect(typeof BUILDER_DATASET_DEFS[dataset].count).toBe('function');
      expect(typeof BUILDER_DATASET_DEFS[dataset].find).toBe('function');
    }
  });
});

describe('offeredColumns', () => {
  const customField = (rows: { id: string; label: string }[] = []) => ({
    customField: { findMany: vi.fn().mockResolvedValue(rows) },
  });

  it('reads the live fields of the caller’s agency, oldest first, capped', async () => {
    const db = customField([{ id: 'f-1', label: 'Region' }]);
    await offeredColumns(db as never, caller('BOSS'), 'CANDIDATES');
    expect(db.customField.findMany).toHaveBeenCalledWith({
      where: { agencyId: AGENCY, entity: 'CANDIDATE', archivedAt: null },
      select: { id: true, label: true },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      take: CANDIDATE_FIELDS_MAX,
    });
  });

  it('hides a field hidden from the role, but never from the Owner', async () => {
    const mgr = customField();
    await offeredColumns(mgr as never, caller('MANAGER'), 'CANDIDATES');
    expect(mgr.customField.findMany.mock.calls[0][0].where).toEqual({
      agencyId: AGENCY,
      entity: 'CANDIDATE',
      archivedAt: null,
      NOT: { hiddenFromRoles: { has: 'MANAGER' } },
    });
    const owner = customField();
    await offeredColumns(owner as never, caller('BOSS'), 'CANDIDATES');
    expect(
      owner.customField.findMany.mock.calls[0][0].where,
    ).not.toHaveProperty('NOT');
  });

  it.each<[BuilderDataset, string | null]>([
    ['CANDIDATES', 'CANDIDATE'],
    ['CLIENTS', 'CLIENT'],
    ['VENDORS', 'VENDOR'],
    ['REQUIREMENTS', 'REQUIREMENT'],
    ['SUBMISSIONS', null],
    ['JOININGS', null],
    ['INVOICES', null],
  ])('%s reads custom fields of entity %s', async (dataset, entity) => {
    const db = customField();
    await offeredColumns(db as never, caller('BOSS'), dataset);
    if (entity === null) {
      expect(db.customField.findMany).not.toHaveBeenCalled();
    } else {
      expect(db.customField.findMany.mock.calls[0][0].where.entity).toBe(
        entity,
      );
    }
  });
});

describe('candidates dataset', () => {
  const def = BUILDER_DATASET_DEFS.CANDIDATES;
  const row = {
    id: 'c1',
    code: 42,
    name: 'Deepa',
    currentCompany: 'Acme',
    currentLocation: 'Chennai',
    experienceMonths: 36,
    noticePeriodDays: 30,
    education: 'BE',
    createdAt: new Date('2026-11-30T19:00:00Z'),
    customFields: { 'f-1': 'Chennai', 'f-2': true, 'f-3': ['a', 'b'] },
    owner: { name: 'Deepa R' },
    vendor: null,
  };

  it('keeps the India day, code, custom values as cf:<id> and a null vendor', async () => {
    const candidate = model([row]);
    const [out] = await def.find(
      asDb({ candidate }),
      caller('BOSS'),
      RANGE,
      PAGE,
      TODAY,
      false,
    );
    expect(out.id).toBe('c1');
    expect(out.values).toMatchObject({
      code: 'CAND-0042',
      name: 'Deepa',
      recruiter: 'Deepa R',
      vendor: null,
      added: '2026-12-01',
      'cf:f-1': 'Chennai',
      'cf:f-2': 'Yes',
      'cf:f-3': 'a, b',
    });
  });

  it('writes a vendor name and keeps a candidate with no custom values', async () => {
    const candidate = model([
      { ...row, customFields: null, vendor: { name: 'Vendor A' } },
    ]);
    const [out] = await def.find(
      asDb({ candidate }),
      caller('BOSS'),
      RANGE,
      PAGE,
      TODAY,
      false,
    );
    expect(out.values.vendor).toBe('Vendor A');
    expect(Object.keys(out.values).some((k) => k.startsWith('cf:'))).toBe(
      false,
    );
  });

  it('returns no rows for an empty page', async () => {
    const candidate = model([]);
    expect(
      await def.find(
        asDb({ candidate }),
        caller('BOSS'),
        RANGE,
        PAGE,
        TODAY,
        false,
      ),
    ).toEqual([]);
  });

  it('applies scope, the archive rule and the India window, pages and orders', async () => {
    const candidate = model();
    const user = caller('MANAGER', 'm1');
    await def.find(asDb({ candidate }), user, RANGE, PAGE, TODAY, false);
    await def.count(asDb({ candidate }), user, RANGE, TODAY);
    const where = {
      AND: [
        candidateScope(user),
        { archivedAt: null },
        { createdAt: instants(RANGE) },
        {},
      ],
    };
    expect(candidate.findMany.mock.calls[0][0]).toMatchObject({
      where,
      skip: 20,
      take: 10,
      orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
    });
    expect(candidate.count).toHaveBeenCalledWith({ where });
    expect(instants(RANGE).gte).toEqual(new Date('2026-10-31T18:30:00Z'));
    expect(instants(RANGE).lt).toEqual(new Date('2026-11-30T18:30:00Z'));
  });

  it.each([
    ['CAND-0042', 42],
    ['cand42', 42],
    ['cand-42', 42],
    ['42', 42],
    ['  42  ', 42],
    ['999999999', 999999999],
  ])('matches name or code for the search %j', async (q, code) => {
    const candidate = model();
    await def.count(
      asDb({ candidate }),
      caller('BOSS'),
      { ...RANGE, q },
      TODAY,
    );
    expect(candidate.count.mock.calls[0][0].where.AND[3]).toEqual({
      OR: [{ name: insensitive(q) }, { code }],
    });
  });

  it.each(['Deepa', '1234567890', 'cand', 'CAND-', '4x2', 'cand-0042x'])(
    'matches only the name for the search %j',
    async (q) => {
      const candidate = model();
      await def.count(
        asDb({ candidate }),
        caller('BOSS'),
        { ...RANGE, q },
        TODAY,
      );
      expect(candidate.count.mock.calls[0][0].where.AND[3]).toEqual({
        OR: [{ name: insensitive(q) }],
      });
    },
  );

  it('adds no search clause without q', async () => {
    const candidate = model();
    await def.count(asDb({ candidate }), caller('BOSS'), RANGE, TODAY);
    expect(candidate.count.mock.calls[0][0].where.AND[3]).toEqual({});
  });
});

/** A job whose own fee is billed. */
const IN_FORCE = { approvalStatus: 'APPROVED', commercialStatus: 'APPROVED' };

describe('requirements dataset', () => {
  const def = BUILDER_DATASET_DEFS.REQUIREMENTS;
  const row = {
    id: 'r1',
    code: 7,
    title: 'Backend developer',
    status: 'OPEN',
    priority: 'HIGH',
    openings: 3,
    location: 'Pune',
    createdAt: new Date('2026-11-10T10:00:00Z'),
    customFields: {},
    client: { name: 'Acme' },
  };

  it('searches title, location or client name only when q is set', async () => {
    const requirement = model();
    const user = caller('BOSS');
    await def.count(
      asDb({ requirement }),
      user,
      { ...RANGE, q: 'Deepa' },
      TODAY,
    );
    expect(requirement.count).toHaveBeenCalledWith({
      where: {
        AND: [
          requirementScope(user),
          { archivedAt: null },
          { createdAt: instants(RANGE) },
          {
            OR: [
              { title: insensitive('Deepa') },
              { location: insensitive('Deepa') },
              { client: { name: insensitive('Deepa') } },
            ],
          },
        ],
      },
    });
    const plain = model();
    await def.count(asDb({ requirement: plain }), user, RANGE, TODAY);
    expect(plain.count.mock.calls[0][0].where.AND[3]).toEqual({});
  });

  it('never selects the fee without fee access and writes a null fee', async () => {
    const requirement = model([row]);
    const [out] = await def.find(
      asDb({ requirement }),
      caller('MANAGER'),
      RANGE,
      PAGE,
      TODAY,
      false,
    );
    expect(requirement.findMany.mock.calls[0][0].select).not.toHaveProperty(
      'feePaise',
    );
    expect(out.values.jobFee).toBeNull();
    expect(out.values).toMatchObject({
      code: 'REQ-0007',
      client: 'Acme',
      // Words, not codes (T-2508).
      status: 'Open',
      priority: 'High',
      added: '2026-11-10',
    });
  });

  it('selects and returns the fee in whole paise for a fee role', async () => {
    const requirement = model([{ ...row, ...IN_FORCE, feePaise: 150000 }]);
    const [out] = await def.find(
      asDb({ requirement }),
      caller('BOSS'),
      RANGE,
      PAGE,
      TODAY,
      true,
    );
    expect(requirement.findMany.mock.calls[0][0].select.feePaise).toBe(true);
    expect(out.values.jobFee).toBe(150000);
  });

  it.each([
    ['waiting for approval', { commercialStatus: 'PENDING' }],
    ['rejected', { commercialStatus: 'REJECTED' }],
    ['of a job not released', { approvalStatus: 'NOT_SUBMITTED' }],
  ])('leaves a job fee %s blank (T-2508)', async (_name, over) => {
    const requirement = model([
      { ...row, ...IN_FORCE, ...over, feePaise: 1_000_000 },
    ]);
    const [out] = await def.find(
      asDb({ requirement }),
      caller('BOSS'),
      RANGE,
      PAGE,
      TODAY,
      true,
    );
    expect(out.values.jobFee).toBeNull();
  });

  it('keeps a fee of zero rather than null', async () => {
    const requirement = model([{ ...row, ...IN_FORCE, feePaise: 0 }]);
    const [out] = await def.find(
      asDb({ requirement }),
      caller('BOSS'),
      RANGE,
      PAGE,
      TODAY,
      true,
    );
    expect(out.values.jobFee).toBe(0);
  });
});

describe('submissions dataset', () => {
  const def = BUILDER_DATASET_DEFS.SUBMISSIONS;
  const sub = {
    id: 's1',
    stage: 'CV_SUBMITTED',
    createdAt: new Date('2026-11-30T19:00:00Z'),
    updatedAt: new Date('2026-11-30T19:30:00Z'),
    candidate: { code: 3, name: 'Deepa' },
    owner: { name: 'Deepa R' },
    requirement: {
      code: 9,
      title: 'Backend',
      client: { name: 'Acme' },
    },
  };
  const db = (rows: unknown[] = [], rules: unknown[] = []) => ({
    submission: model(rows),
    pipelineStageRule: { findMany: vi.fn().mockResolvedValue(rules) },
  });

  it('adds the stage filter and the search, the live rule and the window', async () => {
    const d = db();
    const user = caller('TL');
    await def.count(
      asDb(d),
      user,
      { ...RANGE, filter: 'JOINED', q: 'Deepa' },
      TODAY,
    );
    expect(d.submission.count).toHaveBeenCalledWith({
      where: {
        AND: [
          submissionScope(user),
          LIVE_SUBMISSION,
          { createdAt: instants(RANGE) },
          { stage: 'JOINED' },
          submissionSearch('Deepa'),
        ],
      },
    });
  });

  it('adds empty clauses without a filter or search', async () => {
    const d = db();
    await def.count(asDb(d), caller('BOSS'), RANGE, TODAY);
    const and = d.submission.count.mock.calls[0][0].where.AND;
    expect(and.slice(3)).toEqual([{}, {}]);
  });

  it('names the stage by the agency’s pipeline rule and the days in India time', async () => {
    const d = db(
      [sub],
      [
        {
          stage: 'CV_SUBMITTED',
          label: 'Sent to client',
          enabled: true,
          allowedFrom: [],
          requiredChecks: [],
        },
      ],
    );
    const [out] = await def.find(
      asDb(d),
      caller('BOSS'),
      RANGE,
      PAGE,
      TODAY,
      false,
    );
    expect(d.pipelineStageRule.findMany.mock.calls[0][0].where).toEqual({
      agencyId: AGENCY,
    });
    expect(out.values).toMatchObject({
      stage: 'Sent to client',
      submitted: '2026-12-01',
      updated: '2026-12-01',
      candidateCode: 'CAND-0003',
      jobCode: 'REQ-0009',
      candidate: 'Deepa',
      job: 'Backend',
      client: 'Acme',
      recruiter: 'Deepa R',
      jobFee: null,
    });
  });

  it('adds the job fee to the select only for a fee role', async () => {
    const without = db();
    await def.find(asDb(without), caller('MANAGER'), RANGE, PAGE, TODAY, false);
    expect(
      without.submission.findMany.mock.calls[0][0].select.requirement.select,
    ).not.toHaveProperty('feePaise');
    const withFee = db([
      {
        ...sub,
        requirement: { ...sub.requirement, ...IN_FORCE, feePaise: 99000 },
      },
    ]);
    const [out] = await def.find(
      asDb(withFee),
      caller('BOSS'),
      RANGE,
      PAGE,
      TODAY,
      true,
    );
    expect(
      withFee.submission.findMany.mock.calls[0][0].select.requirement.select
        .feePaise,
    ).toBe(true);
    expect(out.values.jobFee).toBe(99000);
  });
});

describe('joinings dataset', () => {
  const def = BUILDER_DATASET_DEFS.JOININGS;
  const joining = {
    id: 'j1',
    joiningDate: new Date('2026-11-30T00:00:00Z'),
    submission: {
      candidate: { code: 3, name: 'Deepa' },
      owner: { name: 'Deepa R' },
      requirement: { code: 9, title: 'Backend', client: { name: 'Acme' } },
    },
  };

  it('filters the joining date as a date-only window, through the joined rule and scope', async () => {
    const db = { joining: model() };
    const user = caller('MANAGER', 'm1');
    await def.count(asDb(db), user, { ...RANGE, q: 'Deepa' }, TODAY);
    expect(db.joining.count).toHaveBeenCalledWith({
      where: {
        AND: [
          joiningScope(user),
          JOINED_JOINING,
          {
            joiningDate: {
              gte: toDbDate('2026-11-01'),
              lte: toDbDate('2026-11-30'),
            },
          },
          { submission: submissionSearch('Deepa') },
        ],
      },
    });
    const plain = { joining: model() };
    await def.count(asDb(plain), user, RANGE, TODAY);
    expect(plain.joining.count.mock.calls[0][0].where.AND[3]).toEqual({});
  });

  it('writes the joining date as the plain day, not shifted by the zone', async () => {
    const db = { joining: model([joining]) };
    const [out] = await def.find(
      asDb(db),
      caller('BOSS'),
      RANGE,
      PAGE,
      TODAY,
      false,
    );
    expect(out.values.joiningDate).toBe('2026-11-30');
    expect(out.values).toMatchObject({
      candidateCode: 'CAND-0003',
      jobCode: 'REQ-0009',
      jobFee: null,
    });
    expect(db.joining.findMany.mock.calls[0][0]).toMatchObject({
      skip: 20,
      take: 10,
      orderBy: [{ joiningDate: 'desc' }, { id: 'asc' }],
    });
  });
});

describe('invoices dataset', () => {
  const def = BUILDER_DATASET_DEFS.INVOICES;
  const fields = { totalPaise: 'FIELD_REF' };
  const invoice = (rows: unknown[] = []) => ({ ...model(rows), fields });
  const row = {
    id: 'i1',
    number: 'INV-0001',
    clientName: 'Acme',
    invoiceDate: new Date('2026-11-05T00:00:00Z'),
    dueDate: new Date('2026-11-20T00:00:00Z'),
    status: 'ISSUED',
    subtotalPaise: 18000,
    cgstPaise: 900,
    sgstPaise: 900,
    igstPaise: 0,
    totalPaise: 19800,
    settledPaise: 0,
  };

  it('uses the standing filter and the search by client name or number', async () => {
    const db = { invoice: invoice() };
    const user = caller('BOSS');
    await def.count(
      asDb(db),
      user,
      { ...RANGE, filter: 'OVERDUE', q: 'INV' },
      TODAY,
    );
    expect(db.invoice.count).toHaveBeenCalledWith({
      where: {
        AND: [
          invoiceScope(user),
          {
            invoiceDate: {
              gte: toDbDate('2026-11-01'),
              lte: toDbDate('2026-11-30'),
            },
          },
          standingWhere('OVERDUE', TODAY, fields as never),
          {
            OR: [
              { clientName: insensitive('INV') },
              { number: insensitive('INV') },
            ],
          },
        ],
      },
    });
  });

  it('adds empty clauses without a filter or search', async () => {
    const db = { invoice: invoice() };
    await def.count(asDb(db), caller('BOSS'), RANGE, TODAY);
    expect(db.invoice.count.mock.calls[0][0].where.AND.slice(2)).toEqual([
      {},
      {},
    ]);
  });

  it('keeps money as whole paise and sums the three GST parts', async () => {
    const db = { invoice: invoice([row]) };
    const [out] = await def.find(
      asDb(db),
      caller('BOSS'),
      RANGE,
      PAGE,
      TODAY,
      false,
    );
    expect(out.values).toMatchObject({
      number: 'INV-0001',
      client: 'Acme',
      invoiceDate: '2026-11-05',
      dueDate: '2026-11-20',
      subtotal: 18000,
      gst: 1800,
      total: 19800,
      settled: 0,
      outstanding: 19800,
      standing: 'Overdue',
    });
  });

  it('reads an IGST-only invoice and a part-paid one', async () => {
    const db = {
      invoice: invoice([
        {
          ...row,
          cgstPaise: 0,
          sgstPaise: 0,
          igstPaise: 1800,
          settledPaise: 5000,
          dueDate: new Date('2026-12-20T00:00:00Z'),
        },
      ]),
    };
    const [out] = await def.find(
      asDb(db),
      caller('BOSS'),
      RANGE,
      PAGE,
      TODAY,
      false,
    );
    expect(out.values.gst).toBe(1800);
    expect(out.values.outstanding).toBe(14800);
    expect(out.values.standing).toBe('Part paid');
  });

  it('shows a void invoice as Void with nothing outstanding', async () => {
    const db = { invoice: invoice([{ ...row, status: 'VOID' }]) };
    const [out] = await def.find(
      asDb(db),
      caller('BOSS'),
      RANGE,
      PAGE,
      TODAY,
      false,
    );
    expect(out.values.standing).toBe('Void');
    expect(out.values.outstanding).toBe(0);
  });

  it('orders by invoice date, number then id', async () => {
    const db = { invoice: invoice() };
    await def.find(asDb(db), caller('BOSS'), RANGE, PAGE, TODAY, false);
    expect(db.invoice.findMany.mock.calls[0][0]).toMatchObject({
      skip: 20,
      take: 10,
      orderBy: [{ invoiceDate: 'desc' }, { number: 'desc' }, { id: 'asc' }],
    });
  });
});

describe('clients dataset', () => {
  const def = BUILDER_DATASET_DEFS.CLIENTS;

  it.each([
    ['CLI-0042', 42],
    ['cli42', 42],
    ['cli-42', 42],
    ['42', 42],
  ])('matches name or code for the search %j', async (q, code) => {
    const client = model();
    const user = caller('MANAGER', 'm1');
    await def.count(asDb({ client }), user, { ...RANGE, q }, TODAY);
    expect(client.count).toHaveBeenCalledWith({
      where: {
        AND: [
          clientScope(user),
          { archivedAt: null },
          { createdAt: instants(RANGE) },
          { OR: [{ name: insensitive(q) }, { code }] },
        ],
      },
    });
  });

  it('matches only the name when q is not a code', async () => {
    const client = model();
    await def.count(
      asDb({ client }),
      caller('BOSS'),
      { ...RANGE, q: 'Acme' },
      TODAY,
    );
    expect(client.count.mock.calls[0][0].where.AND[3]).toEqual({
      OR: [{ name: insensitive('Acme') }],
    });
  });

  it('maps the manager name, the padded code and the status label (T-2508)', async () => {
    const client = model([
      {
        id: 'c1',
        code: 42,
        name: 'Acme',
        status: 'ACTIVE',
        createdAt: new Date('2026-11-30T19:00:00Z'),
        customFields: { 'f-1': 'x' },
        manager: { name: 'Deepa M' },
      },
    ]);
    const [out] = await def.find(
      asDb({ client }),
      caller('BOSS'),
      RANGE,
      PAGE,
      TODAY,
      false,
    );
    expect(out.values).toEqual({
      'cf:f-1': 'x',
      code: 'CLI-0042',
      name: 'Acme',
      status: 'Active',
      manager: 'Deepa M',
      added: '2026-12-01',
    });
  });
});

describe('vendors dataset', () => {
  const def = BUILDER_DATASET_DEFS.VENDORS;

  it('matches the code for ven42 and for a bare number', async () => {
    for (const q of ['ven42', '42']) {
      const vendor = model();
      const user = caller('BOSS');
      await def.count(asDb({ vendor }), user, { ...RANGE, q }, TODAY);
      expect(vendor.count).toHaveBeenCalledWith({
        where: {
          AND: [
            vendorScope(user),
            { archivedAt: null },
            { createdAt: instants(RANGE) },
            { OR: [{ name: insensitive(q) }, { code: 42 }] },
          ],
        },
      });
    }
  });

  it('writes the status as its label and the manager as the owner', async () => {
    const vendor = model([
      {
        id: 'v1',
        code: 42,
        name: 'Vendor A',
        city: 'Pune',
        status: 'ACTIVE',
        createdAt: new Date('2026-11-30T19:00:00Z'),
        customFields: null,
        owner: { name: 'Deepa O' },
      },
    ]);
    const [out] = await def.find(
      asDb({ vendor }),
      caller('BOSS'),
      RANGE,
      PAGE,
      TODAY,
      false,
    );
    expect(out.values).toMatchObject({
      code: 'VEN-0042',
      name: 'Vendor A',
      city: 'Pune',
      manager: 'Deepa O',
      added: '2026-12-01',
    });
    expect(out.values.status).toBe(VENDOR_STATUS_LABEL.ACTIVE);
  });
});
