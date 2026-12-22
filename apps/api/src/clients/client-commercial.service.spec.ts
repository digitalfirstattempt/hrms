import { BadRequestException, NotFoundException } from '@nestjs/common';
import { staffingFee, type CommercialTerms, type SiteRate } from '@fa/shared';
import { BOOTSTRAP_AGENCY_ID } from '../common/agency.js';
import { clientScope } from '../common/data-scope.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { billingTermsFor, type BillingTerms } from './billing-terms.js';
import type { ClientBillingMinimumService } from './client-billing-minimum.service.js';
import { writeCommercialEdits } from './client-commercial-edits.js';
import { ClientCommercialService } from './client-commercial.service.js';
import type { ClientSiteBillingService } from './client-site-billing.service.js';
import type { SetClientCommercialDto } from './dto/set-client-commercial.dto.js';
import {
  MODEL_CHANGE_IN_MONTH,
  type FeeRevisionsService,
} from './fee-revisions.service.js';

vi.mock('./billing-terms.js', () => ({ billingTermsFor: vi.fn() }));
vi.mock('./lock-client.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./lock-client.js')>()),
  lockClient: vi.fn(),
}));
vi.mock('./client-commercial-edits.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./client-commercial-edits.js')>()),
  writeCommercialEdits: vi.fn(),
}));

const CLIENT = '3e5b8c4d-6f70-4b92-9cde-4f5a6b7c8d9e';
const OTHER_CLIENT = '9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d';
const MANAGER = {
  id: '6f1c2a4e-0b7d-4c1e-9a55-2d3f4b5c6d7e',
  role: 'MANAGER' as const,
  reportsToId: null,
  agencyId: BOOTSTRAP_AGENCY_ID,
};

const terms = (over: Partial<CommercialTerms> = {}): CommercialTerms => ({
  model: 'FLAT',
  feePaise: 500000,
  feeBasisPoints: null,
  minFeePaise: null,
  feeBase: null,
  slabs: [],
  milestones: [],
  ...over,
});
const row = (t: CommercialTerms) => ({
  serviceType: 'RECRUITMENT' as const,
  commercialModel: t.model,
  feePaise: t.feePaise,
  feeBasisPoints: t.feeBasisPoints,
  minFeePaise: t.minFeePaise,
  feeBase: t.feeBase,
  feeRules: null,
});
const MARKUP = terms({
  model: 'MARKUP',
  feePaise: null,
  feeBasisPoints: 1000,
  feeBase: 'GROSS_PAY',
});
const PER_HEAD = terms({ model: 'PER_HEAD', feePaise: 3000000 });
const NO_MIN = {
  minMonthlyPaise: null,
  minHeadcount: null,
  retainerPaise: null,
};

/** What billing uses, as `billingTermsFor` answers it (its own spec covers how it is resolved). */
const billed = (
  over: Partial<CommercialTerms> = {},
  rest: Partial<Pick<BillingTerms, 'feeCtcBasis' | 'agreement'>> = {},
) =>
  vi
    .mocked(billingTermsFor)
    .mockResolvedValue(
      new Map([
        [
          CLIENT,
          { ...terms(over), feeCtcBasis: null, agreement: null, ...rest },
        ],
      ]),
    );

function setup() {
  const db = {
    client: {
      findFirst: vi.fn().mockResolvedValue({
        ...row(terms()),
        commercialSnapshots: [{ version: 3 }],
      }),
      findUniqueOrThrow: vi.fn().mockResolvedValue(row(terms())),
    },
    clientCommercialSnapshot: {
      findMany: vi.fn().mockResolvedValue([]),
      count: vi.fn().mockResolvedValue(0),
    },
    employeeDeployment: { findMany: vi.fn().mockResolvedValue([]) },
    payslip: { findMany: vi.fn().mockResolvedValue([]) },
    $transaction: vi.fn((fn: unknown) =>
      typeof fn === 'function'
        ? (fn as (tx: unknown) => unknown)(db)
        : Promise.all(fn as unknown[]),
    ),
  };
  const revisions = {
    inForce: vi.fn().mockResolvedValue(null),
    syncToday: vi.fn().mockResolvedValue(undefined),
    setNow: vi.fn().mockResolvedValue(undefined),
    partsOf: vi.fn(),
  };
  const minimums = {
    forMonth: vi
      .fn()
      .mockResolvedValue({ standing: NO_MIN, effective: NO_MIN }),
  };
  const siteBilling = { ratesForMonth: vi.fn().mockResolvedValue(new Map()) };
  const service = new ClientCommercialService(
    db as unknown as PrismaService,
    revisions as unknown as FeeRevisionsService,
    minimums as unknown as ClientBillingMinimumService,
    siteBilling as unknown as ClientSiteBillingService,
  );
  return { db, revisions, minimums, siteBilling, service };
}

beforeEach(() => {
  vi.clearAllMocks();
  billed();
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-12-06T10:00:00Z'));
});
afterEach(() => {
  vi.useRealTimers();
});

describe('ClientCommercialService.get', () => {
  it('is a 404 out of scope and never reads the revisions', async () => {
    const { db, revisions, service } = setup();
    db.client.findFirst.mockResolvedValue(null);
    await expect(service.get(MANAGER, CLIENT)).rejects.toBeInstanceOf(
      NotFoundException,
    );
    expect(db.client.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { AND: [{ id: CLIENT }, clientScope(MANAGER)] },
      }),
    );
    expect(revisions.inForce).not.toHaveBeenCalled();
  });

  it('answers from the revision in force today when there is one', async () => {
    const { revisions, service } = setup();
    revisions.inForce.mockResolvedValue({
      revisionId: 'r1',
      terms: terms({ feePaise: 900000 }),
    });
    const out = await service.get(MANAGER, CLIENT);
    expect(revisions.inForce).toHaveBeenCalledWith(CLIENT, '2026-12-06');
    expect(out).toMatchObject({ feePaise: 900000, version: 3 });
  });

  it.each([null, { revisionId: null, terms: terms({ feePaise: 1 }) }])(
    'answers from the live row when no dated revision applies (%j)',
    async (inForce) => {
      const { revisions, service } = setup();
      revisions.inForce.mockResolvedValue(inForce);
      expect((await service.get(MANAGER, CLIENT)).feePaise).toBe(500000);
    },
  );

  it('reports version 0 when no snapshot exists', async () => {
    const { db, service } = setup();
    db.client.findFirst.mockResolvedValue({
      ...row(terms()),
      commercialSnapshots: [],
    });
    expect((await service.get(MANAGER, CLIENT)).version).toBe(0);
  });

  it('answers the client terms and, apart, the ones billing uses (T-2507)', async () => {
    const { db, service } = setup();
    billed(
      { feePaise: 4500000 },
      { agreement: { id: 'a1', title: 'Deepa MSA' } },
    );
    const out = await service.get(MANAGER, CLIENT);
    expect(out.feePaise).toBe(500000);
    expect(out.billing).toMatchObject({
      feePaise: 4500000,
      agreement: { id: 'a1', title: 'Deepa MSA' },
    });
    expect(billingTermsFor).toHaveBeenCalledWith(db, [CLIENT], '2026-12-06');
  });
});

describe('ClientCommercialService.set', () => {
  const dto = (over: Partial<SetClientCommercialDto> = {}) =>
    ({ model: 'FLAT', feePaise: 600000, ...over }) as SetClientCommercialDto;

  it('rejects invalid terms before the client is read', async () => {
    const { db, revisions, service } = setup();
    await expect(
      service.set(MANAGER, CLIENT, dto({ feePaise: 0 })),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(db.client.findFirst).not.toHaveBeenCalled();
    expect(revisions.syncToday).not.toHaveBeenCalled();
  });

  it('is a 404 for an archived client and does not sync', async () => {
    const { db, revisions, service } = setup();
    db.client.findFirst.mockResolvedValue(null);
    await expect(service.set(MANAGER, CLIENT, dto())).rejects.toBeInstanceOf(
      NotFoundException,
    );
    expect(db.client.findFirst).toHaveBeenCalledWith({
      where: {
        AND: [{ id: CLIENT }, { archivedAt: null }, clientScope(MANAGER)],
      },
      select: { id: true },
    });
    expect(revisions.syncToday).not.toHaveBeenCalled();
  });

  it('syncs today before the lock', async () => {
    const { db, revisions, service } = setup();
    db.client.findUniqueOrThrow.mockResolvedValue(
      row(terms({ feePaise: 600000 })),
    );
    await service.set(MANAGER, CLIENT, dto());
    expect(revisions.syncToday).toHaveBeenCalledWith(CLIENT);
    expect(revisions.syncToday.mock.invocationCallOrder[0]).toBeLessThan(
      db.$transaction.mock.invocationCallOrder[0],
    );
  });

  it('is a no-op when the saved terms equal the new ones, but still answers', async () => {
    const { db, revisions, service } = setup();
    db.client.findUniqueOrThrow.mockResolvedValue(
      row(terms({ feePaise: 600000 })),
    );
    const out = await service.set(MANAGER, CLIENT, dto());
    expect(revisions.setNow).not.toHaveBeenCalled();
    expect(writeCommercialEdits).not.toHaveBeenCalled();
    expect(out.version).toBe(3);
  });

  it('writes the revision and the edit rows of only the fields that changed', async () => {
    const { db, revisions, service } = setup();
    db.client.findUniqueOrThrow
      .mockResolvedValueOnce(row(terms({ feePaise: 500000 })))
      .mockResolvedValueOnce(row(terms({ feePaise: 600000 })));
    await service.set(MANAGER, CLIENT, dto());
    expect(revisions.setNow).toHaveBeenCalledWith(
      db,
      CLIENT,
      terms({ feePaise: 600000 }),
      MANAGER,
    );
    expect(writeCommercialEdits).toHaveBeenCalledWith(db, {
      clientId: CLIENT,
      rows: [{ field: 'feePaise', fromValue: '500000', toValue: '600000' }],
      reason: null,
      changedById: MANAGER.id,
    });
  });

  it('logs changed slabs, so the client goes back to pending (T-2507, D-2171)', async () => {
    const { db, service } = setup();
    const slabs = (basisPoints: number) => [
      { upToCtcPaise: null, flatPaise: null, basisPoints },
    ];
    const slabRow = (basisPoints: number) => ({
      ...row(terms({ model: 'SLAB', feePaise: null })),
      feeRules: slabs(basisPoints),
    });
    db.client.findUniqueOrThrow
      .mockResolvedValueOnce(slabRow(800))
      .mockResolvedValueOnce(slabRow(200));
    await service.set(
      MANAGER,
      CLIENT,
      dto({ model: 'SLAB', feePaise: undefined, slabs: slabs(200) }),
    );
    expect(writeCommercialEdits).toHaveBeenCalledWith(
      db,
      expect.objectContaining({
        rows: [
          {
            field: 'feeRules',
            fromValue:
              '[{"basisPoints":800,"flatPaise":null,"upToCtcPaise":null}]',
            toValue:
              '[{"basisPoints":200,"flatPaise":null,"upToCtcPaise":null}]',
          },
        ],
      }),
    );
  });

  it.each([
    ['RECRUITMENT', 'PER_HEAD', /is a payroll staffing fee/],
    ['PAYROLL_STAFFING', 'FLAT', /is a recruitment fee/],
  ] as const)(
    'refuses on a %s client the model %s and writes nothing (T-2344a)',
    async (serviceType, model, message) => {
      const { db, revisions, service } = setup();
      db.client.findUniqueOrThrow.mockResolvedValue({
        ...row(terms()),
        serviceType,
      });
      await expect(
        service.set(MANAGER, CLIENT, dto({ model })),
      ).rejects.toThrow(message);
      expect(revisions.setNow).not.toHaveBeenCalled();
      expect(writeCommercialEdits).not.toHaveBeenCalled();
    },
  );

  it.each(['PER_HEAD', 'FLAT'] as const)(
    'takes %s on a client with both services',
    async (model) => {
      const { db, revisions, service } = setup();
      db.client.findUniqueOrThrow.mockResolvedValue({
        ...row(terms()),
        serviceType: 'BOTH',
      });
      await service.set(MANAGER, CLIENT, dto({ model }));
      expect(revisions.setNow).toHaveBeenCalledTimes(1);
    },
  );

  it('is a 404 and writes nothing when the client moved before the lock', async () => {
    const { db, revisions, service } = setup();
    db.client.findFirst
      .mockResolvedValueOnce({ id: CLIENT })
      .mockResolvedValueOnce(null);
    await expect(service.set(MANAGER, CLIENT, dto())).rejects.toBeInstanceOf(
      NotFoundException,
    );
    expect(revisions.setNow).not.toHaveBeenCalled();
  });
});

describe('ClientCommercialService.history', () => {
  it('is a 404 out of scope before any query', async () => {
    const { db, service } = setup();
    db.client.findFirst.mockResolvedValue(null);
    await expect(
      service.history(MANAGER, CLIENT, { page: 1, pageSize: 10 } as never),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(db.clientCommercialSnapshot.findMany).not.toHaveBeenCalled();
  });

  it('pages newest first with the same where and maps slabs and ISO dates', async () => {
    const { db, service } = setup();
    db.clientCommercialSnapshot.findMany.mockResolvedValue([
      {
        id: 's1',
        version: 4,
        model: 'SLAB',
        feePaise: null,
        feeBasisPoints: null,
        minFeePaise: null,
        feeBase: null,
        feeRules: [{ fromPaise: 0, toPaise: null, feeBasisPoints: 500 }],
        createdAt: new Date('2026-12-01T05:00:00Z'),
        changedBy: { id: MANAGER.id, name: 'Deepa' },
      },
    ]);
    db.clientCommercialSnapshot.count.mockResolvedValue(31);
    const out = await service.history(MANAGER, CLIENT, {
      page: 3,
      pageSize: 10,
    } as never);
    expect(db.clientCommercialSnapshot.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { clientId: CLIENT },
        orderBy: { version: 'desc' },
        skip: 20,
        take: 10,
      }),
    );
    expect(db.clientCommercialSnapshot.count).toHaveBeenCalledWith({
      where: { clientId: CLIENT },
    });
    expect(out).toMatchObject({ total: 31, page: 3, pageSize: 10 });
    expect(out.items[0]).toMatchObject({
      version: 4,
      slabs: [{ fromPaise: 0, toPaise: null, feeBasisPoints: 500 }],
      milestones: [],
      createdAt: '2026-12-01T05:00:00.000Z',
      changedBy: { id: MANAGER.id, name: 'Deepa' },
    });
  });
});

describe('ClientCommercialService.quote', () => {
  const PERCENT = {
    model: 'PERCENT_OF_CTC',
    feePaise: null,
    feeBasisPoints: 833,
  } as const;

  it.each([
    ['annual CTC', null, 9996000],
    ['monthly CTC', 'MONTHLY_CTC', 833000],
    ['take-home, the amount given', 'TAKE_HOME', 9996000],
  ] as const)(
    'takes the percentage of the %s, as the invoice does (T-2507)',
    async (_name, feeCtcBasis, feePaise) => {
      const { service } = setup();
      billed(PERCENT, { feeCtcBasis });
      const out = await service.quote(MANAGER, CLIENT, 120000000);
      expect(out.feePaise).toBe(feePaise);
    },
  );

  it('prices with the agreement when one prices the client', async () => {
    const { service } = setup();
    billed(
      { feePaise: 350000 },
      { agreement: { id: 'a', title: 'Deepa MSA' } },
    );
    expect((await service.quote(MANAGER, CLIENT, 120000000)).feePaise).toBe(
      350000,
    );
  });

  it('is a 400 asking for the fee when the terms cannot price the CTC', async () => {
    const { service } = setup();
    billed({ feePaise: null });
    await expect(service.quote(MANAGER, CLIENT, 0)).rejects.toThrow(
      'These terms cannot price this CTC. Set the fee first.',
    );
  });

  it('is a 404 out of scope', async () => {
    const { db, service } = setup();
    db.client.findFirst.mockResolvedValue(null);
    await expect(service.quote(MANAGER, CLIENT, 1)).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });
});

describe('ClientCommercialService.staffingQuote', () => {
  interface Dep {
    userId: string;
    clientId?: string;
    site?: string;
    startsOn: string;
    endsOn?: string | null;
    status?: string;
  }
  interface Slip {
    userId: string;
    grossPaise?: number;
    earningsPaise?: number;
    unpaidLeavePaise?: number;
    employerContributionsPaise?: number;
  }
  const dep = ({ startsOn, endsOn, ...d }: Dep) => ({
    clientId: CLIENT,
    site: 'Pune',
    status: 'ACTIVE',
    updatedAt: new Date('2026-11-01T00:00:00Z'),
    changes: [],
    ...d,
    startsOn: new Date(`${startsOn}T00:00:00Z`),
    endsOn: endsOn ? new Date(`${endsOn}T00:00:00Z`) : null,
  });
  const slip = (s: Slip) => ({
    grossPaise: 100000,
    earningsPaise: 0,
    unpaidLeavePaise: 0,
    employerContributionsPaise: 0,
    ...s,
  });

  function quoteSetup(opts: {
    deps: Dep[];
    slips?: Slip[];
    model?: CommercialTerms;
    parts?: {
      from: string;
      days: number;
      terms: CommercialTerms;
      revisionId: string | null;
    }[];
    month?: string;
  }) {
    const ctx = setup();
    const model = opts.model ?? MARKUP;
    const monthFirst = `${opts.month ?? '2026-12'}-01`;
    ctx.revisions.partsOf.mockResolvedValue({
      first: {
        revisionId: 'r1',
        effectiveFrom: '2026-01-01',
        effectiveTo: null,
        terms: model,
        decidedById: 'u',
      },
      parts: opts.parts ?? [
        { from: monthFirst, days: 31, terms: model, revisionId: 'r1' },
      ],
      modelChanges: false,
    });
    const people = [...new Set(opts.deps.map((d) => d.userId))].sort();
    ctx.db.employeeDeployment.findMany.mockImplementation(
      async (args: { where: { userId: { gt?: string; in?: string[] } } }) => {
        if ('gt' in args.where.userId) {
          return args.where.userId.gt === ''
            ? people.map((userId) => ({ userId }))
            : [];
        }
        return opts.deps
          .filter((d) => args.where.userId.in?.includes(d.userId))
          .map(dep);
      },
    );
    ctx.db.payslip.findMany.mockResolvedValue((opts.slips ?? []).map(slip));
    return ctx;
  }

  const FULL = (userId: string, site = 'Pune'): Dep => ({
    userId,
    site,
    startsOn: '2026-01-01',
  });

  it('is a 404 out of scope before the revisions are read', async () => {
    const { db, revisions, service } = setup();
    db.client.findFirst.mockResolvedValue(null);
    await expect(
      service.staffingQuote(MANAGER, CLIENT, '2026-12'),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(revisions.partsOf).not.toHaveBeenCalled();
  });

  it('is a 400 when no terms were in force in the month', async () => {
    const { revisions, db, service } = setup();
    revisions.partsOf.mockResolvedValue(null);
    await expect(
      service.staffingQuote(MANAGER, CLIENT, '2026-12'),
    ).rejects.toThrow('No fee terms were in force in that month.');
    expect(db.employeeDeployment.findMany).not.toHaveBeenCalled();
  });

  it('is a 400 when a part is not a staffing model', async () => {
    const { service, db } = quoteSetup({ deps: [], model: terms() });
    await expect(
      service.staffingQuote(MANAGER, CLIENT, '2026-12'),
    ).rejects.toThrow('Set a payroll staffing fee model first.');
    expect(db.employeeDeployment.findMany).not.toHaveBeenCalled();
  });

  it('refuses a month cut by a fee model change', async () => {
    const { service, revisions } = quoteSetup({ deps: [] });
    const found = await revisions.partsOf();
    revisions.partsOf.mockResolvedValue({ ...found, modelChanges: true });
    await expect(
      service.staffingQuote(MANAGER, CLIENT, '2026-12'),
    ).rejects.toThrow(MODEL_CHANGE_IN_MONTH);
  });

  it('pages people 200 at a time with a cursor and stops on an empty page', async () => {
    const { service, db } = quoteSetup({
      deps: [FULL('u1')],
      slips: [{ userId: 'u1' }],
    });
    await service.staffingQuote(MANAGER, CLIENT, '2026-12');
    const calls = db.employeeDeployment.findMany.mock.calls.map((c) => c[0]);
    expect(calls[0]).toMatchObject({
      where: {
        clientId: CLIENT,
        userId: { gt: '' },
        startsOn: { lte: new Date('2026-12-31T00:00:00Z') },
        OR: [
          { endsOn: null },
          { endsOn: { gte: new Date('2026-12-01T00:00:00Z') } },
        ],
      },
      distinct: ['userId'],
      take: 200,
    });
    expect(calls[2].where.userId).toEqual({ gt: 'u1' });
    expect(calls).toHaveLength(3);
  });

  it.each([
    ['2026-12', '2027-01-01T00:00:00+05:30'],
    ['2028-02', '2028-03-01T00:00:00+05:30'],
  ])(
    'reads the status log up to the first instant of the next India month (%s)',
    async (month, end) => {
      const { service, db } = quoteSetup({ deps: [FULL('u1')], month });
      await service.staffingQuote(MANAGER, CLIENT, month);
      const rowsCall = db.employeeDeployment.findMany.mock.calls[1][0];
      expect(rowsCall.select.changes.where).toEqual({
        createdAt: { lt: new Date(end) },
      });
    },
  );

  it('rounds each payslip share to whole paise by days at this client', async () => {
    const { service } = quoteSetup({
      deps: [
        { userId: 'u1', startsOn: '2026-12-17' },
        {
          userId: 'u1',
          clientId: OTHER_CLIENT,
          startsOn: '2026-01-01',
          endsOn: '2026-12-16',
        },
      ],
      slips: [
        {
          userId: 'u1',
          grossPaise: 100000,
          earningsPaise: 20000,
          unpaidLeavePaise: 5000,
          employerContributionsPaise: 12000,
        },
      ],
    });
    const out = await service.staffingQuote(MANAGER, CLIENT, '2026-12');
    expect(out.grossPaise).toBe(55645);
    expect(out.employerContributionsPaise).toBe(5806);
    expect(Number.isInteger(out.grossPaise)).toBe(true);
    expect(out.headcount).toBe(1);
    expect(out.payslipCount).toBe(1);
    expect(out.headcountEquivalent).toBe(0.48);
    expect(out.feePaise).toBe(
      staffingFee(MARKUP, 1, {
        grossPaise: 55645,
        employerContributionsPaise: 5806,
      })?.feePaise,
    );
    expect(out.totalPaise).toBe(out.feePaise);
  });

  it('reads payslips of the month for archived-excluded people on this page only', async () => {
    const { service, db } = quoteSetup({ deps: [FULL('u1'), FULL('u2')] });
    await service.staffingQuote(MANAGER, CLIENT, '2026-12');
    expect(db.payslip.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          userId: { in: ['u1', 'u2'] },
          month: new Date('2026-12-01T00:00:00Z'),
          archivedAt: null,
        },
        take: 2000,
      }),
    );
  });

  it('counts no days for a person whose deployment ended before the month', async () => {
    const { service } = quoteSetup({
      deps: [{ userId: 'u1', startsOn: '2026-01-01', endsOn: '2026-11-30' }],
      slips: [{ userId: 'u1' }],
    });
    const out = await service.staffingQuote(MANAGER, CLIENT, '2026-12');
    expect(out).toMatchObject({
      headcount: 0,
      payslipCount: 0,
      grossPaise: 0,
      feePaise: 0,
    });
  });

  it('PER_HEAD prices a person as one head pro-rated by days', async () => {
    const { service } = quoteSetup({
      model: PER_HEAD,
      deps: [
        { userId: 'u1', startsOn: '2026-12-17' },
        {
          userId: 'u1',
          clientId: OTHER_CLIENT,
          startsOn: '2026-01-01',
          endsOn: '2026-12-16',
        },
      ],
    });
    const out = await service.staffingQuote(MANAGER, CLIENT, '2026-12');
    expect(out.feePaise).toBe(1451613);
    expect(out.totalPaise).toBe(1451613);
  });

  it('headcountEquivalent is person-days over month days to 2 decimals and the minimum uses it rounded', async () => {
    const { service, minimums } = quoteSetup({
      model: PER_HEAD,
      deps: [FULL('u1'), { userId: 'u2', startsOn: '2026-12-18' }],
    });
    const eff = { minMonthlyPaise: null, minHeadcount: 3, retainerPaise: null };
    minimums.forMonth.mockResolvedValue({ standing: eff, effective: eff });
    const out = await service.staffingQuote(MANAGER, CLIENT, '2026-12');
    expect(out.headcountEquivalent).toBe(1.45);
    expect(out.headcount).toBe(2);
    // round(1.45) = 1 head against a commitment of 3: two heads short.
    expect(out.commitmentHeads).toBe(2);
    expect(out.commitmentPaise).toBe(6000000);
  });

  it('adds the commitment and the monthly top-up to the quote total', async () => {
    const { service, minimums } = quoteSetup({
      model: PER_HEAD,
      deps: [
        { userId: 'u1', startsOn: '2026-12-17' },
        {
          userId: 'u1',
          clientId: OTHER_CLIENT,
          startsOn: '2026-01-01',
          endsOn: '2026-12-16',
        },
      ],
    });
    const eff = {
      minMonthlyPaise: 8000000,
      minHeadcount: 1,
      retainerPaise: null,
    };
    minimums.forMonth.mockResolvedValue({ standing: eff, effective: eff });
    const out = await service.staffingQuote(MANAGER, CLIENT, '2026-12');
    expect(out).toMatchObject({
      feePaise: 1451613,
      commitmentHeads: 1,
      commitmentPaise: 3000000,
      minimumTopUpPaise: 3548387,
      minMonthlyPaise: 8000000,
      minHeadcount: 1,
      totalPaise: 8000000,
    });
  });

  it('warns when the saved minimum does not suit the model', async () => {
    const { service, minimums } = quoteSetup({ deps: [FULL('u1')] });
    const standing = {
      minMonthlyPaise: null,
      minHeadcount: 2,
      retainerPaise: null,
    };
    minimums.forMonth.mockResolvedValue({ standing, effective: NO_MIN });
    const out = await service.staffingQuote(MANAGER, CLIENT, '2026-12');
    expect(out.minimumWarning).toMatch(/^The saved minimum is not applied/);
  });

  it('is a 400 when the fee model cannot price the month', async () => {
    const { service } = quoteSetup({
      model: terms({ model: 'PER_HEAD', feePaise: null }),
      deps: [FULL('u1')],
    });
    await expect(
      service.staffingQuote(MANAGER, CLIENT, '2026-12'),
    ).rejects.toThrow('These terms cannot price this month.');
  });

  it('is a 400 when the minimum commitment overflows a 32-bit invoice line', async () => {
    const { service, minimums } = quoteSetup({
      model: PER_HEAD,
      deps: [FULL('u1')],
    });
    const eff = {
      minMonthlyPaise: null,
      minHeadcount: 1000,
      retainerPaise: null,
    };
    minimums.forMonth.mockResolvedValue({ standing: eff, effective: eff });
    await expect(
      service.staffingQuote(MANAGER, CLIENT, '2026-12'),
    ).rejects.toThrow('These terms cannot price this month.');
  });

  describe('sites with their own rate', () => {
    const north: SiteRate = { ratePaise: null, rateBasisPoints: 2000 };
    const costs = { grossPaise: 100000, employerContributionsPaise: 0 };

    it('prices own-rate sites apart from the contract sites and lists them sorted', async () => {
      const { service, siteBilling } = quoteSetup({
        deps: [FULL('u1', 'North'), FULL('u2', 'South')],
        slips: [{ userId: 'u1' }, { userId: 'u2' }],
      });
      siteBilling.ratesForMonth.mockResolvedValue(new Map([['north', north]]));
      const out = await service.staffingQuote(MANAGER, CLIENT, '2026-12');
      const rate20 = staffingFee({ ...MARKUP, feeBasisPoints: 2000 }, 1, costs);
      const rate10 = staffingFee(MARKUP, 1, costs);
      expect(out.feePaise).toBe(
        (rate20?.feePaise ?? 0) + (rate10?.feePaise ?? 0),
      );
      expect(out.feePaise).toBe(20000 + 10000);
      expect(out.siteRates).toEqual([
        { site: 'North', ratePaise: null, rateBasisPoints: 2000 },
      ]);
      expect(siteBilling.ratesForMonth).toHaveBeenCalledWith(CLIENT, '2026-12');
    });

    it('prices no contract group when every person is on an own-rate site', async () => {
      const { service, siteBilling } = quoteSetup({
        deps: [FULL('u1', 'North')],
        slips: [{ userId: 'u1' }],
      });
      siteBilling.ratesForMonth.mockResolvedValue(new Map([['north', north]]));
      const out = await service.staffingQuote(MANAGER, CLIENT, '2026-12');
      expect(out.feePaise).toBe(20000);
    });

    it('takes the site with the most days, a tie going to the later deployment', async () => {
      const { service, siteBilling } = quoteSetup({
        deps: [
          {
            userId: 'u1',
            site: 'Alpha',
            startsOn: '2026-12-01',
            endsOn: '2026-12-10',
          },
          {
            userId: 'u1',
            site: 'Beta',
            startsOn: '2026-12-11',
            endsOn: '2026-12-20',
          },
        ],
      });
      siteBilling.ratesForMonth.mockResolvedValue(
        new Map([
          ['beta', north],
          ['alpha', north],
        ]),
      );
      const out = await service.staffingQuote(MANAGER, CLIENT, '2026-12');
      expect(out.siteRates.map((s) => s.site)).toEqual(['Beta']);
    });

    it('names a blank site "No site"', async () => {
      const { service, siteBilling } = quoteSetup({
        deps: [FULL('u1', '   ')],
      });
      siteBilling.ratesForMonth.mockResolvedValue(
        new Map([['no site', north]]),
      );
      const out = await service.staffingQuote(MANAGER, CLIENT, '2026-12');
      expect(out.siteRates.map((s) => s.site)).toEqual(['No site']);
    });

    it('ignores a deployment at another client when choosing the site', async () => {
      const { service, siteBilling } = quoteSetup({
        deps: [
          { userId: 'u1', site: 'Here', startsOn: '2026-12-17' },
          {
            userId: 'u1',
            clientId: OTHER_CLIENT,
            site: 'Elsewhere',
            startsOn: '2026-01-01',
            endsOn: '2026-12-16',
          },
        ],
      });
      siteBilling.ratesForMonth.mockResolvedValue(
        new Map([
          ['here', north],
          ['elsewhere', north],
        ]),
      );
      const out = await service.staffingQuote(MANAGER, CLIENT, '2026-12');
      expect(out.siteRates.map((s) => s.site)).toEqual(['Here']);
    });
  });

  describe('more site and part cases (r2-06)', () => {
    const north: SiteRate = { ratePaise: null, rateBasisPoints: 2000 };
    const northPerHead: SiteRate = {
      ratePaise: 2000000,
      rateBasisPoints: null,
    };
    const perHeadParts = (model: CommercialTerms) => [
      { from: '2026-12-01', days: 15, terms: model, revisionId: 'r1' },
      { from: '2026-12-16', days: 16, terms: model, revisionId: 'r1' },
    ];

    it('lists two own-rate sites sorted case-insensitively whatever the people order', async () => {
      const { service, siteBilling } = quoteSetup({
        deps: [FULL('u1', 'bravo'), FULL('u2', 'Alpha')],
        slips: [{ userId: 'u1' }, { userId: 'u2' }],
      });
      siteBilling.ratesForMonth.mockResolvedValue(
        new Map([
          ['bravo', north],
          ['alpha', north],
        ]),
      );
      const out = await service.staffingQuote(MANAGER, CLIENT, '2026-12');
      expect(out.siteRates.map((s) => s.site)).toEqual(['Alpha', 'bravo']);
    });

    it.each([
      ['alpha', 'Alpha'],
      ['Alpha', 'alpha'],
      ['pune  plant', 'Pune Plant'],
    ])(
      'names a site spelled two ways by the smaller spelling (%s and %s)',
      async (a, b) => {
        const { service, siteBilling } = quoteSetup({
          deps: [FULL('u1', a), FULL('u2', b)],
        });
        siteBilling.ratesForMonth.mockResolvedValue(
          new Map([
            ['alpha', north],
            ['pune plant', north],
          ]),
        );
        const out = await service.staffingQuote(MANAGER, CLIENT, '2026-12');
        expect(out.siteRates).toHaveLength(1);
        expect(out.siteRates[0]?.site).toBe([a, b].sort()[0]);
      },
    );

    it('sums the costs of two people on one own-rate site and adds nothing for one with no payslip', async () => {
      const { service, siteBilling } = quoteSetup({
        parts: perHeadParts(MARKUP),
        deps: [FULL('u1', 'North'), FULL('u2', 'North'), FULL('u3', 'North')],
        slips: [
          { userId: 'u1', grossPaise: 30000 },
          { userId: 'u2', grossPaise: 20000 },
        ],
      });
      siteBilling.ratesForMonth.mockResolvedValue(new Map([['north', north]]));
      const out = await service.staffingQuote(MANAGER, CLIENT, '2026-12');
      expect(out.headcount).toBe(3);
      expect(out.payslipCount).toBe(2);
      expect(out.grossPaise).toBe(50000);
      // 20% of 50000 on both stretches, the two stretches add back to the month.
      expect(out.feePaise).toBe(10000);
      expect(out.totalPaise).toBe(10000);
    });

    it('prices each stretch of a PER_HEAD month on the person-days in it, rounding half a paisa up', async () => {
      const model = terms({ model: 'PER_HEAD', feePaise: 1000008 });
      const { service } = quoteSetup({
        model,
        parts: perHeadParts(model),
        deps: [FULL('u1'), { userId: 'u2', startsOn: '2026-12-31' }],
      });
      const out = await service.staffingQuote(MANAGER, CLIENT, '2026-12');
      // Person-days: 15 in the first stretch, 16 + 1 in the second.
      const first = Math.round((1000008 * 15) / 15);
      const second = Math.round((1000008 * 17) / 16);
      expect(second).toBe(1062509);
      expect(out.feePaise).toBe(Math.round((first * 15 + second * 16) / 31));
      expect(out.feePaise).toBe(1032267);
    });

    it('splits the person-days per stretch between a contract group and an own-rate site', async () => {
      const model = terms({ model: 'PER_HEAD', feePaise: 3000000 });
      const { service, siteBilling } = quoteSetup({
        model,
        parts: perHeadParts(model),
        deps: [
          FULL('u1', 'North'),
          { userId: 'u2', site: 'South', startsOn: '2026-12-11' },
        ],
      });
      siteBilling.ratesForMonth.mockResolvedValue(
        new Map([['north', northPerHead]]),
      );
      const out = await service.staffingQuote(MANAGER, CLIENT, '2026-12');
      // North: 2,000,000 whole month. South (contract rate): 5 of 15 days, then 16 of 16.
      const south = Math.round((1000000 * 15 + 3000000 * 16) / 31);
      expect(south).toBe(2032258);
      expect(out.feePaise).toBe(2000000 + south);
      expect(out.siteRates).toEqual([
        { site: 'North', ratePaise: 2000000, rateBasisPoints: null },
      ]);
    });

    it('is a 400 when an own-rate site cannot be priced, even if the contract group can', async () => {
      const { service, siteBilling } = quoteSetup({
        deps: [FULL('u1', 'North'), FULL('u2', 'South')],
        slips: [{ userId: 'u1' }, { userId: 'u2' }],
      });
      siteBilling.ratesForMonth.mockResolvedValue(
        new Map([['north', { ratePaise: null, rateBasisPoints: 1e12 }]]),
      );
      await expect(
        service.staffingQuote(MANAGER, CLIENT, '2026-12'),
      ).rejects.toThrow('These terms cannot price this month.');
    });

    it('is a 400 when the only group cannot be priced', async () => {
      const { service, siteBilling } = quoteSetup({
        deps: [FULL('u1', 'North')],
        slips: [{ userId: 'u1' }],
      });
      siteBilling.ratesForMonth.mockResolvedValue(
        new Map([['north', { ratePaise: null, rateBasisPoints: 1e12 }]]),
      );
      await expect(
        service.staffingQuote(MANAGER, CLIENT, '2026-12'),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it('ignores a payslip of someone who is not deployed here this month', async () => {
      const { service } = quoteSetup({
        deps: [FULL('u1')],
        slips: [{ userId: 'u1', grossPaise: 40000 }, { userId: 'ghost' }],
      });
      const out = await service.staffingQuote(MANAGER, CLIENT, '2026-12');
      expect(out.payslipCount).toBe(1);
      expect(out.grossPaise).toBe(40000);
    });

    it('asks the billing minimum for this client and month and keeps the quote when none is set', async () => {
      const { service, minimums } = quoteSetup({
        deps: [FULL('u1')],
        slips: [{ userId: 'u1' }],
      });
      const out = await service.staffingQuote(MANAGER, CLIENT, '2026-12');
      expect(minimums.forMonth).toHaveBeenCalledWith(CLIENT, '2026-12');
      expect(out).toMatchObject({
        commitmentPaise: 0,
        minimumTopUpPaise: 0,
        totalPaise: out.feePaise,
        siteRates: [],
      });
    });

    it('reads no deployment or payslip for a client out of scope', async () => {
      const { db, service } = setup();
      db.client.findFirst.mockResolvedValue(null);
      await expect(
        service.staffingQuote(MANAGER, CLIENT, '2026-12'),
      ).rejects.toThrow('This client was not found.');
      expect(db.employeeDeployment.findMany).not.toHaveBeenCalled();
      expect(db.payslip.findMany).not.toHaveBeenCalled();
    });
  });

  describe('revision, rounding and date cases (r2-06 round 2)', () => {
    it('answers the revision id and start of the stretch in force on the last day of a month cut mid-way', async () => {
      const early = terms({ model: 'PER_HEAD', feePaise: 3100000 });
      const late = terms({ model: 'PER_HEAD', feePaise: 6200000 });
      const { service, revisions } = quoteSetup({
        model: late,
        parts: [
          { from: '2026-12-01', days: 15, terms: early, revisionId: 'r1' },
          { from: '2026-12-16', days: 16, terms: late, revisionId: 'r2' },
        ],
        deps: [FULL('u1')],
      });
      revisions.partsOf.mockResolvedValue({
        first: {
          revisionId: 'r2',
          effectiveFrom: '2026-12-16',
          effectiveTo: null,
          terms: late,
          decidedById: 'u',
        },
        parts: [
          { from: '2026-12-01', days: 15, terms: early, revisionId: 'r1' },
          { from: '2026-12-16', days: 16, terms: late, revisionId: 'r2' },
        ],
        modelChanges: false,
      });
      const out = await service.staffingQuote(MANAGER, CLIENT, '2026-12');
      expect(revisions.partsOf).toHaveBeenCalledWith(CLIENT, '2026-12');
      expect(out).toMatchObject({
        revisionId: 'r2',
        effectiveFrom: '2026-12-16',
      });
    });

    it('splits the person-days of a cut month by each stretch own calendar range', async () => {
      const early = terms({ model: 'PER_HEAD', feePaise: 3100000 });
      const late = terms({ model: 'PER_HEAD', feePaise: 6200000 });
      // One person deployed here from 10 Dec only: 6 days in the early stretch (10-15), 16 in the late (16-31).
      const { service } = quoteSetup({
        model: early,
        parts: [
          { from: '2026-12-01', days: 15, terms: early, revisionId: 'r1' },
          { from: '2026-12-16', days: 16, terms: late, revisionId: 'r2' },
        ],
        deps: [{ userId: 'u1', startsOn: '2026-12-10' }],
      });
      const out = await service.staffingQuote(MANAGER, CLIENT, '2026-12');
      // Each stretch: its rate pro-rated by the days worked in it (6 of 15, 16 of 16), then by its days of the 31-day month.
      expect(out.feePaise).toBe(
        Math.round((Math.round((3100000 * 6) / 15) * 15) / 31) +
          Math.round((Math.round((6200000 * 16) / 16) * 16) / 31),
      );
      expect(out.feePaise).toBe(3800000);
      expect(Number.isInteger(out.feePaise)).toBe(true);
    });

    it('rounds a half paisa of gross and of employer contributions up, per payslip, and never yields NaN', async () => {
      // One day here (1 Dec) and one day at another client (2 Dec): this client carries 1 of 2 days.
      const { service } = quoteSetup({
        deps: [
          { userId: 'u1', startsOn: '2026-12-01', endsOn: '2026-12-01' },
          {
            userId: 'u1',
            clientId: OTHER_CLIENT,
            startsOn: '2026-12-02',
            endsOn: '2026-12-02',
          },
        ],
        slips: [
          {
            userId: 'u1',
            grossPaise: 100001,
            earningsPaise: 0,
            unpaidLeavePaise: 2,
            employerContributionsPaise: 1,
          },
        ],
      });
      const out = await service.staffingQuote(MANAGER, CLIENT, '2026-12');
      // (100001 + 0 - 2) * 1 / 2 = 49999.5 and 1 * 1 / 2 = 0.5 both round half up.
      expect(out.grossPaise).toBe(50000);
      expect(out.employerContributionsPaise).toBe(1);
      expect(Number.isNaN(out.totalPaise)).toBe(false);
      expect(Number.isInteger(out.totalPaise)).toBe(true);
    });

    it('rounds a share down below the half paisa', async () => {
      const { service } = quoteSetup({
        deps: [
          { userId: 'u1', startsOn: '2026-12-01', endsOn: '2026-12-01' },
          {
            userId: 'u1',
            clientId: OTHER_CLIENT,
            startsOn: '2026-12-02',
            endsOn: '2026-12-03',
          },
        ],
        slips: [
          {
            userId: 'u1',
            grossPaise: 100001,
            earningsPaise: 0,
            unpaidLeavePaise: 1,
            employerContributionsPaise: 1,
          },
        ],
      });
      const out = await service.staffingQuote(MANAGER, CLIENT, '2026-12');
      // 100000 * 1 / 3 = 33333.33 -> 33333; 1 * 1 / 3 = 0.33 -> 0.
      expect(out.grossPaise).toBe(33333);
      expect(out.employerContributionsPaise).toBe(0);
    });

    it('is a 400 with the generic message when no one is deployed and the terms cannot price a month', async () => {
      const { service } = quoteSetup({
        deps: [],
        model: terms({ model: 'PER_HEAD', feePaise: null }),
      });
      await expect(
        service.staffingQuote(MANAGER, CLIENT, '2026-12'),
      ).rejects.toThrow('These terms cannot price this month.');
    });
  });

  it('prices a month split by a revision on each stretch', async () => {
    const early = terms({ model: 'PER_HEAD', feePaise: 3100000 });
    const late = terms({ model: 'PER_HEAD', feePaise: 6200000 });
    const { service } = quoteSetup({
      model: early,
      parts: [
        { from: '2026-12-01', days: 15, terms: early, revisionId: 'r1' },
        { from: '2026-12-16', days: 16, terms: late, revisionId: 'r2' },
      ],
      deps: [FULL('u1')],
    });
    const out = await service.staffingQuote(MANAGER, CLIENT, '2026-12');
    // 15 days at 31000.00 and 16 days at 62000.00 per head, over 31 days.
    expect(out.feePaise).toBe(Math.round((3100000 * 15 + 6200000 * 16) / 31));
    expect(Number.isInteger(out.feePaise)).toBe(true);
  });
});

describe('ClientCommercialService more cases (r2-06 round 2)', () => {
  const OWNER = { ...MANAGER, id: 'boss-1', role: 'BOSS' as const };
  const dto = (over: Partial<SetClientCommercialDto> = {}) =>
    ({ model: 'FLAT', feePaise: 600000, ...over }) as SetClientCommercialDto;

  it('an Owner of the agency is refused a write on an archived client with a 404 and no transaction', async () => {
    const { db, revisions, service } = setup();
    db.client.findFirst.mockResolvedValue(null);
    await expect(service.set(OWNER, CLIENT, dto())).rejects.toThrow(
      'This client was not found.',
    );
    expect(db.client.findFirst).toHaveBeenCalledWith({
      where: {
        AND: [{ id: CLIENT }, { archivedAt: null }, clientScope(OWNER)],
      },
      select: { id: true },
    });
    expect(db.$transaction).not.toHaveBeenCalled();
    expect(revisions.syncToday).not.toHaveBeenCalled();
    expect(revisions.setNow).not.toHaveBeenCalled();
  });

  it('still answers a read of the client with no archivedAt term in the where', async () => {
    const { db, service } = setup();
    await service.get(OWNER, CLIENT);
    expect(db.client.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { AND: [{ id: CLIENT }, clientScope(OWNER)] },
      }),
    );
  });

  it('writes the client row nowhere itself: unchanged terms leave no revision, no edit row and no second read of the client', async () => {
    const { db, revisions, service } = setup();
    db.client.findUniqueOrThrow.mockResolvedValue(
      row(terms({ feePaise: 600000 })),
    );
    await service.set(MANAGER, CLIENT, dto());
    expect(db.client.findUniqueOrThrow).toHaveBeenCalledTimes(1);
    expect(revisions.setNow).not.toHaveBeenCalled();
    expect(writeCommercialEdits).not.toHaveBeenCalled();
  });

  it.each([
    [
      'MILESTONE',
      [{ label: 'On joining', feePaise: 100000, afterDays: 0 }],
      [{ label: 'On joining', feePaise: 100000, afterDays: 0 }],
      [],
    ],
    ['PER_HEAD', null, [], []],
    ['FLAT', [{ fromPaise: 0 }], [], []],
  ] as const)(
    'history maps a %s row to the slabs and milestones of that model only',
    async (model, feeRules, milestones, slabs) => {
      const { db, service } = setup();
      db.clientCommercialSnapshot.findMany.mockResolvedValue([
        {
          id: 's1',
          version: 1,
          model,
          feePaise: 1,
          feeBasisPoints: null,
          minFeePaise: null,
          feeBase: null,
          feeRules,
          createdAt: new Date('2026-12-01T05:00:00Z'),
          changedBy: { id: MANAGER.id, name: 'Deepa' },
        },
      ]);
      const out = await service.history(MANAGER, CLIENT, {
        page: 1,
        pageSize: 10,
      } as never);
      expect(out.items[0]?.milestones).toEqual(milestones);
      expect(out.items[0]?.slabs).toEqual(slabs);
    },
  );

  it('history past the last page answers no items and the true total', async () => {
    const { db, service } = setup();
    db.clientCommercialSnapshot.count.mockResolvedValue(4);
    expect(
      await service.history(MANAGER, CLIENT, {
        page: 9,
        pageSize: 10,
      } as never),
    ).toEqual({ items: [], total: 4, page: 9, pageSize: 10 });
    expect(db.clientCommercialSnapshot.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ skip: 80, take: 10 }),
    );
  });

  it.each([
    ['2026-11-30T19:00:00Z', '2026-12-01'],
    ['2026-11-30T18:29:59Z', '2026-11-30'],
    ['2026-12-31T18:30:00Z', '2027-01-01'],
  ])(
    'quote asks for the terms of the India day (clock %s)',
    async (clock, day) => {
      vi.setSystemTime(new Date(clock));
      const { db, service } = setup();
      await service.quote(MANAGER, CLIENT, 100000000);
      expect(billingTermsFor).toHaveBeenCalledWith(db, [CLIENT], day);
    },
  );

  it('quote prices the CTC in whole paise for a percentage model', async () => {
    const { service } = setup();
    billed({ model: 'PERCENT_OF_CTC', feePaise: null, feeBasisPoints: 833 });
    // 100007 * 833 / 10000 = 8330.58 rounds to the nearest paisa.
    const out = await service.quote(MANAGER, CLIENT, 100007);
    expect(out.feePaise).toBe(8331);
    expect(out.instalments).toEqual([
      { label: 'On joining', afterDays: 0, amountPaise: 8331 },
    ]);
  });
});
