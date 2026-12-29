import { Logger } from '@nestjs/common';
import { MAX_INCENTIVE_PAISE, droppedIncentiveKeptPaise } from '@fa/shared';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { FeeRevisionsService } from '../clients/fee-revisions.service.js';
import { JOINED_JOINING } from '../common/joined-joining.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import {
  IncentiveRaiseService,
  creatorCovers,
  dropRaise,
  recipientOf,
} from './incentive-raise.service.js';
import type { ReplacementCaseStatus } from '../generated/prisma/enums.js';
import { DROPPED_BILLABLE_JOINING } from '../invoices/billable-page.js';
import {
  coveredByOriginal,
  DROP_DAY_OUTSIDE_NOTE,
  DROPPED_OUTSIDE_PERIOD_JOINING,
  DROPPED_PAYABLE_JOINING,
  PER_JOINING_RAISABLE,
  SLAB_RAISABLE,
} from './incentive-sync.js';

const AGENCY_ID = '00000000-0000-4000-8000-000000000001';

const tl = {
  agencyId: '00000000-0000-4000-8000-000000000001',
  id: 'tl',
  role: 'TL' as const,
  archivedAt: null,
  reportsToId: 'manager',
};
const recruiter = (
  over: Partial<{ role: 'RECRUITER' | 'TL'; archivedAt: Date | null }> = {},
) => ({
  agencyId: '00000000-0000-4000-8000-000000000001',
  id: 'rec',
  role: 'RECRUITER' as const,
  archivedAt: null,
  reportsToId: 'tl',
  reportsTo: tl,
  ...over,
});

describe('recipientOf', () => {
  it('is the submission owner for a Recruiter rule', () => {
    expect(recipientOf('RECRUITER', recruiter())?.id).toBe('rec');
  });

  it("is the owner's Team Lead for a TL rule", () => {
    expect(recipientOf('TL', recruiter())?.id).toBe('tl');
  });

  it('is nobody when the owner is not a Recruiter', () => {
    const owner = recruiter({ role: 'TL' });
    expect(recipientOf('RECRUITER', owner)).toBeNull();
    expect(recipientOf('TL', owner)).toBeNull();
  });

  it('is nobody for an archived person, or a Recruiter with no Team Lead', () => {
    expect(
      recipientOf('RECRUITER', recruiter({ archivedAt: new Date() })),
    ).toBeNull();
    expect(
      recipientOf('TL', {
        ...recruiter(),
        reportsTo: { ...tl, role: 'MANAGER' as never },
      }),
    ).toBeNull();
    expect(recipientOf('TL', { ...recruiter(), reportsTo: null })).toBeNull();
  });
});

describe('creatorCovers', () => {
  const owner = {
    agencyId: '00000000-0000-4000-8000-000000000001',
    id: 'boss',
    role: 'BOSS' as const,
    archivedAt: null,
  };
  const manager = {
    agencyId: '00000000-0000-4000-8000-000000000001',
    id: 'manager',
    role: 'MANAGER' as const,
    archivedAt: null,
  };

  it("covers everyone for the Owner's rule", () => {
    const person = recipientOf('RECRUITER', recruiter());
    expect(person && creatorCovers(owner, person)).toBe(true);
  });

  it("covers a Manager's own chain: reports and reports of reports", () => {
    const recruiterPerson = recipientOf('RECRUITER', recruiter());
    const tlPerson = recipientOf('TL', recruiter());
    expect(recruiterPerson && creatorCovers(manager, recruiterPerson)).toBe(
      true,
    );
    expect(tlPerson && creatorCovers(manager, tlPerson)).toBe(true);
  });

  it("does not cover another Manager's people, or anyone for an archived or non-manager creator", () => {
    const person = recipientOf('RECRUITER', recruiter());
    if (!person) throw new Error('expected a recipient');
    expect(creatorCovers({ ...manager, id: 'other' }, person)).toBe(false);
    expect(creatorCovers({ ...manager, archivedAt: new Date() }, person)).toBe(
      false,
    );
    expect(
      creatorCovers(
        {
          id: 'x',
          role: 'TL',
          archivedAt: null,
        },
        person,
      ),
    ).toBe(false);
  });
});

describe('IncentiveRaiseService fee', () => {
  const rule = {
    id: 'rule',
    name: 'Deepa rule',
    roleScope: 'RECRUITER',
    kind: 'PERCENT_OF_FEE',
    amountPaise: null,
    basisPoints: 1000,
    clientId: null,
    activeFrom: new Date('2026-01-01T00:00:00.000Z'),
    createdBy: {
      agencyId: '00000000-0000-4000-8000-000000000001',
      id: 'boss',
      role: 'BOSS',
      archivedAt: null,
    },
    slabs: [],
  };
  const noSnapshot = {
    annualCtcPaise: null,
    monthlyTakeHomePaise: null,
    rateSnapshotAt: null,
    rateFeePaise: null,
    rateFeePercentBp: null,
    rateReplacementDays: null,
    rateFeeCtcBasis: null,
    rateMonthlyTakeHomePaise: null,
    rateFeeSlabs: null,
    ratePaymentTermsDays: null,
  };
  const jd = {
    approvalStatus: 'APPROVED',
    commercialStatus: 'APPROVED',
    feePaise: null,
    feePercentBp: null,
    replacementDays: null,
    feeCtcBasis: null,
    feeSlabs: null,
    paymentTermsDays: null,
  };
  const client = {
    id: 'client',
    // The column still holds the old fee.
    feePaise: 3_600_000,
    billingDays: 0,
    serviceType: 'RECRUITMENT',
    sourcingFeePaise: null,
    sourcingFeeBasisPoints: null,
    feeCtcBasis: null,
  };

  /** Raises the one rule over one joining; answers the rows written. */
  async function raiseOne(
    joining: Record<string, unknown>,
    requirement: Record<string, unknown>,
    terms: unknown[] = [],
    held: unknown[] = [],
    rules: unknown[] = [rule],
  ) {
    const created = vi.fn().mockResolvedValue([]);
    const findJoinings = vi.fn().mockResolvedValue([
      {
        id: 'joining',
        joiningDate: new Date('2026-01-05T00:00:00.000Z'),
        ...noSnapshot,
        ...joining,
        invoiceLines: [],
        submission: {
          requirementId: 'req',
          owner: { ...recruiter(), reportsTo: tl },
          invoiceLines: [],
          requirement: { ...jd, ...requirement, client: { ...client } },
        },
      },
    ]);
    const prisma = {
      replacementCase: { findMany: vi.fn().mockResolvedValue([]) },
      incentiveRule: { findMany: vi.fn().mockResolvedValue(rules) },
      requirementPayoutTerm: { findMany: vi.fn().mockResolvedValue(terms) },
      incentive: { findMany: vi.fn().mockResolvedValue(held) },
      invoice: { fields: { totalPaise: 'totalPaise' } },
      joining: { findMany: findJoinings },
      $transaction: (fn: (tx: unknown) => unknown) =>
        fn({
          incentive: { createManyAndReturn: created },
          incentiveEvent: { createMany: vi.fn() },
        }),
    };
    const revisions = {
      applyInForce: (clients: { id: string; feePaise: number | null }[]) => {
        for (const c of clients) c.feePaise = 5_000_000;
        return Promise.resolve(new Map(clients.map((c) => [c.id, null])));
      },
    } as unknown as FeeRevisionsService;
    await new IncentiveRaiseService(
      prisma as unknown as PrismaService,
      revisions,
    ).raise(AGENCY_ID, new Date('2026-11-05T06:00:00.000Z'));
    if (held.length > 0) {
      expect(created).not.toHaveBeenCalled();
      return Object.assign([] as { feePaise: number; amountPaise: number }[], {
        findJoinings,
      });
    }
    expect(created).toHaveBeenCalledOnce();
    const [{ data }] = created.mock.calls[0] as [
      { data: { feePaise: number; amountPaise: number }[] },
    ];
    return Object.assign(data, { findJoinings });
  }

  const termRow = (over: Record<string, unknown>) => ({
    requirementId: 'req',
    userId: 'rec',
    kind: 'FLAT_PER_JOINING',
    amountPaise: null,
    basisPoints: null,
    slabs: null,
    ...over,
  });

  it("prices the joining by the Recruiter's flat term on the job instead of the rule (T-2307, D-22307)", async () => {
    const data = await raiseOne({}, {}, [termRow({ amountPaise: 250_000 })]);
    expect(data).toHaveLength(1);
    expect(data[0]).toMatchObject({
      ruleId: null,
      ruleName: 'Job term',
      recipientId: 'rec',
      kind: 'PER_JOINING',
      ratePaise: 250_000,
      amountPaise: 250_000,
      feePaise: null,
      basisPoints: null,
    });
  });

  it('pays a term on its own when no rule covers the person: a row with no rule (T-2317, D-22317)', async () => {
    const data = await raiseOne(
      {},
      {},
      [termRow({ amountPaise: 250_000 })],
      [],
      [],
    );
    expect(data).toHaveLength(1);
    expect(data[0]).toMatchObject({
      ruleId: null,
      ruleName: 'Job term',
      amountPaise: 250_000,
    });
  });

  it('raises exactly one row for a term however many rules match: the rules leave the joining to the term (T-2317)', async () => {
    const data = await raiseOne(
      {},
      {},
      [termRow({ amountPaise: 250_000 })],
      [],
      [rule, { ...rule, id: 'rule-two', name: 'Second rule' }],
    );
    expect(data).toHaveLength(1);
    expect(data[0]).toMatchObject({ ruleId: null, recipientId: 'rec' });
  });

  it('applies the replacement guard to the rule pass: a replacement of an original whose incentive for the side stands earns none (T-1747)', async () => {
    const data = await raiseOne({}, {});
    expect(
      JSON.stringify(data.findJoinings.mock.calls[0]?.[0]?.where),
    ).toContain(JSON.stringify(coveredByOriginal('RECRUITER')));
  });

  it('holds a closure-slab term until the joining month has ended (T-2317)', async () => {
    const slabTerm = termRow({
      kind: 'CLOSURE_SLAB',
      slabs: [{ fromJoinings: 1, amountPaise: 100_000 }],
    });
    // Joined in the current month (today is 2026-11-05): the slab count is not final yet, so nothing is raised.
    const created = vi.fn().mockResolvedValue([]);
    const joiningRow = {
      id: 'joining',
      joiningDate: new Date('2026-11-01T00:00:00.000Z'),
      ...noSnapshot,
      invoiceLines: [],
      submission: {
        requirementId: 'req',
        owner: { ...recruiter(), reportsTo: tl },
        invoiceLines: [],
        requirement: { ...jd, client: { ...client } },
      },
    };
    const prisma = {
      replacementCase: { findMany: vi.fn().mockResolvedValue([]) },
      incentiveRule: { findMany: vi.fn().mockResolvedValue([]) },
      incentive: { findMany: vi.fn().mockResolvedValue([]) },
      requirementPayoutTerm: {
        findMany: vi.fn().mockResolvedValue([slabTerm]),
      },
      joining: {
        findMany: vi.fn().mockResolvedValue([joiningRow]),
        count: vi.fn().mockResolvedValue(1),
      },
      invoice: { fields: { totalPaise: 'totalPaise' } },
      $transaction: (fn: (tx: unknown) => unknown) =>
        fn({
          incentive: { createManyAndReturn: created },
          incentiveEvent: { createMany: vi.fn() },
        }),
    };
    const result = await new IncentiveRaiseService(
      prisma as unknown as PrismaService,
      {} as FeeRevisionsService,
    ).raise(AGENCY_ID, new Date('2026-11-05T06:00:00.000Z'));
    expect(result.raised).toBe(0);
    expect(created).not.toHaveBeenCalled();
  });

  it('raises the term once per joining and person: a live incentive from another rule stops a second term row (T-2307)', async () => {
    const data = await raiseOne(
      {},
      {},
      [termRow({ amountPaise: 250_000 })],
      [
        {
          joiningId: 'joining',
          recipientId: 'rec',
          recipient: { role: 'RECRUITER' },
          topUpSeq: 0,
        },
      ],
    );
    expect(data).toHaveLength(0);
  });

  it("leaves another person's term and a different job's term out: the rule prices it", async () => {
    const data = await raiseOne({}, {}, []);
    expect(data[0]).toMatchObject({
      kind: 'PERCENT_OF_FEE',
      amountPaise: 500_000,
    });
  });

  it('raises nothing per joining for a percent-of-revenue term: it is paid on receipts only', async () => {
    const created = vi.fn().mockResolvedValue([]);
    const joiningRow = {
      id: 'joining',
      joiningDate: new Date('2026-01-05T00:00:00.000Z'),
      ...noSnapshot,
      invoiceLines: [],
      submission: {
        requirementId: 'req',
        owner: { ...recruiter(), reportsTo: tl },
        invoiceLines: [],
        requirement: { ...jd, client: { ...client } },
      },
    };
    const prisma = {
      replacementCase: { findMany: vi.fn().mockResolvedValue([]) },
      incentiveRule: { findMany: vi.fn().mockResolvedValue([rule]) },
      incentive: { findMany: vi.fn().mockResolvedValue([]) },
      requirementPayoutTerm: {
        findMany: vi
          .fn()
          .mockResolvedValue([
            termRow({ kind: 'PERCENT_OF_REVENUE', basisPoints: 500 }),
          ]),
      },
      joining: { findMany: vi.fn().mockResolvedValue([joiningRow]) },
      invoice: { fields: { totalPaise: 'totalPaise' } },
      $transaction: (fn: (tx: unknown) => unknown) =>
        fn({
          incentive: { createManyAndReturn: created },
          incentiveEvent: { createMany: vi.fn() },
        }),
    };
    const revisions = {
      applyInForce: () => Promise.resolve(new Map()),
    } as unknown as FeeRevisionsService;
    const result = await new IncentiveRaiseService(
      prisma as unknown as PrismaService,
      revisions,
    ).raise(AGENCY_ID, new Date('2026-11-05T06:00:00.000Z'));
    // The per-joining pass skips it and the receipts pass finds no paid line on it.
    expect(result.raised).toBe(0);
    expect(created).not.toHaveBeenCalled();
  });

  it('prices a percent rule on the fee in force today, not the client column (T-895, D-337)', async () => {
    const data = await raiseOne({}, {});
    expect(data[0]).toMatchObject({
      feePaise: 5_000_000,
      amountPaise: 500_000,
    });
  });

  it('keeps the JD fee copied at Joined when a later edit sends the override back to pending (T-2151, D-2455)', async () => {
    const data = await raiseOne(
      {
        rateSnapshotAt: new Date('2026-01-05T06:00:00.000Z'),
        rateFeePaise: 8_000_000,
      },
      { commercialStatus: 'PENDING', feePaise: 9_000_000 },
    );
    expect(data[0]).toMatchObject({
      feePaise: 8_000_000,
      amountPaise: 800_000,
    });
  });

  it('takes the fee of the slab copied at Joined, as the invoice does (T-2151, D-2455)', async () => {
    const data = await raiseOne(
      {
        annualCtcPaise: 60_000_000,
        rateSnapshotAt: new Date('2026-01-05T06:00:00.000Z'),
        rateFeeSlabs: [
          { upToCtcPaise: null, flatPaise: null, basisPoints: 1000 },
        ],
      },
      { commercialStatus: 'REJECTED' },
    );
    expect(data[0]).toMatchObject({
      feePaise: 6_000_000,
      amountPaise: 600_000,
    });
  });
});

describe('IncentiveRaiseService.forecastOnReceipts (T-2222, D-22222)', () => {
  const rule = {
    id: 'rule',
    name: 'Deepa on receipts',
    roleScope: 'RECRUITER',
    kind: 'PERCENT_OF_FEE',
    amountPaise: null,
    basisPoints: 1000,
    onReceipts: true,
    clientId: null,
    agencyId: '00000000-0000-4000-8000-000000000001',
    activeFrom: new Date('2026-01-01T00:00:00.000Z'),
    createdBy: { id: 'boss', role: 'BOSS', archivedAt: null },
    slabs: [],
  };
  type Invoice = {
    totalPaise: number;
    settledPaise: number;
    offsetPaise: number;
  };
  const owed: Invoice = {
    totalPaise: 1_180_000,
    settledPaise: 0,
    offsetPaise: 0,
  };
  type Pay = { receivedOn: Date; amountPaise: number; tdsPaise: number };
  const pay = (day: string, amountPaise: number): Pay => ({
    receivedOn: new Date(`${day}T00:00:00.000Z`),
    amountPaise,
    tdsPaise: 0,
  });
  const line = (invoice: Invoice, payments: Pay[] = []) => ({
    feePaise: 1_000_000,
    invoice: { ...invoice, payments },
  });
  const joining = (
    id: string,
    over: {
      owner?: unknown;
      invoice?: Invoice;
      selection?: boolean;
      payments?: Pay[];
    } = {},
  ) => ({
    id,
    invoiceLines: over.selection
      ? []
      : [line(over.invoice ?? owed, over.payments)],
    submission: {
      requirementId: 'req',
      owner: over.owner ?? { ...recruiter(), reportsTo: tl },
      invoiceLines: over.selection
        ? [line(over.invoice ?? owed, over.payments)]
        : [],
    },
  });

  async function forecast(
    joinings: unknown[],
    person = { id: 'rec', agencyId: rule.agencyId },
    terms: unknown[] = [],
    held: unknown[] = [],
  ) {
    const findJoinings = vi.fn().mockResolvedValue(joinings);
    const prisma = {
      replacementCase: { findMany: vi.fn().mockResolvedValue([]) },
      incentiveRule: { findMany: vi.fn().mockResolvedValue([rule]) },
      joining: { findMany: findJoinings },
      incentive: { findMany: vi.fn().mockResolvedValue(held) },
      requirementPayoutTerm: { findMany: vi.fn().mockResolvedValue(terms) },
      invoice: { fields: { totalPaise: 'totalPaise' } },
    };
    const buckets = {
      expectedPaise: 0,
      duePaise: 0,
      overduePaise: 0,
      heldPaise: 0,
      receivedPaise: 0,
      adjustedPaise: 0,
    };
    await new IncentiveRaiseService(
      prisma as unknown as PrismaService,
      {} as FeeRevisionsService,
    ).forecastOnReceipts(person, '2026-11-20', buckets);
    return { total: buckets.expectedPaise, buckets, findJoinings };
  }

  it("adds the rule's share of each invoiced, unpaid line the person would earn", async () => {
    const { total, findJoinings } = await forecast([
      joining('a'),
      joining('b', { selection: true }),
    ]);
    expect(total).toBe(200_000);
    // A joining with a live incentive of the rule is left out by the query, so a raised one is never counted twice.
    expect(JSON.stringify(findJoinings.mock.calls[0]?.[0])).toContain(
      '"none":{"ruleId":"rule","receiptOn":null,"status":{"not":"LAPSED"}}',
    );
  });

  it('counts nothing on a cleared invoice, or for a joining someone else earns', async () => {
    const { total, buckets } = await forecast([
      joining('cleared', {
        invoice: { totalPaise: 100, settledPaise: 100, offsetPaise: 100 },
      }),
      joining('other', {
        owner: { ...recruiter(), id: 'someone-else', reportsTo: tl },
      }),
    ]);
    expect(total).toBe(0);
    expect(buckets.duePaise + buckets.overduePaise).toBe(0);
    // A Team Lead does not earn on a Recruiter rule.
    const asTl = await forecast([joining('a')], {
      id: 'tl',
      agencyId: rule.agencyId,
    });
    expect(asTl.total).toBe(0);
  });

  it('counts a paid joining not raised yet as the raise will: due, or overdue once the receipt day plus 7 passed', async () => {
    const full = {
      totalPaise: 1_180_000,
      settledPaise: 1_180_000,
      offsetPaise: 0,
    };
    const { findJoinings, buckets } = await forecast([
      joining('recent', {
        invoice: full,
        payments: [pay('2026-11-18', 1_180_000)],
      }),
      joining('old', {
        invoice: { ...full, offsetPaise: 590_000 },
        payments: [pay('2026-11-01', 590_000)],
      }),
    ]);
    expect(buckets).toMatchObject({
      expectedPaise: 0,
      duePaise: 100_000,
      // Half the invoice was a credit note: the share of the fee received in cash.
      overduePaise: 50_000,
    });
    // Paid lines are matched too: only a line its credits cleared is left out.
    const where = JSON.stringify(findJoinings.mock.calls[0]?.[0]?.where);
    expect(where).toContain('"offsetPaise":{"lt":"totalPaise"}');
    expect(where).not.toContain('settledPaise');
  });

  it('splits a partly collected invoice: the unpaid share expected, each receipt due or overdue by its own receipt plus 7 (T-2333)', async () => {
    const { buckets } = await forecast([
      joining('a', {
        invoice: {
          totalPaise: 1_180_000,
          settledPaise: 590_000 + 295_000,
          offsetPaise: 0,
        },
        payments: [pay('2026-11-01', 590_000), pay('2026-11-18', 295_000)],
      }),
    ]);
    // 10% of the fee: 50,000 on the 1st (overdue since 8 Nov), 25,000 on the 18th (due 25 Nov), 25,000 not yet paid.
    expect(buckets).toMatchObject({
      expectedPaise: 25_000,
      overduePaise: 50_000,
      duePaise: 25_000,
    });
  });

  it('counts the rest of a receipt day that grew after its row was raised as due, for a rule and a percent term', async () => {
    const full = {
      totalPaise: 1_180_000,
      settledPaise: 1_180_000,
      offsetPaise: 0,
    };
    const sameDay = [pay('2026-11-18', 590_000), pay('2026-11-18', 590_000)];
    const heldRow = (amountPaise: number) => ({
      joiningId: 'a',
      recipientId: 'rec',
      recipient: { role: 'RECRUITER' },
      topUpSeq: 0,
      receiptOn: new Date('2026-11-18T00:00:00.000Z'),
      amountPaise,
      amountBeforeDropPaise: null,
      feePaise: 500_000,
    });
    const ruled = await forecast(
      [joining('a', { invoice: full, payments: sameDay })],
      undefined,
      [],
      [heldRow(50_000)],
    );
    // 10% of 1,000,000 is 100,000; 50,000 is held, the other 50,000 is what the raise will write.
    expect(ruled.buckets).toMatchObject({ expectedPaise: 0, duePaise: 50_000 });
    const termed = await forecast(
      [joining('a', { invoice: full, payments: sameDay })],
      undefined,
      [
        {
          requirementId: 'req',
          userId: 'rec',
          kind: 'PERCENT_OF_REVENUE',
          amountPaise: null,
          basisPoints: 500,
          slabs: null,
        },
      ],
      [heldRow(25_000)],
    );
    expect(termed.buckets).toMatchObject({
      expectedPaise: 0,
      duePaise: 25_000,
    });
  });

  it("forecasts a percent term at the term's share instead of the rule's, and drops a flat term's joining (T-2307)", async () => {
    const term = (over: Record<string, unknown>) => ({
      requirementId: 'req',
      userId: 'rec',
      kind: 'PERCENT_OF_REVENUE',
      amountPaise: null,
      basisPoints: 500,
      slabs: null,
      ...over,
    });
    const owing = await forecast([joining('a')], undefined, [term({})]);
    // 5% of the 1,000,000 fee (the rule's 10% is 100,000).
    expect(owing.total).toBe(50_000);
    const flat = await forecast([joining('a')], undefined, [
      term({ kind: 'FLAT_PER_JOINING', basisPoints: null, amountPaise: 1 }),
    ]);
    expect(flat.total).toBe(0);
    const paid = await forecast(
      [
        joining('a', {
          invoice: {
            totalPaise: 1_180_000,
            settledPaise: 1_180_000,
            offsetPaise: 0,
          },
          payments: [pay('2026-11-18', 1_180_000)],
        }),
      ],
      undefined,
      [term({})],
    );
    expect(paid.buckets.duePaise).toBe(50_000);
  });
});

describe('IncentiveRaiseService.raiseOnPayment (T-2222a, D-22222a)', () => {
  const agencyId = '00000000-0000-4000-8000-000000000001';
  const rule = {
    id: 'rule',
    name: 'Deepa on receipts',
    roleScope: 'RECRUITER',
    kind: 'PERCENT_OF_FEE',
    amountPaise: null,
    basisPoints: 1000,
    onReceipts: true,
    clientId: null,
    agencyId,
    activeFrom: new Date('2026-01-01T00:00:00.000Z'),
    createdBy: { id: 'boss', role: 'BOSS', archivedAt: null },
    slabs: [],
  };
  const paid = {
    feePaise: 1_000_000,
    invoice: {
      totalPaise: 1_180_000,
      settledPaise: 1_180_000,
      offsetPaise: 0,
      payments: [
        {
          receivedOn: new Date('2026-11-18T00:00:00.000Z'),
          amountPaise: 1_180_000,
          tdsPaise: 0,
        },
      ],
    },
  };

  function raiser(
    joinings: unknown[] | Error,
    rules: unknown[] = [rule],
    terms: unknown[] = [],
    existing: unknown[] = [],
  ) {
    const findRules = vi.fn().mockResolvedValue(rules);
    const findJoinings =
      joinings instanceof Error
        ? vi.fn().mockRejectedValue(joinings)
        : vi.fn().mockResolvedValue(joinings);
    const created = vi.fn().mockResolvedValue([{ id: 'inc' }]);
    const events = vi.fn();
    const findHeld = vi.fn().mockResolvedValue(existing);
    const prisma = {
      replacementCase: { findMany: vi.fn().mockResolvedValue([]) },
      incentiveRule: { findMany: findRules },
      incentive: { findMany: findHeld },
      requirementPayoutTerm: { findMany: vi.fn().mockResolvedValue(terms) },
      joining: { findMany: findJoinings },
      invoice: { fields: { totalPaise: 'totalPaise' } },
      $transaction: (fn: (tx: unknown) => unknown) =>
        fn({
          $queryRaw: vi.fn(),
          incentive: { createManyAndReturn: created, findMany: findHeld },
          incentiveEvent: { createMany: events },
        }),
    };
    const service = new IncentiveRaiseService(
      prisma as unknown as PrismaService,
      {} as FeeRevisionsService,
    );
    return { service, findRules, findJoinings, created, events };
  }

  it("raises the receipts rules' incentives on the paid invoice's lines only, with a RAISED event", async () => {
    const { service, findRules, findJoinings, created, events } = raiser([
      {
        id: 'joining',
        joiningDate: new Date('2026-11-03T00:00:00.000Z'),
        invoiceLines: [paid],
        submission: {
          requirementId: 'req',
          owner: recruiter(),
          invoiceLines: [],
        },
      },
    ]);
    const result = await service.raiseOnPayment(
      agencyId,
      ['invoice'],
      new Date('2026-11-20T06:00:00.000Z'),
    );
    expect(result).toEqual({ raised: 1, noFee: 0 });
    expect(findRules.mock.calls[0]?.[0].where).toMatchObject({ agencyId });
    const where = JSON.stringify(findJoinings.mock.calls[0]?.[0]?.where);
    expect(where).toContain('"invoiceId":{"in":["invoice"]}');
    expect(where).toContain(
      '"none":{"ruleId":"rule","receiptOn":null,"status":{"not":"LAPSED"}}',
    );
    expect(created.mock.calls[0]?.[0]).toMatchObject({
      skipDuplicates: true,
      data: [
        {
          ruleId: 'rule',
          recipientId: 'rec',
          joiningId: 'joining',
          feePaise: 1_000_000,
          amountPaise: 100_000,
          dueOn: new Date('2026-11-25T00:00:00.000Z'),
          receiptOn: new Date('2026-11-18T00:00:00.000Z'),
        },
      ],
    });
    expect(events).toHaveBeenCalledOnce();
  });

  const partial = (payments: unknown[], settledPaise: number) => ({
    id: 'joining',
    joiningDate: new Date('2026-11-03T00:00:00.000Z'),
    invoiceLines: [
      {
        feePaise: 1_000_000,
        invoice: {
          totalPaise: 1_180_000,
          settledPaise,
          offsetPaise: 0,
          payments,
        },
      },
    ],
    submission: { requirementId: 'req', owner: recruiter(), invoiceLines: [] },
  });
  const pay = (day: string, amountPaise: number) => ({
    receivedOn: new Date(`${day}T00:00:00.000Z`),
    amountPaise,
    tdsPaise: 0,
  });
  const now = new Date('2026-11-20T06:00:00.000Z');
  const heldDay = (
    day: string | null,
    amountPaise = 50_000,
    feePaise = 500_000,
    status = 'PENDING',
  ) => ({
    joiningId: 'joining',
    recipientId: 'rec',
    recipient: { role: 'RECRUITER' },
    topUpSeq: 0,
    receiptOn: day ? new Date(`${day}T00:00:00.000Z`) : null,
    amountPaise,
    amountBeforeDropPaise: null,
    feePaise,
    status,
  });

  it('raises a row on a partial receipt for the collected share, due the receipt day plus 7 (T-2333)', async () => {
    const { service, created } = raiser([
      partial([pay('2026-11-10', 590_000)], 590_000),
    ]);
    const result = await service.raiseOnPayment(agencyId, ['invoice'], now);
    expect(result.raised).toBe(1);
    expect(created.mock.calls[0]?.[0].data).toMatchObject([
      {
        feePaise: 500_000,
        amountPaise: 50_000,
        dueOn: new Date('2026-11-17T00:00:00.000Z'),
        receiptOn: new Date('2026-11-10T00:00:00.000Z'),
      },
    ]);
  });

  it('raises one row per receipt day that sum to the whole, each due its own receipt plus 7 (T-2333)', async () => {
    const { service, created } = raiser([
      partial(
        [pay('2026-11-10', 590_000), pay('2026-11-15', 590_000)],
        1_180_000,
      ),
    ]);
    await service.raiseOnPayment(agencyId, ['invoice'], now);
    const data = created.mock.calls[0]?.[0].data as {
      amountPaise: number;
      dueOn: Date;
    }[];
    expect(data.map((d) => d.amountPaise)).toEqual([50_000, 50_000]);
    expect(data.map((d) => d.dueOn.toISOString().slice(0, 10))).toEqual([
      '2026-11-17',
      '2026-11-22',
    ]);
  });

  it('raises only the receipt days it does not hold yet, and nothing on a re-sweep (T-2333)', async () => {
    const payments = [pay('2026-11-10', 590_000), pay('2026-11-15', 590_000)];
    const first = raiser(
      [partial(payments, 1_180_000)],
      [rule],
      [],
      [heldDay('2026-11-10')],
    );
    await first.service.raiseOnPayment(agencyId, ['invoice'], now);
    expect(first.created.mock.calls[0]?.[0].data).toHaveLength(1);
    expect(first.created.mock.calls[0]?.[0].data[0]).toMatchObject({
      receiptOn: new Date('2026-11-15T00:00:00.000Z'),
    });
    const again = raiser(
      [partial(payments, 1_180_000)],
      [rule],
      [],
      [heldDay('2026-11-10'), heldDay('2026-11-15')],
    );
    const result = await again.service.raiseOnPayment(
      agencyId,
      ['invoice'],
      now,
    );
    expect(result.raised).toBe(0);
  });

  // Bug: a second receipt the same India day never raised its share, as the day already held a row.
  const sameDay = [pay('2026-11-10', 590_000), pay('2026-11-10', 590_000)];
  const percentTerm = {
    requirementId: 'req',
    userId: 'rec',
    kind: 'PERCENT_OF_REVENUE',
    amountPaise: null,
    basisPoints: 500,
    slabs: null,
  };

  it.each(['PENDING', 'APPROVED', 'PAID'])(
    'raises the rest of a receipt day that grew after its %s row, on the next free day key, due that receipt plus 7 (rule)',
    async (status) => {
      const { service, created } = raiser(
        [partial(sameDay, 1_180_000)],
        [rule],
        [],
        [heldDay('2026-11-10', 50_000, 500_000, status)],
      );
      const result = await service.raiseOnPayment(agencyId, ['invoice'], now);
      expect(result).toEqual({ raised: 1, noFee: 0 });
      expect(created.mock.calls[0]?.[0].data).toEqual([
        expect.objectContaining({
          ruleId: 'rule',
          recipientId: 'rec',
          joiningId: 'joining',
          feePaise: 500_000,
          amountPaise: 50_000,
          dueOn: new Date('2026-11-17T00:00:00.000Z'),
          receiptOn: new Date('2026-11-11T00:00:00.000Z'),
        }),
      ]);
    },
  );

  it('raises the rest of a same-day second receipt for a percent term too, and nothing once the total is held', async () => {
    const first = raiser(
      [partial(sameDay, 1_180_000)],
      [],
      [percentTerm],
      [heldDay('2026-11-10', 25_000, 500_000, 'PAID')],
    );
    expect(
      await first.service.raiseOnPayment(agencyId, ['invoice'], now),
    ).toEqual({ raised: 1, noFee: 0 });
    expect(first.created.mock.calls[0]?.[0].data).toEqual([
      expect.objectContaining({
        ruleId: null,
        feePaise: 500_000,
        amountPaise: 25_000,
        dueOn: new Date('2026-11-17T00:00:00.000Z'),
        receiptOn: new Date('2026-11-11T00:00:00.000Z'),
      }),
    ]);
    // 5% of the 1,000,000 fee is 50,000: both rows held, so a re-sweep raises nothing.
    const again = raiser(
      [partial(sameDay, 1_180_000)],
      [],
      [percentTerm],
      [
        heldDay('2026-11-10', 25_000, 500_000, 'PAID'),
        heldDay('2026-11-11', 25_000, 500_000),
      ],
    );
    expect(
      await again.service.raiseOnPayment(agencyId, ['invoice'], now),
    ).toEqual({ raised: 0, noFee: 0 });
    expect(again.created).not.toHaveBeenCalled();
  });

  it('raises a new receipt day and a grown held day apart, the rest keyed past every receipt day', async () => {
    const { service, created } = raiser(
      [
        partial(
          [
            pay('2026-11-10', 295_000),
            pay('2026-11-10', 295_000),
            pay('2026-11-11', 590_000),
          ],
          1_180_000,
        ),
      ],
      [rule],
      [],
      [heldDay('2026-11-10', 25_000, 250_000, 'APPROVED')],
    );
    await service.raiseOnPayment(agencyId, ['invoice'], now);
    expect(created.mock.calls[0]?.[0].data).toEqual([
      expect.objectContaining({
        amountPaise: 50_000,
        feePaise: 500_000,
        receiptOn: new Date('2026-11-11T00:00:00.000Z'),
        dueOn: new Date('2026-11-18T00:00:00.000Z'),
      }),
      expect.objectContaining({
        amountPaise: 25_000,
        feePaise: 250_000,
        receiptOn: new Date('2026-11-12T00:00:00.000Z'),
        dueOn: new Date('2026-11-17T00:00:00.000Z'),
      }),
    ]);
  });

  it('never raises past what the money received pays: a held row on another (archived) day counts', async () => {
    const { service, created } = raiser(
      [partial([pay('2026-11-15', 590_000)], 590_000)],
      [rule],
      [],
      [heldDay('2026-11-10', 50_000, 500_000, 'PAID')],
    );
    expect(await service.raiseOnPayment(agencyId, ['invoice'], now)).toEqual({
      raised: 0,
      noFee: 0,
    });
    expect(created).not.toHaveBeenCalled();
  });

  it('counts a drop-cut row at its amount before the cut, so the cut is never raised again', async () => {
    const { service, created } = raiser(
      [partial(sameDay, 1_180_000)],
      [rule],
      [],
      [
        {
          ...heldDay('2026-11-10', 20_000, 1_000_000),
          amountBeforeDropPaise: 100_000,
        },
      ],
    );
    expect(
      (await service.raiseOnPayment(agencyId, ['invoice'], now)).raised,
    ).toBe(0);
    expect(created).not.toHaveBeenCalled();
  });

  it('leaves a joining a whole-joining row already covers alone (T-2333)', async () => {
    const { service, created } = raiser(
      [partial([pay('2026-11-10', 1_180_000)], 1_180_000)],
      [rule],
      [],
      [heldDay(null)],
    );
    const result = await service.raiseOnPayment(agencyId, ['invoice'], now);
    expect(result.raised).toBe(0);
    expect(created).not.toHaveBeenCalled();
  });

  it("raises a percent term's rows per receipt too (T-2333)", async () => {
    const { service, created } = raiser(
      [partial([pay('2026-11-10', 590_000)], 590_000)],
      [],
      [
        {
          requirementId: 'req',
          userId: 'rec',
          kind: 'PERCENT_OF_REVENUE',
          amountPaise: null,
          basisPoints: 500,
          slabs: null,
        },
      ],
    );
    await service.raiseOnPayment(agencyId, ['invoice'], now);
    expect(created.mock.calls[0]?.[0].data).toMatchObject([
      {
        ruleId: null,
        feePaise: 500_000,
        amountPaise: 25_000,
        receiptOn: new Date('2026-11-10T00:00:00.000Z'),
      },
    ]);
  });

  it("raises a percent term's own row on the paid invoice, with no rule and the term's share (T-2317)", async () => {
    const { service, created } = raiser(
      [
        {
          id: 'joining',
          joiningDate: new Date('2026-11-03T00:00:00.000Z'),
          invoiceLines: [paid],
          submission: {
            requirementId: 'req',
            owner: recruiter(),
            invoiceLines: [],
          },
        },
      ],
      [],
      [
        {
          requirementId: 'req',
          userId: 'rec',
          kind: 'PERCENT_OF_REVENUE',
          amountPaise: null,
          basisPoints: 500,
          slabs: null,
        },
      ],
    );
    const result = await service.raiseOnPayment(
      agencyId,
      ['invoice'],
      new Date('2026-11-20T06:00:00.000Z'),
    );
    expect(result.raised).toBe(1);
    expect(created.mock.calls[0]?.[0]).toMatchObject({
      skipDuplicates: true,
      data: [
        {
          ruleId: null,
          ruleName: 'Job term',
          kind: 'PERCENT_OF_FEE',
          recipientId: 'rec',
          basisPoints: 500,
          feePaise: 1_000_000,
          amountPaise: 50_000,
        },
      ],
    });
  });

  describe('two raises at once that read different receipts (T-2435aa)', () => {
    type Row = Record<string, unknown>;
    const dayKey = (value: unknown) =>
      value instanceof Date ? value.toISOString().slice(0, 10) : null;
    // Day 10 is held at 25,000 and has grown by 50,000; the receipt of day 11 adds 25,000: 100,000 in all.
    const grown = [pay('2026-11-10', 295_000), pay('2026-11-10', 590_000)];
    const grownAndNext = [...grown, pay('2026-11-11', 295_000)];

    /** One table both raises write to, with its unique day key; `onLock` runs while a raise waits for the lock. */
    function shared(ruleId: string | null, status = 'PENDING') {
      const rows: Row[] = [
        { ...heldDay('2026-11-10', 25_000, 250_000, status), ruleId },
      ];
      const log: string[] = [];
      const locks: { sql: string; ids: unknown }[] = [];
      const findHeld = () => {
        log.push('read');
        return Promise.resolve([...rows]);
      };
      const raise = (
        payments: unknown[],
        settledPaise: number,
        onLock: () => Promise<unknown> = () => Promise.resolve(),
      ) => {
        const prisma = {
          replacementCase: { findMany: vi.fn().mockResolvedValue([]) },
          incentiveRule: {
            findMany: vi.fn().mockResolvedValue(ruleId ? [rule] : []),
          },
          incentive: { findMany: findHeld },
          requirementPayoutTerm: {
            findMany: vi
              .fn()
              .mockResolvedValue(
                ruleId ? [] : [{ ...percentTerm, basisPoints: 1000 }],
              ),
          },
          joining: {
            findMany: vi
              .fn()
              .mockResolvedValue([partial(payments, settledPaise)]),
          },
          invoice: { fields: { totalPaise: 'totalPaise' } },
          $transaction: async (fn: (tx: unknown) => unknown) => {
            // The other raise commits after this one's read and before its transaction gets the lock.
            await onLock();
            return fn({
              $queryRaw: (sql: TemplateStringsArray, ids: unknown) => {
                log.push('lock');
                locks.push({ sql: sql.join('?'), ids });
                return Promise.resolve([]);
              },
              incentive: {
                findMany: findHeld,
                createManyAndReturn: ({ data }: { data: Row[] }) => {
                  log.push('write');
                  const fresh = data.filter(
                    (row) =>
                      !rows.some(
                        (r) => dayKey(r.receiptOn) === dayKey(row.receiptOn),
                      ),
                  );
                  rows.push(
                    ...fresh.map((row) => ({
                      ...heldDay(null),
                      ...row,
                    })),
                  );
                  return Promise.resolve(fresh.map(() => ({ id: 'inc' })));
                },
              },
              incentiveEvent: { createMany: vi.fn() },
            });
          },
        };
        return new IncentiveRaiseService(
          prisma as unknown as PrismaService,
          {} as FeeRevisionsService,
        ).raiseOnPayment(agencyId, ['invoice'], now);
      };
      const held = () =>
        rows.map((r) => [dayKey(r.receiptOn), r.amountPaise, r.feePaise]);
      return { rows, log, locks, raise, held };
    }

    const bases: [string, string | null][] = [
      ['a rule', 'rule'],
      ['a percent job term', null],
    ];

    it.each(bases)(
      'the raise that read less commits first: the other adds only the new receipt (%s)',
      async (_name, ruleId) => {
        const t = shared(ruleId);
        const last = await t.raise(grownAndNext, 1_180_000, () =>
          t.raise(grown, 885_000),
        );
        expect(last).toEqual({ raised: 1, noFee: 0 });
        expect(t.held()).toEqual([
          ['2026-11-10', 25_000, 250_000],
          ['2026-11-11', 50_000, 500_000],
          ['2026-11-12', 25_000, 250_000],
        ]);
        expect(t.rows[2]?.dueOn).toEqual(new Date('2026-11-18T00:00:00.000Z'));
      },
    );

    it.each(bases)(
      'the raise that read more commits first: the other adds nothing (%s)',
      async (_name, ruleId) => {
        const t = shared(ruleId, 'PAID');
        const last = await t.raise(grown, 885_000, () =>
          t.raise(grownAndNext, 1_180_000),
        );
        expect(last).toEqual({ raised: 0, noFee: 0 });
        expect(t.held()).toEqual([
          ['2026-11-10', 25_000, 250_000],
          ['2026-11-11', 25_000, 250_000],
          ['2026-11-12', 50_000, 500_000],
        ]);
      },
    );

    it('locks the joinings in id order before it reads their rows again and writes', async () => {
      const t = shared('rule');
      await t.raise(grown, 885_000);
      expect(t.locks).toEqual([
        {
          sql: 'SELECT "id" FROM "joinings" WHERE "id" = ANY(?) ORDER BY "id" FOR NO KEY UPDATE',
          ids: ['joining'],
        },
      ]);
      expect(t.log.slice(0, 4)).toEqual(['read', 'lock', 'read', 'write']);
    });

    it('writes the receipts rows of a job term page by page and adds them up', async () => {
      const one = partial(grown, 885_000);
      const page = Array.from({ length: 2000 }, (_, i) => ({
        ...one,
        id: `j${i}`,
      }));
      const { service, findJoinings, created } = raiser([], [], [percentTerm]);
      findJoinings
        .mockResolvedValueOnce(page)
        .mockResolvedValueOnce([{ ...one, id: 'last' }]);
      created.mockImplementation(({ data }: { data: unknown[] }) =>
        Promise.resolve(data.map((_, i) => ({ id: `inc${i}` }))),
      );
      expect(await service.raiseOnPayment(agencyId, ['invoice'], now)).toEqual({
        raised: 2001,
        noFee: 0,
      });
      expect(created.mock.calls.map(([a]) => a.data.length)).toEqual([2000, 1]);
      expect(findJoinings.mock.calls[1]?.[0]).toMatchObject({
        cursor: { id: 'j1999' },
        skip: 1,
      });
    });

    it('takes no lock when nothing is owed', async () => {
      const t = shared('rule');
      expect(await t.raise([pay('2026-11-10', 295_000)], 295_000)).toEqual({
        raised: 0,
        noFee: 0,
      });
      expect(t.locks).toEqual([]);
    });

    it('writes nothing when a row for the whole joining came in meanwhile', async () => {
      const t = shared('rule');
      const result = await t.raise(grown, 885_000, () => {
        t.rows.push({ ...heldDay(null, 100_000), ruleId: 'rule' });
        return Promise.resolve();
      });
      expect(result.raised).toBe(0);
      expect(t.rows).toHaveLength(2);
    });
  });

  it('reads nothing for no invoice, and never fails the payment: an error leaves it to the next sweep', async () => {
    const none = raiser([]);
    expect(await none.service.raiseOnPayment(agencyId, [])).toEqual({
      raised: 0,
      noFee: 0,
    });
    expect(none.findRules).not.toHaveBeenCalled();

    const failing = raiser(new Error('connection lost'));
    expect(await failing.service.raiseOnPayment(agencyId, ['invoice'])).toEqual(
      { raised: 0, noFee: 0 },
    );
    expect(failing.created).not.toHaveBeenCalled();
  });
});

describe('IncentiveRaiseService on a joining dropped before it was raised (T-2367a, D-22367a)', () => {
  const NOW = new Date('2026-11-05T06:00:00.000Z');
  const flatRule = {
    id: 'rule',
    name: 'Deepa flat rule',
    roleScope: 'RECRUITER',
    kind: 'PER_JOINING',
    amountPaise: 100_000,
    basisPoints: null,
    onReceipts: false,
    clientId: null,
    agencyId: '00000000-0000-4000-8000-000000000001',
    activeFrom: new Date('2026-01-01T00:00:00.000Z'),
    createdBy: { id: 'boss', role: 'BOSS', archivedAt: null },
    slabs: [],
  };

  type Dropped = {
    dropRule?: 'ZERO' | 'PRO_RATA' | 'FULL';
    stage?: 'JOINED' | 'DROPPED';
    joiningDate?: string;
    droppedOn?: string | null;
    /** The replacement cases of the joining; an open one by default. */
    cases?: { status: ReplacementCaseStatus; note: string | null }[];
    billingDays?: number;
    replacementDays?: number | null;
    snapshotDays?: number | null;
    approvalStatus?: string;
    ruleAmountPaise?: number;
    terms?: unknown[];
    rules?: unknown[];
    returned?: { id: string }[];
    count?: ReturnType<typeof vi.fn>;
  };

  /** One sweep over one joining; answers the rows written, the events and the joining reads. */
  async function sweep(over: Dropped = {}) {
    const created = vi.fn().mockResolvedValue(over.returned ?? []);
    const events = vi.fn();
    const snapshotDays = over.snapshotDays ?? null;
    const findJoinings = vi.fn().mockResolvedValue([
      {
        id: 'joining',
        joiningDate: new Date(
          `${over.joiningDate ?? '2026-01-05'}T00:00:00.000Z`,
        ),
        droppedOn:
          over.droppedOn === null
            ? null
            : new Date(`${over.droppedOn ?? '2026-02-04'}T00:00:00.000Z`),
        replacementCases: over.cases ?? [{ status: 'OPEN', note: null }],
        annualCtcPaise: null,
        monthlyTakeHomePaise: null,
        rateSnapshotAt:
          snapshotDays === null ? null : new Date('2026-01-05T06:00:00.000Z'),
        rateFeePaise: null,
        rateFeePercentBp: null,
        rateReplacementDays: snapshotDays,
        rateFeeCtcBasis: null,
        rateMonthlyTakeHomePaise: null,
        rateFeeSlabs: null,
        ratePaymentTermsDays: null,
        invoiceLines: [],
        submission: {
          requirementId: 'req',
          stage: over.stage ?? 'DROPPED',
          owner: { ...recruiter(), reportsTo: tl },
          invoiceLines: [],
          requirement: {
            approvalStatus: over.approvalStatus ?? 'APPROVED',
            commercialStatus: 'APPROVED',
            feePaise: null,
            feePercentBp: null,
            replacementDays:
              over.replacementDays === undefined ? 90 : over.replacementDays,
            feeCtcBasis: null,
            feeSlabs: null,
            paymentTermsDays: null,
            client: {
              id: 'client',
              feePaise: 3_600_000,
              billingDays: over.billingDays ?? 0,
              serviceType: 'RECRUITMENT',
              sourcingFeePaise: null,
              sourcingFeeBasisPoints: null,
              sourcingFeeCtcBasis: null,
              feeCtcBasis: null,
              dropPayoutRule: over.dropRule ?? 'PRO_RATA',
            },
          },
        },
      },
    ]);
    const prisma = {
      replacementCase: { findMany: vi.fn().mockResolvedValue([]) },
      incentiveRule: {
        findMany: vi
          .fn()
          .mockResolvedValue(
            over.rules ?? [
              { ...flatRule, amountPaise: over.ruleAmountPaise ?? 100_000 },
            ],
          ),
      },
      requirementPayoutTerm: {
        findMany: vi.fn().mockResolvedValue(over.terms ?? []),
      },
      incentive: { findMany: vi.fn().mockResolvedValue([]) },
      invoice: { fields: { totalPaise: 'totalPaise' } },
      joining: {
        findMany: findJoinings,
        count: over.count ?? vi.fn().mockResolvedValue(1),
      },
      $transaction: (fn: (tx: unknown) => unknown) =>
        fn({
          incentive: { createManyAndReturn: created },
          incentiveEvent: { createMany: events },
        }),
    };
    const result = await new IncentiveRaiseService(
      prisma as unknown as PrismaService,
      {} as FeeRevisionsService,
    ).raise(AGENCY_ID, NOW);
    const rows = created.mock.calls.flatMap(
      (call) => (call[0] as { data: Record<string, unknown>[] }).data,
    );
    const wheres = findJoinings.mock.calls.map((call) =>
      JSON.stringify((call[0] as { where: unknown }).where),
    );
    return { result, rows, created, events, wheres };
  }

  it('raises the full amount under Full once the joining matured, with no drop hold: payable at once (T-2367aa)', async () => {
    const { rows } = await sweep({ dropRule: 'FULL' });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      ruleId: 'rule',
      recipientId: 'rec',
      joiningId: 'joining',
      amountPaise: 100_000,
    });
    expect(rows[0]).not.toHaveProperty('amountBeforeDropPaise');
    expect(rows[0]).not.toHaveProperty('heldAt');
    expect(rows[0]).not.toHaveProperty('holdReason');
  });

  it('raises the cut under Pro rata: exactly droppedIncentiveKeptPaise for the days served, the full amount kept for a restore', async () => {
    // Joined 2026-01-05, dropped 2026-02-04: day 30 of a 90-day period.
    const { rows } = await sweep({ dropRule: 'PRO_RATA' });
    const kept = droppedIncentiveKeptPaise('PRO_RATA', 100_000, 30, 90);
    expect(kept).toBe(33_333);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      amountPaise: kept,
      amountBeforeDropPaise: 100_000,
      ratePaise: 100_000,
      kind: 'PER_JOINING',
    });
    expect(rows[0]).not.toHaveProperty('heldAt');
  });

  it('writes a RAISED event for each row written, through the one insert (skipDuplicates)', async () => {
    const { created, events, result } = await sweep({
      returned: [{ id: 'inc-1' }],
    });
    expect(created).toHaveBeenCalledWith(
      expect.objectContaining({ skipDuplicates: true }),
    );
    expect(events).toHaveBeenCalledWith({
      data: [
        {
          incentiveId: 'inc-1',
          kind: 'RAISED',
          fromStatus: null,
          toStatus: 'PENDING',
          byId: null,
        },
      ],
    });
    expect(result.raised).toBe(1);
  });

  it('never raises twice: a row that already exists is skipped, with no second event', async () => {
    const { created, events, result, wheres } = await sweep({ returned: [] });
    expect(created).toHaveBeenCalledOnce();
    expect(events).not.toHaveBeenCalled();
    expect(result.raised).toBe(0);
    // The rule's own filter leaves out a joining that holds a live row of the rule.
    expect(wheres[0]).toContain(
      '"incentives":{"none":{"ruleId":"rule","status":{"not":"LAPSED"}}}',
    );
  });

  it('raises nothing under Zero (the filter leaves the client out; the amount is 0 anyway)', async () => {
    const { rows, created } = await sweep({ dropRule: 'ZERO' });
    expect(rows).toHaveLength(0);
    expect(created).not.toHaveBeenCalled();
  });

  it('still raises a joining whose case was cancelled, once: a second sweep after the cancel writes nothing (T-2367aaa)', async () => {
    for (const dropRule of ['PRO_RATA', 'FULL'] as const) {
      const first = await sweep({ dropRule, returned: [{ id: 'inc-1' }] });
      expect(first.wheres[0]).toContain('"CANCELLED"');
      expect(first.rows).toHaveLength(1);
      expect(first.rows[0]).not.toHaveProperty('heldAt');
      expect(first.rows[0]).not.toHaveProperty('holdReason');
      expect(first.result.raised).toBe(1);
      // The row exists now: the insert skips it (skipDuplicates) and no second RAISED event is written.
      const second = await sweep({ dropRule, returned: [] });
      expect(second.created).toHaveBeenCalledWith(
        expect.objectContaining({ skipDuplicates: true }),
      );
      expect(second.events).not.toHaveBeenCalled();
      expect(second.result.raised).toBe(0);
      expect(second.wheres[0]).toContain(
        '"incentives":{"none":{"ruleId":"rule","status":{"not":"LAPSED"}}}',
      );
    }
  });

  it('raises nothing under Zero after a cancel either (T-2367aaa)', async () => {
    const { created, wheres } = await sweep({ dropRule: 'ZERO' });
    expect(created).not.toHaveBeenCalled();
    expect(wheres[0]).not.toContain('"ZERO"');
  });

  it('raises nothing for a dropped joining not yet matured', async () => {
    // Joined 2026-10-20 with 90 billing days: due 2027-01-18, after today.
    const { created } = await sweep({
      joiningDate: '2026-10-20',
      droppedOn: '2026-10-30',
      billingDays: 90,
    });
    expect(created).not.toHaveBeenCalled();
  });

  it('asks only for drops inside the period under a paying rule: an OPEN or CANCELLED case, Pro rata or Full, a drop day', async () => {
    const { wheres } = await sweep();
    expect(wheres[0]).toContain(JSON.stringify(DROPPED_PAYABLE_JOINING));
    expect(wheres[0]).toContain('"dropPayoutRule":{"in":["PRO_RATA","FULL"]}');
    expect(wheres[0]).toContain(
      '"replacementCases":{"some":{"status":{"in":["OPEN","CANCELLED"]}}}',
    );
    expect(wheres[0]).toContain('"droppedOn":{"not":null}');
    // A Joined joining still counts the same way, and the replacement guard stays.
    expect(wheres[0]).toContain(JSON.stringify(JOINED_JOINING));
    expect(wheres[0]).toContain('"replacementFor"');
  });

  it('raises nothing when the replacement days are unknown or the JD is not released (no clause)', async () => {
    expect(
      (await sweep({ replacementDays: null })).created,
    ).not.toHaveBeenCalled();
    expect(
      (await sweep({ approvalStatus: 'PENDING' })).created,
    ).not.toHaveBeenCalled();
  });

  it('takes the replacement days copied at Joined over the live JD, as the case was opened on', async () => {
    // Snapshot 60 days, live 90: day 30 of 60 keeps half.
    const { rows } = await sweep({ snapshotDays: 60 });
    expect(rows[0]).toMatchObject({
      amountPaise: droppedIncentiveKeptPaise('PRO_RATA', 100_000, 30, 60),
      amountBeforeDropPaise: 100_000,
    });
    expect(rows[0]?.amountPaise).toBe(50_000);
  });

  it('skips a Pro rata cut that rounds to 0: dropped on the joining day', async () => {
    const { created } = await sweep({ droppedOn: '2026-01-05' });
    expect(created).not.toHaveBeenCalled();
  });

  it('raises 1 paise at the smallest cut that rounds up to it', async () => {
    // 100 paise, day 1 of 90: 89/90 of 100 is 98.9, half up 99 off, 1 kept.
    const { rows } = await sweep({
      droppedOn: '2026-01-06',
      ruleAmountPaise: 100,
    });
    expect(rows[0]).toMatchObject({
      amountPaise: 1,
      amountBeforeDropPaise: 100,
    });
  });

  it('raises the whole amount with no amountBeforeDropPaise when the drop is on the last day of the period', async () => {
    // 2026-01-05 plus 90 days is 2026-04-05.
    const { rows } = await sweep({ droppedOn: '2026-04-05' });
    expect(rows[0]).toMatchObject({ amountPaise: 100_000 });
    expect(rows[0]).not.toHaveProperty('amountBeforeDropPaise');
  });

  it('leaves a Joined joining at its full amount: the existing path is unchanged', async () => {
    const { rows } = await sweep({ stage: 'JOINED', droppedOn: null });
    expect(rows[0]).toMatchObject({ amountPaise: 100_000 });
    expect(rows[0]).not.toHaveProperty('amountBeforeDropPaise');
    expect(rows[0]).not.toHaveProperty('heldAt');
  });

  it('cuts a flat job term the same way, and the receipts pass reads a drop only while its fee is owed (T-2544)', async () => {
    const { rows, wheres } = await sweep({
      rules: [],
      terms: [
        {
          requirementId: 'req',
          userId: 'rec',
          kind: 'FLAT_PER_JOINING',
          amountPaise: 250_000,
          basisPoints: null,
          slabs: null,
        },
      ],
    });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      ruleId: null,
      ruleName: 'Job term',
      ratePaise: 250_000,
      amountPaise: droppedIncentiveKeptPaise('PRO_RATA', 250_000, 30, 90),
      amountBeforeDropPaise: 250_000,
    });
    const term = wheres.find((w) => w.includes('FLAT_PER_JOINING'));
    expect(term).toContain(JSON.stringify(DROPPED_PAYABLE_JOINING));
    const receipts = wheres.find((w) => w.includes('PERCENT_OF_REVENUE'));
    expect(receipts).toContain(JSON.stringify(JOINED_JOINING));
    expect(receipts).toContain(JSON.stringify(DROPPED_BILLABLE_JOINING));
    // A Pro rata or Zero client's drop inside the period is not billable, so its receipts pay nothing more.
    expect(receipts).not.toContain(JSON.stringify(DROPPED_PAYABLE_JOINING));
    expect(receipts).not.toContain('PRO_RATA');
  });

  it.each(['ZERO', 'PRO_RATA', 'FULL'] as const)(
    'raises the full amount for a drop outside the period under %s, with no approved replacement days (T-2544)',
    async (dropRule) => {
      const { rows, wheres } = await sweep({
        dropRule,
        cases: [],
        replacementDays: null,
        approvalStatus: 'PENDING',
      });
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({ ruleId: 'rule', amountPaise: 100_000 });
      expect(rows[0]).not.toHaveProperty('amountBeforeDropPaise');
      expect(wheres[0]).toContain(
        JSON.stringify(DROPPED_OUTSIDE_PERIOD_JOINING),
      );
    },
  );

  it('waits for a drop outside the period to mature too (T-2544)', async () => {
    const { created } = await sweep({
      joiningDate: '2026-10-20',
      droppedOn: '2026-11-01',
      billingDays: 90,
      cases: [],
    });
    expect(created).not.toHaveBeenCalled();
  });

  it('never asks for a joining nobody joined, nor for a replaced one (T-2544)', () => {
    const dropped = (PER_JOINING_RAISABLE.OR as unknown[]).slice(1);
    expect(dropped).toHaveLength(2);
    for (const branch of dropped) {
      expect(JSON.stringify(branch)).toContain(
        '"stageChanges":{"some":{"toStage":"JOINED"}}',
      );
    }
    expect(JSON.stringify(dropped[1])).toContain(
      '{"replacementCases":{"none":{"status":"FULFILLED"}}}',
    );
  });

  it('prices a closure-slab term on a dropped joining alone in its month at a count that includes itself (T-2367a)', async () => {
    // The month holds only this dropped joining: the count includes it (1), not a Joined-only count of 0.
    const count = vi.fn(({ where }: { where: unknown }) =>
      Promise.resolve(
        JSON.stringify(where).includes(JSON.stringify(DROPPED_PAYABLE_JOINING))
          ? 1
          : 0,
      ),
    );
    const { rows } = await sweep({
      dropRule: 'FULL',
      rules: [],
      count,
      terms: [
        {
          requirementId: 'req',
          userId: 'rec',
          kind: 'CLOSURE_SLAB',
          amountPaise: null,
          basisPoints: null,
          slabs: [
            { fromJoinings: 1, amountPaise: 100_000 },
            { fromJoinings: 2, amountPaise: 200_000 },
          ],
        },
      ],
    });
    expect(count).toHaveBeenCalledTimes(1);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      ruleId: null,
      ruleName: 'Job term',
      recipientId: 'rec',
      joiningId: 'joining',
      ratePaise: 100_000,
      amountPaise: 100_000,
    });
    expect(rows[0]).not.toHaveProperty('heldAt');
    expect(rows[0]).not.toHaveProperty('holdReason');
  });

  it('counts the dropped joining in its own month: one Joined joining plus it reach the second tier (T-2367a)', async () => {
    // One other Joined joining that month; a Joined-only count (1) would price the dropped one at the first tier.
    const count = vi.fn(({ where }: { where: unknown }) =>
      Promise.resolve(
        JSON.stringify(where).includes(JSON.stringify(DROPPED_PAYABLE_JOINING))
          ? 2
          : 1,
      ),
    );
    const { rows } = await sweep({
      dropRule: 'FULL',
      rules: [],
      count,
      terms: [
        {
          requirementId: 'req',
          userId: 'rec',
          kind: 'CLOSURE_SLAB',
          amountPaise: null,
          basisPoints: null,
          slabs: [
            { fromJoinings: 1, amountPaise: 100_000 },
            { fromJoinings: 2, amountPaise: 200_000 },
          ],
        },
      ],
    });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ ratePaise: 200_000, amountPaise: 200_000 });
  });

  it('cuts a closure-slab term on a dropped joining under Pro rata at the tier its month reaches', async () => {
    const { rows } = await sweep({
      rules: [],
      count: vi.fn().mockResolvedValue(2),
      terms: [
        {
          requirementId: 'req',
          userId: 'rec',
          kind: 'CLOSURE_SLAB',
          amountPaise: null,
          basisPoints: null,
          slabs: [
            { fromJoinings: 1, amountPaise: 100_000 },
            { fromJoinings: 2, amountPaise: 200_000 },
          ],
        },
      ],
    });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      ratePaise: 200_000,
      amountPaise: droppedIncentiveKeptPaise('PRO_RATA', 200_000, 30, 90),
      amountBeforeDropPaise: 200_000,
    });
  });
});

describe('dropRaise (T-2367a)', () => {
  const row = (
    rule: 'ZERO' | 'PRO_RATA' | 'FULL',
    over: {
      stage?: 'JOINED' | 'DROPPED';
      droppedOn?: Date | null;
      cases?: { status: ReplacementCaseStatus; note: string | null }[];
    } = {},
  ) => ({
    joiningDate: new Date('2026-01-05T00:00:00.000Z'),
    droppedOn:
      over.droppedOn === undefined
        ? new Date('2026-02-04T00:00:00.000Z')
        : over.droppedOn,
    replacementCases: over.cases ?? [{ status: 'OPEN', note: null }],
    rateSnapshotAt: null,
    rateFeePaise: null,
    rateFeePercentBp: null,
    rateReplacementDays: null,
    submission: {
      stage: over.stage ?? ('DROPPED' as const),
      requirement: {
        approvalStatus: 'APPROVED' as const,
        feePaise: null,
        feePercentBp: null,
        replacementDays: 90,
        client: { dropPayoutRule: rule },
      },
    },
  });

  it('keeps each rule: Zero none, Pro rata the cut, Full the whole with no hold (T-2367aa)', () => {
    expect(dropRaise(row('ZERO'), 100_000)).toBeNull();
    expect(dropRaise(row('PRO_RATA'), 100_000)).toEqual({
      amountPaise: 33_333,
      amountBeforeDropPaise: 100_000,
    });
    expect(dropRaise(row('FULL'), 100_000)).toEqual({ amountPaise: 100_000 });
  });

  it('pays a drop outside the replacement period in full under every rule, with no approved replacement days (T-2544)', () => {
    for (const rule of ['ZERO', 'PRO_RATA', 'FULL'] as const) {
      for (const cases of [
        [],
        [{ status: 'CANCELLED', note: DROP_DAY_OUTSIDE_NOTE }],
      ] as Parameters<typeof dropRaise>[0]['replacementCases'][]) {
        const dropped = row(rule, { cases });
        dropped.submission.requirement.replacementDays = null as never;
        expect(dropRaise(dropped, 100_000)).toEqual({ amountPaise: 100_000 });
      }
      // Cancelled by hand, or cancelled and opened again: the drop was inside the period.
      expect(
        dropRaise(
          row(rule, {
            cases: [
              { status: 'CANCELLED', note: DROP_DAY_OUTSIDE_NOTE },
              { status: 'CANCELLED', note: 'Client closed the job' },
            ],
          }),
          100_000,
        ),
      ).toEqual(dropRaise(row(rule), 100_000));
    }
  });

  it('passes a Joined joining, or a Dropped one with no drop day, through at its amount', () => {
    expect(
      dropRaise(row('ZERO', { stage: 'JOINED', droppedOn: null }), 7),
    ).toEqual({ amountPaise: 7 });
    expect(dropRaise(row('ZERO', { droppedOn: null }), 7)).toEqual({
      amountPaise: 7,
    });
  });
});

describe('IncentiveRaiseService sweeps (raise)', () => {
  const agencyId = '00000000-0000-4000-8000-000000000001';
  const NOW = new Date('2026-11-05T06:00:00.000Z');
  const baseRule = {
    id: 'rule',
    name: 'Deepa rule',
    roleScope: 'RECRUITER',
    kind: 'PER_JOINING',
    amountPaise: 50_000,
    basisPoints: null,
    onReceipts: false,
    clientId: null,
    agencyId,
    activeFrom: new Date('2026-01-01T00:00:00.000Z'),
    createdBy: { id: 'boss', role: 'BOSS', archivedAt: null },
    slabs: [],
  };
  const noSnapshot = {
    annualCtcPaise: null,
    monthlyTakeHomePaise: null,
    rateSnapshotAt: null,
    rateFeePaise: null,
    rateFeePercentBp: null,
    rateReplacementDays: null,
    rateFeeCtcBasis: null,
    rateMonthlyTakeHomePaise: null,
    rateFeeSlabs: null,
    ratePaymentTermsDays: null,
  };
  const jd = {
    approvalStatus: 'APPROVED',
    commercialStatus: 'APPROVED',
    feePaise: null,
    feePercentBp: null,
    replacementDays: null,
    feeCtcBasis: null,
    feeSlabs: null,
    paymentTermsDays: null,
  };
  const client = {
    id: 'client',
    feePaise: 5_000_000,
    billingDays: 0,
    serviceType: 'RECRUITMENT',
    sourcingFeePaise: null,
    sourcingFeeBasisPoints: null,
    feeCtcBasis: null,
    dropPayoutRule: 'ZERO',
  };
  const joiningRow = (
    id: string,
    day: string,
    over: {
      billingDays?: number;
      clientFee?: number | null;
      owner?: unknown;
      invoiceLines?: unknown[];
    } = {},
  ) => ({
    id,
    joiningDate: new Date(`${day}T00:00:00.000Z`),
    droppedOn: null,
    ...noSnapshot,
    invoiceLines: over.invoiceLines ?? [],
    submission: {
      requirementId: 'req',
      stage: 'JOINED',
      owner: over.owner ?? recruiter(),
      invoiceLines: [],
      requirement: {
        ...jd,
        client: {
          ...client,
          billingDays: over.billingDays ?? 0,
          feePaise: over.clientFee === undefined ? 5_000_000 : over.clientFee,
        },
      },
    },
  });

  /**
   * Rule sweeps read the joinings from `pages` (in call order); the term sweeps (their `where` names `payoutTerms`)
   * find nothing. `created` answers a row id per row written.
   */
  function harness(
    opts: {
      rules?: unknown[];
      pages?: unknown[][];
      terms?: unknown[];
      held?: unknown[];
    } = {},
  ) {
    const pages = [...(opts.pages ?? [])];
    const ruleCalls: { where: unknown; cursor?: unknown; skip?: number }[] = [];
    const termCalls: { where: unknown }[] = [];
    const findJoinings = vi.fn(
      (args: { where: unknown; cursor?: unknown; skip?: number }) => {
        if (JSON.stringify(args.where).includes('"payoutTerms"')) {
          termCalls.push(args);
          return Promise.resolve([]);
        }
        ruleCalls.push(args);
        return Promise.resolve(pages.shift() ?? []);
      },
    );
    const created = vi.fn((args: { data: unknown[] }) =>
      Promise.resolve(args.data.map((_, i) => ({ id: `inc${i}` }))),
    );
    const events = vi.fn();
    const findRules = vi.fn().mockResolvedValue(opts.rules ?? [baseRule]);
    const findHeld = vi.fn().mockResolvedValue(opts.held ?? []);
    const transaction = vi.fn((fn: (tx: unknown) => unknown) =>
      fn({
        $queryRaw: vi.fn(),
        incentive: { createManyAndReturn: created, findMany: findHeld },
        incentiveEvent: { createMany: events },
      }),
    );
    const prisma = {
      replacementCase: { findMany: vi.fn().mockResolvedValue([]) },
      incentiveRule: { findMany: findRules },
      incentive: { findMany: findHeld },
      requirementPayoutTerm: {
        findMany: vi.fn().mockResolvedValue(opts.terms ?? []),
      },
      joining: { findMany: findJoinings },
      invoice: { fields: { totalPaise: 'totalPaise' } },
      $transaction: transaction,
    };
    const revisions = {
      applyInForce: (clients: { id: string }[]) =>
        Promise.resolve(new Map(clients.map((c) => [c.id, null]))),
    } as unknown as FeeRevisionsService;
    const service = new IncentiveRaiseService(
      prisma as unknown as PrismaService,
      revisions,
    );
    return {
      service,
      prisma,
      findRules,
      ruleCalls,
      termCalls,
      created,
      events,
      transaction,
    };
  }
  const rows = (created: ReturnType<typeof harness>['created']) =>
    created.mock.calls.flatMap(([a]) => a.data) as Record<string, unknown>[];

  afterEach(() => vi.restoreAllMocks());

  it('reads only live rules from the India day and writes nothing when there are none', async () => {
    const h = harness({ rules: [] });
    // 2026-11-30 19:00 UTC is already 1 Dec in India.
    const result = await h.service.raise(
      AGENCY_ID,
      new Date('2026-11-30T19:00:00.000Z'),
    );
    expect(result).toEqual({ raised: 0, noFee: 0 });
    expect(h.findRules.mock.calls[0]?.[0].where).toEqual({
      agencyId: AGENCY_ID,
      archivedAt: null,
      active: true,
      activeFrom: { lte: new Date('2026-12-01T00:00:00.000Z') },
    });
    expect(h.transaction).not.toHaveBeenCalled();
    expect(h.created).not.toHaveBeenCalled();
  });

  it("limits the term sweep to the caller's agency", async () => {
    const h = harness({ rules: [] });
    await h.service.raise(AGENCY_ID, NOW);
    expect(h.termCalls.length).toBeGreaterThan(0);
    expect(JSON.stringify(h.termCalls[0]?.where)).toContain(
      `"client":{"agencyId":"${AGENCY_ID}"}`,
    );
  });

  it('bubbles a failing rule read to the caller', async () => {
    const h = harness();
    h.findRules.mockRejectedValue(new Error('db down'));
    await expect(h.service.raise(AGENCY_ID, NOW)).rejects.toThrow('db down');
  });

  it('runs every live rule then the term sweeps and sums the counts', async () => {
    const h = harness({
      rules: [baseRule, { ...baseRule, id: 'rule2' }],
      pages: [
        [joiningRow('j1', '2026-10-05')],
        [joiningRow('j2', '2026-10-06')],
      ],
    });
    const result = await h.service.raise(AGENCY_ID, NOW);
    expect(result).toEqual({ raised: 2, noFee: 0 });
    expect(h.ruleCalls).toHaveLength(2);
    // per-joining term pass and receipts term pass
    expect(h.termCalls).toHaveLength(2);
  });

  it('bounds the term sweeps to the twelve months before this one, across a year boundary', async () => {
    const h = harness({ rules: [] });
    await h.service.raise(AGENCY_ID, new Date('2026-01-15T06:00:00.000Z'));
    const where = JSON.stringify(h.termCalls[0]?.where);
    expect(where).toContain(
      '"joiningDate":{"gte":"2025-01-01T00:00:00.000Z","lte":"2026-01-15T00:00:00.000Z"}',
    );
    const h2 = harness({ rules: [] });
    await h2.service.raise(AGENCY_ID, new Date('2026-03-15T06:00:00.000Z'));
    expect(JSON.stringify(h2.termCalls[0]?.where)).toContain(
      '"gte":"2025-03-01T00:00:00.000Z"',
    );
  });

  describe('per-joining rule', () => {
    it('writes a PER_JOINING row with the rule flat amount, scoped to the rule agency', async () => {
      const h = harness({ pages: [[joiningRow('j1', '2026-10-05')]] });
      const result = await h.service.raise(AGENCY_ID, NOW);
      expect(result).toEqual({ raised: 1, noFee: 0 });
      expect(rows(h.created)).toEqual([
        {
          ruleId: 'rule',
          recipientId: 'rec',
          joiningId: 'j1',
          month: new Date('2026-10-01T00:00:00.000Z'),
          ruleName: 'Deepa rule',
          kind: 'PER_JOINING',
          basisPoints: null,
          ratePaise: 50_000,
          feePaise: null,
          dueOn: new Date('2026-10-05T00:00:00.000Z'),
          amountPaise: 50_000,
        },
      ]);
      expect(h.created.mock.calls[0]?.[0]).toMatchObject({
        skipDuplicates: true,
      });
      expect(h.events.mock.calls[0]?.[0].data).toEqual([
        {
          incentiveId: 'inc0',
          kind: 'RAISED',
          fromStatus: null,
          toStatus: 'PENDING',
          byId: null,
        },
      ]);
      const where = JSON.stringify(h.ruleCalls[0]?.where);
      expect(where).toContain(`"client":{"agencyId":"${agencyId}"}`);
      expect(where).toContain('"incentives":{"none":{"ruleId":"rule"');
    });

    it('limits the read to the rule client when it names one', async () => {
      const h = harness({
        rules: [{ ...baseRule, clientId: 'client-1' }],
        pages: [[]],
      });
      await h.service.raise(AGENCY_ID, NOW);
      expect(JSON.stringify(h.ruleCalls[0]?.where)).toContain(
        '"requirement":{"clientId":"client-1"}',
      );
    });

    it('skips a joining not yet matured', async () => {
      // 20 Oct + 30 billing days = 19 Nov, after 5 Nov.
      const h = harness({
        pages: [[joiningRow('j1', '2026-10-20', { billingDays: 30 })]],
      });
      expect(await h.service.raise(AGENCY_ID, NOW)).toEqual({
        raised: 0,
        noFee: 0,
      });
      expect(h.created).not.toHaveBeenCalled();
    });

    it('raises a joining on the day it matures', async () => {
      // 6 Oct + 30 days = 5 Nov = today.
      const h = harness({
        pages: [[joiningRow('j1', '2026-10-06', { billingDays: 30 })]],
      });
      expect((await h.service.raise(AGENCY_ID, NOW)).raised).toBe(1);
      expect(rows(h.created)[0]?.dueOn).toEqual(
        new Date('2026-11-05T00:00:00.000Z'),
      );
    });

    it('skips a joining with no recipient', async () => {
      const h = harness({
        pages: [
          [
            joiningRow('j1', '2026-10-05', {
              owner: { ...tl, reportsTo: null },
            }),
          ],
        ],
      });
      expect((await h.service.raise(AGENCY_ID, NOW)).raised).toBe(0);
      expect(h.created).not.toHaveBeenCalled();
    });

    it('leaves a joining a job term covers to the term sweep', async () => {
      const h = harness({
        pages: [[joiningRow('j1', '2026-10-05')]],
        terms: [
          {
            requirementId: 'req',
            userId: 'rec',
            kind: 'FLAT_PER_JOINING',
            amountPaise: 1,
            basisPoints: null,
            slabs: null,
          },
        ],
      });
      await h.service.raise(AGENCY_ID, NOW);
      expect(rows(h.created).every((r) => r.ruleId === null)).toBe(true);
      expect(rows(h.created).filter((r) => r.ruleId === 'rule')).toEqual([]);
    });

    it.each([null, 0])(
      'writes nothing for a flat amount of %s',
      async (amount) => {
        const h = harness({
          rules: [{ ...baseRule, amountPaise: amount }],
          pages: [[joiningRow('j1', '2026-10-05')]],
        });
        expect(await h.service.raise(AGENCY_ID, NOW)).toEqual({
          raised: 0,
          noFee: 0,
        });
        expect(h.created).not.toHaveBeenCalled();
      },
    );

    it('prices a percent rule as an integer share of the invoiced fee', async () => {
      const h = harness({
        rules: [
          {
            ...baseRule,
            kind: 'PERCENT_OF_FEE',
            amountPaise: null,
            basisPoints: 1000,
          },
        ],
        pages: [[joiningRow('j1', '2026-10-05')]],
      });
      await h.service.raise(AGENCY_ID, NOW);
      expect(rows(h.created)[0]).toMatchObject({
        kind: 'PERCENT_OF_FEE',
        basisPoints: 1000,
        ratePaise: null,
        feePaise: 5_000_000,
        amountPaise: 500_000,
      });
    });

    it('counts noFee, and writes no row, when the percent fee is unknown or the basis points are null', async () => {
      const percent = {
        ...baseRule,
        kind: 'PERCENT_OF_FEE',
        amountPaise: null,
        basisPoints: 1000,
      };
      const noFeeJoining = harness({
        rules: [percent],
        pages: [[joiningRow('j1', '2026-10-05', { clientFee: null })]],
      });
      expect(await noFeeJoining.service.raise(AGENCY_ID, NOW)).toEqual({
        raised: 0,
        noFee: 1,
      });
      expect(noFeeJoining.created).not.toHaveBeenCalled();
      const noBasis = harness({
        rules: [{ ...percent, basisPoints: null }],
        pages: [[joiningRow('j1', '2026-10-05')]],
      });
      expect(await noBasis.service.raise(AGENCY_ID, NOW)).toEqual({
        raised: 0,
        noFee: 1,
      });
    });

    it('skips a percent share below one paisa without counting noFee', async () => {
      // 1 paisa fee at 10% rounds to 0.
      const h = harness({
        rules: [
          {
            ...baseRule,
            kind: 'PERCENT_OF_FEE',
            amountPaise: null,
            basisPoints: 1000,
          },
        ],
        pages: [[joiningRow('j1', '2026-10-05', { clientFee: 1 })]],
      });
      expect(await h.service.raise(AGENCY_ID, NOW)).toEqual({
        raised: 0,
        noFee: 0,
      });
      expect(h.created).not.toHaveBeenCalled();
    });

    it('pages on the last id and stops on a short page', async () => {
      const full = Array.from({ length: 2000 }, (_, i) =>
        joiningRow(`j${i}`, '2026-10-05'),
      );
      const h = harness({ pages: [full, [joiningRow('tail', '2026-10-06')]] });
      await h.service.raise(AGENCY_ID, NOW);
      expect(h.ruleCalls).toHaveLength(2);
      expect(h.ruleCalls[0]?.cursor).toBeUndefined();
      expect(h.ruleCalls[1]?.cursor).toEqual({ id: 'j1999' });
      expect(h.ruleCalls[1]?.skip).toBe(1);
      expect(h.created).toHaveBeenCalledTimes(2);
    });

    it('ends after one call on a page of 1999', async () => {
      const short = Array.from({ length: 1999 }, (_, i) =>
        joiningRow(`j${i}`, '2026-10-05'),
      );
      const h = harness({ pages: [short] });
      await h.service.raise(AGENCY_ID, NOW);
      expect(h.ruleCalls).toHaveLength(1);
    });
  });

  describe('insert', () => {
    it('writes RAISED events only for rows the database created', async () => {
      const h = harness({
        pages: [
          [
            joiningRow('j1', '2026-10-05'),
            joiningRow('j2', '2026-10-05'),
            joiningRow('j3', '2026-10-05'),
          ],
        ],
      });
      h.created.mockResolvedValue([{ id: 'a' }, { id: 'b' }]);
      expect(await h.service.raise(AGENCY_ID, NOW)).toEqual({
        raised: 2,
        noFee: 0,
      });
      expect(
        h.events.mock.calls[0]?.[0].data.map(
          (e: { incentiveId: string }) => e.incentiveId,
        ),
      ).toEqual(['a', 'b']);
    });

    it('writes no event when every row already existed', async () => {
      const h = harness({ pages: [[joiningRow('j1', '2026-10-05')]] });
      h.created.mockResolvedValue([]);
      expect(await h.service.raise(AGENCY_ID, NOW)).toEqual({
        raised: 0,
        noFee: 0,
      });
      expect(h.events).not.toHaveBeenCalled();
    });
  });

  describe('slab rule', () => {
    const slabRule = {
      ...baseRule,
      kind: 'SLAB',
      amountPaise: null,
      slabs: [
        { fromJoinings: 1, amountPaise: 3_000 },
        { fromJoinings: 2, amountPaise: 5_000 },
      ],
    };

    it('raises nothing, and reads nothing, when the window has no finished month', async () => {
      const h = harness({
        rules: [
          { ...slabRule, activeFrom: new Date('2026-11-01T00:00:00.000Z') },
        ],
      });
      expect(await h.service.raise(AGENCY_ID, NOW)).toEqual({
        raised: 0,
        noFee: 0,
      });
      expect(h.ruleCalls).toHaveLength(0);
    });

    it('reads finished months only, from the rule start or twelve months back', async () => {
      const h = harness({
        rules: [
          slabRule,
          {
            ...slabRule,
            id: 'old',
            activeFrom: new Date('2024-01-01T00:00:00.000Z'),
          },
        ],
        pages: [[], []],
      });
      await h.service.raise(AGENCY_ID, NOW);
      const first = JSON.stringify(h.ruleCalls[0]?.where);
      expect(first).toContain(
        '"joiningDate":{"gte":"2026-01-01T00:00:00.000Z","lt":"2026-11-01T00:00:00.000Z"}',
      );
      expect(JSON.stringify(h.ruleCalls[1]?.where)).toContain(
        '"gte":"2025-11-01T00:00:00.000Z"',
      );
    });

    it("groups a person's joinings per month into one SLAB row at the tier rate", async () => {
      const h = harness({
        rules: [slabRule],
        pages: [
          [joiningRow('j1', '2026-10-05'), joiningRow('j2', '2026-10-20')],
        ],
      });
      expect(await h.service.raise(AGENCY_ID, NOW)).toEqual({
        raised: 1,
        noFee: 0,
      });
      expect(rows(h.created)).toEqual([
        {
          ruleId: 'rule',
          recipientId: 'rec',
          joiningId: null,
          month: new Date('2026-10-01T00:00:00.000Z'),
          ruleName: 'Deepa rule',
          kind: 'SLAB',
          ratePaise: 5_000,
          joiningCount: 2,
          amountPaise: 10_000,
          dueOn: new Date('2026-10-20T00:00:00.000Z'),
        },
      ]);
    });

    it('holds the month until its last joining has matured', async () => {
      const h = harness({
        rules: [slabRule],
        pages: [
          [
            joiningRow('j1', '2026-10-05'),
            joiningRow('j2', '2026-10-25', { billingDays: 20 }),
          ],
        ],
      });
      // 25 Oct + 20 days = 14 Nov, after 5 Nov.
      expect(await h.service.raise(AGENCY_ID, NOW)).toEqual({
        raised: 0,
        noFee: 0,
      });
      const later = harness({
        rules: [slabRule],
        pages: [
          [
            joiningRow('j1', '2026-10-05'),
            joiningRow('j2', '2026-10-25', { billingDays: 20 }),
          ],
        ],
      });
      await later.service.raise(
        AGENCY_ID,
        new Date('2026-11-14T06:00:00.000Z'),
      );
      expect(rows(later.created)[0]).toMatchObject({
        joiningCount: 2,
        dueOn: new Date('2026-11-14T00:00:00.000Z'),
      });
    });

    it('keeps a term-covered joining out of the slab count', async () => {
      const h = harness({
        rules: [slabRule],
        pages: [
          [joiningRow('j1', '2026-10-05'), joiningRow('j2', '2026-10-06')],
        ],
        terms: [
          {
            requirementId: 'req',
            userId: 'rec',
            kind: 'FLAT_PER_JOINING',
            amountPaise: 1,
            basisPoints: null,
            slabs: null,
          },
        ],
      });
      await h.service.raise(AGENCY_ID, NOW);
      expect(rows(h.created).filter((r) => r.kind === 'SLAB')).toEqual([]);
    });

    it('reads every page of joinings so a month is counted whole', async () => {
      const full = Array.from({ length: 2000 }, (_, i) =>
        joiningRow(`s${i}`, '2026-10-05', {
          owner: { ...recruiter(), id: `p${i}` },
        }),
      );
      const h = harness({
        rules: [slabRule],
        // The last person's second joining is on the second page: the month counts two, not one.
        pages: [
          [
            ...full.slice(0, 1999),
            joiningRow('last1', '2026-10-05', {
              owner: { ...recruiter(), id: 'late' },
            }),
          ],
          [
            joiningRow('last2', '2026-10-06', {
              owner: { ...recruiter(), id: 'late' },
            }),
          ],
        ],
      });
      await h.service.raise(AGENCY_ID, NOW);
      expect(h.ruleCalls).toHaveLength(2);
      expect(h.ruleCalls[1]?.cursor).toEqual({ id: 'last1' });
      expect(h.ruleCalls[1]?.skip).toBe(1);
      const late = rows(h.created).find((r) => r.recipientId === 'late');
      expect(late).toMatchObject({
        joiningCount: 2,
        ratePaise: 5_000,
        amountPaise: 10_000,
      });
    });

    it('skips a month with no slab tier', async () => {
      const h = harness({
        rules: [
          { ...slabRule, slabs: [{ fromJoinings: 3, amountPaise: 9_000 }] },
        ],
        pages: [
          [joiningRow('j1', '2026-10-05'), joiningRow('j2', '2026-10-06')],
        ],
      });
      expect(await h.service.raise(AGENCY_ID, NOW)).toEqual({
        raised: 0,
        noFee: 0,
      });
      expect(h.created).not.toHaveBeenCalled();
    });

    it('logs and skips a slab amount that is too large, then carries on with the others', async () => {
      const warn = vi
        .spyOn(Logger.prototype, 'warn')
        .mockImplementation(() => {});
      const other = recruiter();
      const h = harness({
        rules: [
          {
            ...slabRule,
            slabs: [{ fromJoinings: 1, amountPaise: MAX_INCENTIVE_PAISE }],
          },
        ],
        pages: [
          [
            joiningRow('j1', '2026-10-05'),
            joiningRow('j2', '2026-10-06', { owner: { ...other, id: 'rec2' } }),
          ],
        ],
      });
      // One joining each: rate x 1 equals the cap and is paid, two for one person would not be.
      expect((await h.service.raise(AGENCY_ID, NOW)).raised).toBe(2);
      expect(warn).not.toHaveBeenCalled();
      const big = harness({
        rules: [
          {
            ...slabRule,
            slabs: [{ fromJoinings: 1, amountPaise: MAX_INCENTIVE_PAISE }],
          },
        ],
        pages: [
          [
            joiningRow('a1', '2026-10-05'),
            joiningRow('a2', '2026-10-06'),
            joiningRow('b1', '2026-10-06', { owner: { ...other, id: 'rec2' } }),
          ],
        ],
      });
      expect((await big.service.raise(AGENCY_ID, NOW)).raised).toBe(1);
      expect(warn).toHaveBeenCalledWith(
        'Slab incentive of rule rule is too large.',
      );
      expect(rows(big.created)[0]).toMatchObject({ recipientId: 'rec2' });
    });
  });

  describe('receipts rule', () => {
    const receiptsRule = {
      ...baseRule,
      kind: 'PERCENT_OF_FEE',
      amountPaise: null,
      basisPoints: 1000,
      onReceipts: true,
    };
    const line = (
      feePaise: number,
      payments: { day: string; paise: number }[],
    ) => ({
      feePaise,
      invoice: {
        totalPaise: 1_000_000,
        settledPaise: 1_000_000,
        offsetPaise: 0,
        payments: payments.map((p) => ({
          receivedOn: new Date(`${p.day}T00:00:00.000Z`),
          amountPaise: p.paise,
          tdsPaise: 0,
        })),
      },
    });
    const two = line(1_000_000, [
      { day: '2026-11-02', paise: 500_000 },
      { day: '2026-11-03', paise: 500_000 },
    ]);
    const joinedWith = (l: unknown) =>
      joiningRow('j1', '2026-10-05', { invoiceLines: l ? [l] : [] });

    it('writes one row per receipt day, due seven days after it', async () => {
      const h = harness({ rules: [receiptsRule], pages: [[joinedWith(two)]] });
      expect(await h.service.raise(AGENCY_ID, NOW)).toEqual({
        raised: 2,
        noFee: 0,
      });
      expect(rows(h.created)).toEqual([
        expect.objectContaining({
          receiptOn: new Date('2026-11-02T00:00:00.000Z'),
          dueOn: new Date('2026-11-09T00:00:00.000Z'),
          feePaise: 500_000,
          amountPaise: 50_000,
          kind: 'PERCENT_OF_FEE',
          basisPoints: 1000,
        }),
        expect.objectContaining({
          receiptOn: new Date('2026-11-03T00:00:00.000Z'),
          feePaise: 500_000,
          amountPaise: 50_000,
        }),
      ]);
    });

    it('skips a receipt day the person already holds', async () => {
      const h = harness({
        rules: [receiptsRule],
        pages: [[joinedWith(two)]],
        held: [
          {
            joiningId: 'j1',
            recipientId: 'rec',
            ruleId: 'rule',
            recipient: { role: 'RECRUITER' },
            topUpSeq: 0,
            receiptOn: new Date('2026-11-02T00:00:00.000Z'),
            amountPaise: 50_000,
            amountBeforeDropPaise: null,
            feePaise: 500_000,
          },
        ],
      });
      await h.service.raise(AGENCY_ID, NOW);
      expect(rows(h.created).map((r) => r.receiptOn)).toEqual([
        new Date('2026-11-03T00:00:00.000Z'),
      ]);
    });

    it('skips a joining a whole-joining row already covers', async () => {
      const h = harness({
        rules: [receiptsRule],
        pages: [[joinedWith(two)]],
        held: [
          {
            joiningId: 'j1',
            recipientId: 'rec',
            ruleId: 'rule',
            recipient: { role: 'RECRUITER' },
            topUpSeq: 0,
            receiptOn: null,
          },
        ],
      });
      expect(await h.service.raise(AGENCY_ID, NOW)).toEqual({
        raised: 0,
        noFee: 0,
      });
      expect(h.created).not.toHaveBeenCalled();
    });

    it('skips a joining with no invoice line and a rule with no basis points', async () => {
      const none = harness({
        rules: [receiptsRule],
        pages: [[joinedWith(null)]],
      });
      expect((await none.service.raise(AGENCY_ID, NOW)).raised).toBe(0);
      const noBasis = harness({
        rules: [{ ...receiptsRule, basisPoints: null }],
        pages: [[joinedWith(two)]],
      });
      expect((await noBasis.service.raise(AGENCY_ID, NOW)).raised).toBe(0);
    });

    it('counts noFee for a part whose fee or amount is below one paisa', async () => {
      const zeroFee = harness({
        rules: [receiptsRule],
        pages: [
          [joinedWith(line(0, [{ day: '2026-11-02', paise: 1_000_000 }]))],
        ],
      });
      expect(await zeroFee.service.raise(AGENCY_ID, NOW)).toEqual({
        raised: 0,
        noFee: 1,
      });
      // 1 paisa of fee at 10% rounds to nothing.
      const tiny = harness({
        rules: [receiptsRule],
        pages: [
          [joinedWith(line(1, [{ day: '2026-11-02', paise: 1_000_000 }]))],
        ],
      });
      expect(await tiny.service.raise(AGENCY_ID, NOW)).toEqual({
        raised: 0,
        noFee: 1,
      });
      const paisa = harness({
        rules: [{ ...receiptsRule, basisPoints: 5000 }],
        pages: [
          [joinedWith(line(1, [{ day: '2026-11-02', paise: 1_000_000 }]))],
        ],
      });
      expect(await paisa.service.raise(AGENCY_ID, NOW)).toEqual({
        raised: 1,
        noFee: 0,
      });
      expect(rows(paisa.created)[0]).toMatchObject({
        feePaise: 1,
        amountPaise: 1,
      });
    });
  });

  describe('raiseOnPayment failure', () => {
    it('logs the error name only, never the message, and still resolves with zeros', async () => {
      const warn = vi
        .spyOn(Logger.prototype, 'warn')
        .mockImplementation(() => {});
      const h = harness();
      h.findRules.mockRejectedValue(new TypeError('query args: 123'));
      const result = await h.service.raiseOnPayment(agencyId, ['inv'], NOW);
      expect(result).toEqual({ raised: 0, noFee: 0 });
      expect(warn).toHaveBeenCalledTimes(1);
      const text = String(warn.mock.calls[0]?.[0]);
      expect(text).toContain('TypeError');
      expect(text).not.toContain('query args');
    });

    it('logs unknown error for a non-Error rejection', async () => {
      const warn = vi
        .spyOn(Logger.prototype, 'warn')
        .mockImplementation(() => {});
      const h = harness();
      h.findRules.mockRejectedValue('boom');
      await h.service.raiseOnPayment(agencyId, ['inv'], NOW);
      expect(String(warn.mock.calls[0]?.[0])).toContain('unknown error');
      expect(String(warn.mock.calls[0]?.[0])).not.toContain('boom');
    });
  });
});

describe('IncentiveRaiseService slab top-up and invoiced fee (D-22464, D-22465)', () => {
  const NOW = new Date('2026-11-05T06:00:00.000Z');
  const OCT = new Date('2026-10-01T00:00:00.000Z');
  const rule = {
    id: 'rule',
    name: 'Deepa slab',
    roleScope: 'RECRUITER',
    kind: 'SLAB',
    amountPaise: null,
    basisPoints: null,
    onReceipts: false,
    clientId: null,
    agencyId: AGENCY_ID,
    activeFrom: new Date('2026-01-01T00:00:00.000Z'),
    createdBy: { id: 'boss', role: 'BOSS', archivedAt: null },
    slabs: [
      { fromJoinings: 1, amountPaise: 3_000 },
      { fromJoinings: 2, amountPaise: 5_000 },
      { fromJoinings: 4, amountPaise: 8_000 },
    ],
  };
  const percentRule = {
    ...rule,
    name: 'Deepa percent',
    kind: 'PERCENT_OF_FEE',
    basisPoints: 1000,
    slabs: [],
  };
  const joining = (
    id: string,
    day = '2026-10-05',
    over: {
      stage?: string;
      lines?: unknown[];
      submissionLines?: unknown[];
    } = {},
  ) => ({
    id,
    joiningDate: new Date(`${day}T00:00:00.000Z`),
    droppedOn: null,
    annualCtcPaise: null,
    monthlyTakeHomePaise: null,
    rateSnapshotAt: null,
    rateFeePaise: null,
    rateFeePercentBp: null,
    rateReplacementDays: null,
    rateFeeCtcBasis: null,
    rateMonthlyTakeHomePaise: null,
    rateFeeSlabs: null,
    ratePaymentTermsDays: null,
    invoiceLines: over.lines ?? [],
    submission: {
      requirementId: 'req',
      stage: over.stage ?? 'JOINED',
      owner: { ...recruiter(), reportsTo: tl },
      invoiceLines: over.submissionLines ?? [],
      requirement: {
        approvalStatus: 'APPROVED',
        commercialStatus: 'APPROVED',
        feePaise: null,
        feePercentBp: null,
        replacementDays: null,
        feeCtcBasis: null,
        feeSlabs: null,
        paymentTermsDays: null,
        client: {
          id: 'client',
          feePaise: 5_000_000,
          billingDays: 0,
          serviceType: 'RECRUITMENT',
          sourcingFeePaise: null,
          sourcingFeeBasisPoints: null,
          sourcingFeeCtcBasis: null,
          feeCtcBasis: null,
          dropPayoutRule: 'ZERO',
        },
      },
    },
  });
  const held = (
    over: Record<string, unknown> = {},
  ): Record<string, unknown> => ({
    ruleId: 'rule',
    recipientId: 'rec',
    joiningId: null,
    month: OCT,
    receiptOn: null,
    status: 'PENDING',
    amountPaise: 10_000,
    amountBeforeDropPaise: null,
    heldAt: null,
    topUpSeq: 0,
    ...over,
  });
  const slabTerm = {
    requirementId: 'req',
    userId: 'rec',
    kind: 'CLOSURE_SLAB',
    amountPaise: null,
    basisPoints: null,
    slabs: [
      { fromJoinings: 1, amountPaise: 100_000 },
      { fromJoinings: 2, amountPaise: 200_000 },
    ],
  };

  /** One sweep: rule passes read `joinings`, the flat/slab term pass `termJoinings`, the receipts pass nothing. */
  async function sweep(opts: {
    rules?: unknown[];
    joinings?: unknown[];
    termJoinings?: unknown[];
    held?: unknown[];
    terms?: unknown[];
    count?: number;
  }) {
    const findJoinings = vi.fn((args: { where: unknown }) => {
      const where = JSON.stringify(args.where);
      if (where.includes('PERCENT_OF_REVENUE')) return Promise.resolve([]);
      if (where.includes('CLOSURE_SLAB')) {
        return Promise.resolve(opts.termJoinings ?? []);
      }
      return Promise.resolve(opts.joinings ?? []);
    });
    const created = vi.fn((args: { data: unknown[] }) =>
      Promise.resolve(
        args.data.map((row, i) => ({
          id: `inc${i}`,
          topUpSeq: (row as { topUpSeq?: number }).topUpSeq ?? 0,
        })),
      ),
    );
    const events = vi.fn();
    const applyInForce = vi.fn((clients: { id: string }[]) =>
      Promise.resolve(new Map(clients.map((c) => [c.id, null]))),
    );
    const prisma = {
      replacementCase: { findMany: vi.fn().mockResolvedValue([]) },
      incentiveRule: { findMany: vi.fn().mockResolvedValue(opts.rules ?? []) },
      requirementPayoutTerm: {
        findMany: vi.fn().mockResolvedValue(opts.terms ?? []),
      },
      incentive: { findMany: vi.fn().mockResolvedValue(opts.held ?? []) },
      invoice: { fields: { totalPaise: 'totalPaise' } },
      joining: {
        findMany: findJoinings,
        count: vi.fn().mockResolvedValue(opts.count ?? 1),
      },
      $transaction: (fn: (tx: unknown) => unknown) =>
        fn({
          incentive: { createManyAndReturn: created },
          incentiveEvent: { createMany: events },
        }),
    };
    const result = await new IncentiveRaiseService(
      prisma as unknown as PrismaService,
      { applyInForce } as unknown as FeeRevisionsService,
    ).raise(AGENCY_ID, NOW);
    const rows = created.mock.calls.flatMap(
      ([a]) => a.data as Record<string, unknown>[],
    );
    return { result, rows, events, prisma, findJoinings, applyInForce };
  }

  describe('slab rule month', () => {
    it('tops up a month a late joining lifts to a higher tier: every joining at the new rate, with a RAISED event', async () => {
      // Raised at 2 joinings x 5,000; a third joining recorded later stays in tier 2 (3 x 5,000).
      const { rows, events, prisma } = await sweep({
        rules: [rule],
        joinings: [joining('j1'), joining('j2'), joining('j3', '2026-10-20')],
        held: [held({ status: 'APPROVED' })],
      });
      expect(rows).toEqual([
        {
          ruleId: 'rule',
          recipientId: 'rec',
          joiningId: null,
          month: OCT,
          ruleName: 'Deepa slab',
          kind: 'SLAB',
          ratePaise: 5_000,
          joiningCount: 3,
          amountPaise: 5_000,
          dueOn: new Date('2026-10-20T00:00:00.000Z'),
          topUpSeq: 1,
        },
      ]);
      // The month's rows are read for the rule, live only, over the finished months.
      expect(prisma.incentive.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            ruleId: 'rule',
            joiningId: null,
            status: { not: 'LAPSED' },
            month: {
              gte: new Date('2026-01-01T00:00:00.000Z'),
              lt: new Date('2026-11-01T00:00:00.000Z'),
            },
          },
        }),
      );
      expect(events.mock.calls[0]?.[0].data[0]).toMatchObject({
        incentiveId: 'inc0',
        kind: 'RAISED',
        note: 'Slab top-up: the month reached a higher count.',
      });
    });

    it('pays every joining at the tier the full count reaches, on top of a paid row (tier edge)', async () => {
      // Paid 2 x 5,000 and topped up to 3 x 5,000; a fourth reaches tier 3: 4 x 8,000 = 32,000, 17,000 more.
      const { rows } = await sweep({
        rules: [rule],
        joinings: ['j1', 'j2', 'j3', 'j4'].map((id) => joining(id)),
        held: [
          held({ status: 'PAID' }),
          held({ amountPaise: 5_000, topUpSeq: 1 }),
        ],
      });
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({
        ratePaise: 8_000,
        joiningCount: 4,
        amountPaise: 17_000,
        topUpSeq: 2,
      });
    });

    it('leaves a paid month alone when the count has not grown: never lowered, never raised twice', async () => {
      const { rows, result } = await sweep({
        rules: [rule],
        joinings: [joining('j1'), joining('j2')],
        held: [held({ status: 'PAID' })],
      });
      expect(rows).toHaveLength(0);
      expect(result.raised).toBe(0);
    });

    it('does not lower the month when a leaver brings the count down', async () => {
      // Paid at 4 x 8,000; one left Joined, so 3 count now (3 x 5,000 = 15,000 < 32,000).
      const { rows } = await sweep({
        rules: [rule],
        joinings: [joining('j1'), joining('j2'), joining('j3')],
        held: [held({ status: 'PAID', amountPaise: 32_000 })],
      });
      expect(rows).toHaveLength(0);
    });

    it('leaves a month rejected or cancelled by hand alone', async () => {
      const { rows } = await sweep({
        rules: [rule],
        joinings: ['j1', 'j2', 'j3', 'j4'].map((id) => joining(id)),
        held: [held({ status: 'CANCELLED' })],
      });
      expect(rows).toHaveLength(0);
    });

    it("tops up only the month and person it belongs to: another person's row raises this one's first row", async () => {
      const { rows } = await sweep({
        rules: [rule],
        joinings: [joining('j1'), joining('j2')],
        held: [held({ recipientId: 'someone-else', status: 'PAID' })],
      });
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({ amountPaise: 10_000, joiningCount: 2 });
      expect(rows[0]).not.toHaveProperty('topUpSeq');
    });
  });

  describe('closure-slab job term', () => {
    it('equalises a mixed-rate month: the late joining at the new tier and the earlier row topped up to it', async () => {
      const { rows } = await sweep({
        termJoinings: [joining('j1'), joining('j2', '2026-10-25')],
        terms: [slabTerm],
        count: 2,
        held: [
          held({
            ruleId: null,
            joiningId: 'j1',
            amountPaise: 100_000,
            status: 'PAID',
          }),
        ],
      });
      expect(rows).toHaveLength(2);
      expect(rows).toContainEqual(
        expect.objectContaining({
          joiningId: 'j1',
          ruleId: null,
          ruleName: 'Job term',
          kind: 'PER_JOINING',
          ratePaise: 200_000,
          amountPaise: 100_000,
          topUpSeq: 1,
        }),
      );
      const late = rows.find((r) => r.joiningId === 'j2');
      expect(late).toMatchObject({ ratePaise: 200_000, amountPaise: 200_000 });
      expect(late).not.toHaveProperty('topUpSeq');
    });

    it('raises nothing more once every joining is at the tier rate', async () => {
      const { rows } = await sweep({
        termJoinings: [joining('j1')],
        terms: [slabTerm],
        count: 2,
        held: [
          held({ ruleId: null, joiningId: 'j1', amountPaise: 100_000 }),
          held({
            ruleId: null,
            joiningId: 'j1',
            amountPaise: 100_000,
            topUpSeq: 1,
          }),
        ],
      });
      expect(rows).toHaveLength(0);
    });

    it("does not lower a term row when a leaver brings the count down, nor top up a rule's row or a dropped joining", async () => {
      const leaver = await sweep({
        termJoinings: [joining('j1')],
        terms: [slabTerm],
        count: 1,
        held: [held({ ruleId: null, joiningId: 'j1', amountPaise: 200_000 })],
      });
      expect(leaver.rows).toHaveLength(0);
      const ruleRow = await sweep({
        termJoinings: [joining('j1')],
        terms: [slabTerm],
        count: 2,
        held: [held({ ruleId: 'other', joiningId: 'j1', amountPaise: 1_000 })],
      });
      expect(ruleRow.rows).toHaveLength(0);
      const dropped = await sweep({
        termJoinings: [joining('j1', '2026-10-05', { stage: 'DROPPED' })],
        terms: [slabTerm],
        count: 2,
        held: [held({ ruleId: null, joiningId: 'j1', amountPaise: 100_000 })],
      });
      expect(dropped.rows).toHaveLength(0);
    });

    it('never tops up a flat term: it has one rate', async () => {
      const { rows } = await sweep({
        termJoinings: [joining('j1')],
        terms: [
          {
            ...slabTerm,
            kind: 'FLAT_PER_JOINING',
            amountPaise: 300_000,
            slabs: null,
          },
        ],
        held: [held({ ruleId: null, joiningId: 'j1', amountPaise: 100_000 })],
      });
      expect(rows).toHaveLength(0);
    });
  });

  describe('percent rule fee', () => {
    it("prices on the joining's live invoice line, not the fee chain, and reads only issued, unarchived lines", async () => {
      const { rows, findJoinings, applyInForce } = await sweep({
        rules: [percentRule],
        joinings: [
          joining('j1', '2026-10-05', { lines: [{ feePaise: 7_000_000 }] }),
        ],
      });
      expect(rows[0]).toMatchObject({
        feePaise: 7_000_000,
        amountPaise: 700_000,
      });
      expect(applyInForce).toHaveBeenCalledWith([], '2026-11-05');
      const [[firstRead]] = findJoinings.mock.calls as unknown as [[unknown]];
      const select = (
        firstRead as {
          select: {
            invoiceLines: unknown;
            submission: { select: { invoiceLines: unknown } };
          };
        }
      ).select;
      const line = {
        where: { archivedAt: null, invoice: { status: 'ISSUED' } },
        select: { feePaise: true },
        take: 1,
      };
      expect(select.invoiceLines).toEqual(line);
      expect(select.submission.select.invoiceLines).toEqual(line);
    });

    it("takes the selection's line when the joining has none of its own", async () => {
      const { rows } = await sweep({
        rules: [percentRule],
        joinings: [
          joining('j1', '2026-10-05', {
            submissionLines: [{ feePaise: 6_000_000 }],
          }),
        ],
      });
      expect(rows[0]).toMatchObject({
        feePaise: 6_000_000,
        amountPaise: 600_000,
      });
    });

    it('falls back to the fee chain when the invoice was voided or never raised (no live line)', async () => {
      const { rows, applyInForce } = await sweep({
        rules: [percentRule],
        joinings: [joining('j1')],
      });
      expect(rows[0]).toMatchObject({
        feePaise: 5_000_000,
        amountPaise: 500_000,
      });
      expect(applyInForce).toHaveBeenCalledOnce();
    });

    it('counts noFee for an invoiced line of 0', async () => {
      const { rows, result } = await sweep({
        rules: [percentRule],
        joinings: [joining('j1', '2026-10-05', { lines: [{ feePaise: 0 }] })],
      });
      expect(rows).toHaveLength(0);
      expect(result.noFee).toBe(1);
    });
  });
});

describe('IncentiveRaiseService limited to one recipient (T-2497, D-22497)', () => {
  const NOW = new Date('2026-11-05T06:00:00.000Z');
  const rule = {
    id: 'rule',
    name: 'Deepa rule',
    roleScope: 'RECRUITER',
    kind: 'PER_JOINING',
    amountPaise: 50_000,
    basisPoints: null,
    onReceipts: false,
    clientId: null,
    agencyId: AGENCY_ID,
    activeFrom: new Date('2026-01-01T00:00:00.000Z'),
    createdBy: { id: 'boss', role: 'BOSS', archivedAt: null },
    slabs: [],
  };
  const slabRule = {
    ...rule,
    kind: 'SLAB',
    amountPaise: null,
    slabs: [
      { fromJoinings: 1, amountPaise: 3_000 },
      { fromJoinings: 2, amountPaise: 5_000 },
    ],
  };
  const receiptsRule = {
    ...rule,
    kind: 'PERCENT_OF_FEE',
    amountPaise: null,
    basisPoints: 1000,
    onReceipts: true,
  };
  const paidLine = {
    feePaise: 1_000_000,
    invoice: {
      totalPaise: 1_000_000,
      settledPaise: 1_000_000,
      offsetPaise: 0,
      payments: [
        {
          receivedOn: new Date('2026-11-02T00:00:00.000Z'),
          amountPaise: 1_000_000,
          tdsPaise: 0,
        },
      ],
    },
  };
  /** A second Recruiter of the same agency and Team Lead: their matured joinings must stay unraised. */
  const other = { ...recruiter(), id: 'rec2' };
  const joining = (
    id: string,
    owner: unknown,
    over: {
      day?: string;
      invoiceLines?: unknown[];
      requirementId?: string;
    } = {},
  ) => ({
    id,
    joiningDate: new Date(`${over.day ?? '2026-10-05'}T00:00:00.000Z`),
    droppedOn: null,
    annualCtcPaise: null,
    monthlyTakeHomePaise: null,
    rateSnapshotAt: null,
    rateFeePaise: null,
    rateFeePercentBp: null,
    rateReplacementDays: null,
    rateFeeCtcBasis: null,
    rateMonthlyTakeHomePaise: null,
    rateFeeSlabs: null,
    ratePaymentTermsDays: null,
    invoiceLines: over.invoiceLines ?? [],
    submission: {
      requirementId: over.requirementId ?? 'req',
      stage: 'JOINED',
      owner,
      invoiceLines: [],
      requirement: {
        approvalStatus: 'APPROVED',
        commercialStatus: 'APPROVED',
        feePaise: null,
        feePercentBp: null,
        replacementDays: null,
        feeCtcBasis: null,
        feeSlabs: null,
        paymentTermsDays: null,
        client: {
          id: 'client',
          feePaise: 5_000_000,
          billingDays: 0,
          serviceType: 'RECRUITMENT',
          sourcingFeePaise: null,
          sourcingFeeBasisPoints: null,
          feeCtcBasis: null,
          dropPayoutRule: 'ZERO',
        },
      },
    },
  });
  const term = (userId: string, over: Record<string, unknown> = {}) => ({
    requirementId: 'req',
    userId,
    kind: 'FLAT_PER_JOINING',
    amountPaise: 250_000,
    basisPoints: null,
    slabs: null,
    ...over,
  });

  /**
   * A rule pass reads `rulePages` in call order; the per-joining term pass reads `termJoinings`, the receipts term pass
   * `receiptTermJoinings`. `held` answers every read of existing incentives; `written` how many rows the insert keeps.
   */
  function harness(opts: {
    rules?: unknown[];
    rulePages?: unknown[][];
    termJoinings?: unknown[];
    receiptTermJoinings?: unknown[];
    terms?: unknown[];
    held?: unknown[];
    written?: (data: unknown[]) => unknown[];
  }) {
    const rulePages = [...(opts.rulePages ?? [])];
    const findJoinings = vi.fn((args: { where: unknown }) => {
      const where = JSON.stringify(args.where);
      if (where.includes('"payoutTerms"')) {
        return Promise.resolve(
          (where.includes('"PERCENT_OF_REVENUE"') &&
          !where.includes('"FLAT_PER_JOINING"')
            ? opts.receiptTermJoinings
            : opts.termJoinings) ?? [],
        );
      }
      return Promise.resolve(rulePages.shift() ?? []);
    });
    const created = vi.fn((args: { data: unknown[] }) =>
      Promise.resolve(
        (opts.written ?? ((d) => d))(args.data).map((_, i) => ({
          id: `inc${i}`,
          topUpSeq: 0,
        })),
      ),
    );
    const events = vi.fn();
    const findRules = vi.fn().mockResolvedValue(opts.rules ?? []);
    const findHeld = vi.fn().mockResolvedValue(opts.held ?? []);
    const prisma = {
      replacementCase: { findMany: vi.fn().mockResolvedValue([]) },
      incentiveRule: { findMany: findRules },
      incentive: { findMany: findHeld },
      requirementPayoutTerm: {
        findMany: vi.fn().mockResolvedValue(opts.terms ?? []),
      },
      joining: { findMany: findJoinings, count: vi.fn().mockResolvedValue(1) },
      invoice: { fields: { totalPaise: 'totalPaise' } },
      $transaction: (fn: (tx: unknown) => unknown) =>
        fn({
          $queryRaw: vi.fn(),
          incentive: { createManyAndReturn: created, findMany: findHeld },
          incentiveEvent: { createMany: events },
        }),
    };
    const revisions = {
      applyInForce: (clients: { id: string }[]) =>
        Promise.resolve(new Map(clients.map((c) => [c.id, null]))),
    } as unknown as FeeRevisionsService;
    const service = new IncentiveRaiseService(
      prisma as unknown as PrismaService,
      revisions,
    );
    const rows = () =>
      created.mock.calls.flatMap(([a]) => a.data) as Record<string, unknown>[];
    return {
      service,
      findRules,
      findHeld,
      findJoinings,
      created,
      events,
      rows,
    };
  }

  it('per-joining rule: writes only the named recipient row, never the other Recruiter matured joining', async () => {
    const pages = () => [[joining('j1', recruiter()), joining('j2', other)]];
    const h = harness({ rules: [rule], rulePages: pages() });
    const result = await h.service.raise(AGENCY_ID, NOW, {
      recipient: { id: 'rec', role: 'RECRUITER' },
    });
    expect(result).toEqual({ raised: 1, noFee: 0 });
    expect(h.rows()).toEqual([
      expect.objectContaining({
        ruleId: 'rule',
        recipientId: 'rec',
        joiningId: 'j1',
        amountPaise: 50_000,
      }),
    ]);
    expect(h.created.mock.calls[0]?.[0]).toMatchObject({
      skipDuplicates: true,
    });
    // With no filter the same sweep raises both, so the filter is what left j2 out.
    const all = harness({ rules: [rule], rulePages: pages() });
    await all.service.raise(AGENCY_ID, NOW);
    expect(all.rows().map((r) => r.recipientId)).toEqual(['rec', 'rec2']);
  });

  it("per-joining TL rule: the Team Lead's own read raises the rows of their team's joinings, a Recruiter's none", async () => {
    const tlRule = { ...rule, roleScope: 'TL' };
    const pages = () => [[joining('j1', recruiter()), joining('j2', other)]];
    const lead = harness({ rules: [tlRule], rulePages: pages() });
    await lead.service.raise(AGENCY_ID, NOW, {
      recipient: { id: 'tl', role: 'TL' },
    });
    expect(lead.rows().map((r) => [r.recipientId, r.joiningId])).toEqual([
      ['tl', 'j1'],
      ['tl', 'j2'],
    ]);
    const rec = harness({ rules: [tlRule], rulePages: pages() });
    expect(
      await rec.service.raise(AGENCY_ID, NOW, {
        recipient: { id: 'rec', role: 'RECRUITER' },
      }),
    ).toEqual({ raised: 0, noFee: 0 });
    expect(rec.created).not.toHaveBeenCalled();
    // A TL rule can never name a Recruiter, so the Recruiter's sweep does not even read its joinings: only the two
    // term passes read joinings.
    expect(rec.findJoinings).toHaveBeenCalledTimes(2);
    for (const [args] of rec.findJoinings.mock.calls) {
      expect(JSON.stringify(args.where)).toContain('"payoutTerms"');
    }
  });

  it("a recipient who earns none of the agency's matured joinings writes nothing and opens no transaction", async () => {
    const h = harness({
      rules: [rule, slabRule],
      rulePages: [[joining('j1', recruiter())], [joining('j2', recruiter())]],
    });
    expect(
      await h.service.raise(AGENCY_ID, NOW, {
        recipient: { id: 'nobody', role: 'RECRUITER' },
      }),
    ).toEqual({ raised: 0, noFee: 0 });
    expect(h.created).not.toHaveBeenCalled();
  });

  it("slab rule: counts and writes only the named recipient's month", async () => {
    const h = harness({
      rules: [slabRule],
      rulePages: [
        [
          joining('j1', recruiter()),
          joining('j2', recruiter(), { day: '2026-10-20' }),
          joining('j3', other),
        ],
      ],
    });
    expect(
      await h.service.raise(AGENCY_ID, NOW, {
        recipient: { id: 'rec', role: 'RECRUITER' },
      }),
    ).toEqual({ raised: 1, noFee: 0 });
    expect(h.rows()).toEqual([
      expect.objectContaining({
        recipientId: 'rec',
        kind: 'SLAB',
        joiningCount: 2,
        ratePaise: 5_000,
        amountPaise: 10_000,
        month: new Date('2026-10-01T00:00:00.000Z'),
      }),
    ]);
  });

  it('receipts rule: raises the receipt rows of the named recipient only', async () => {
    const h = harness({
      rules: [receiptsRule],
      rulePages: [
        [
          joining('j1', recruiter(), { invoiceLines: [paidLine] }),
          joining('j2', other, { invoiceLines: [paidLine] }),
        ],
      ],
    });
    expect(
      (
        await h.service.raise(AGENCY_ID, NOW, {
          recipient: { id: 'rec2', role: 'RECRUITER' },
        })
      ).raised,
    ).toBe(1);
    expect(h.rows()).toEqual([
      expect.objectContaining({
        recipientId: 'rec2',
        joiningId: 'j2',
        amountPaise: 100_000,
        receiptOn: new Date('2026-11-02T00:00:00.000Z'),
      }),
    ]);
  });

  it("job terms: the per-joining term pass writes only the named holder's rows", async () => {
    const terms = [term('rec'), term('rec2'), term('tl', { amountPaise: 1 })];
    const termJoinings = [joining('j1', recruiter()), joining('j2', other)];
    const rec = harness({ terms, termJoinings });
    await rec.service.raise(AGENCY_ID, NOW, {
      recipient: { id: 'rec', role: 'RECRUITER' },
    });
    expect(rec.rows()).toEqual([
      expect.objectContaining({
        ruleId: null,
        ruleName: 'Job term',
        recipientId: 'rec',
        joiningId: 'j1',
        amountPaise: 250_000,
      }),
    ]);
    const lead = harness({ terms, termJoinings });
    await lead.service.raise(AGENCY_ID, NOW, {
      recipient: { id: 'tl', role: 'TL' },
    });
    expect(lead.rows().map((r) => [r.recipientId, r.joiningId])).toEqual([
      ['tl', 'j1'],
      ['tl', 'j2'],
    ]);
  });

  it("job terms: the receipts term pass writes only the named holder's rows", async () => {
    const pct = { kind: 'PERCENT_OF_REVENUE', amountPaise: null };
    const h = harness({
      terms: [
        term('rec', { ...pct, basisPoints: 500 }),
        term('rec2', { ...pct, basisPoints: 500 }),
      ],
      receiptTermJoinings: [
        joining('j1', recruiter(), { invoiceLines: [paidLine] }),
        joining('j2', other, { invoiceLines: [paidLine] }),
      ],
    });
    await h.service.raise(AGENCY_ID, NOW, {
      recipient: { id: 'rec', role: 'RECRUITER' },
    });
    expect(h.rows()).toEqual([
      expect.objectContaining({
        ruleId: null,
        recipientId: 'rec',
        joiningId: 'j1',
        amountPaise: 50_000,
      }),
    ]);
  });

  it('is idempotent: a second read with the rows already there writes nothing new and no event', async () => {
    // The first read writes j1's rule row and j9's term row (another job) for the Recruiter.
    const first = harness({
      rules: [rule],
      rulePages: [[joining('j1', recruiter())]],
      terms: [term('rec', { requirementId: 'req9' })],
      termJoinings: [joining('j9', recruiter(), { requirementId: 'req9' })],
    });
    expect(
      (
        await first.service.raise(AGENCY_ID, NOW, {
          recipient: { id: 'rec', role: 'RECRUITER' },
        })
      ).raised,
    ).toBe(2);
    // Second read: the rule's row is a duplicate the unique index skips, and the term's pair is already held.
    const second = harness({
      rules: [rule],
      rulePages: [[joining('j1', recruiter())]],
      terms: [term('rec', { requirementId: 'req9' })],
      termJoinings: [joining('j9', recruiter(), { requirementId: 'req9' })],
      held: [
        {
          ruleId: null,
          recipientId: 'rec',
          joiningId: 'j9',
          month: new Date('2026-10-01T00:00:00.000Z'),
          receiptOn: null,
          status: 'PENDING',
          amountPaise: 250_000,
          amountBeforeDropPaise: null,
          heldAt: null,
          topUpSeq: 0,
        },
      ],
      written: () => [],
    });
    expect(
      await second.service.raise(AGENCY_ID, NOW, {
        recipient: { id: 'rec', role: 'RECRUITER' },
      }),
    ).toEqual({ raised: 0, noFee: 0 });
    // Only the rule pass tried a write (skipped as a duplicate); the term pass found its pair held and wrote nothing.
    expect(second.created).toHaveBeenCalledOnce();
    expect(second.created.mock.calls[0]?.[0]).toMatchObject({
      skipDuplicates: true,
    });
    expect(second.events).not.toHaveBeenCalled();
  });

  it("reads the rules and every joining pass with the caller's agency only", async () => {
    const h = harness({ rules: [rule, slabRule], rulePages: [[], []] });
    await h.service.raise(AGENCY_ID, NOW, {
      recipient: { id: 'rec', role: 'RECRUITER' },
    });
    expect(h.findRules.mock.calls[0]?.[0].where).toMatchObject({
      agencyId: AGENCY_ID,
    });
    // Two rule passes plus the per-joining and receipts term passes.
    expect(h.findJoinings).toHaveBeenCalledTimes(4);
    for (const [args] of h.findJoinings.mock.calls) {
      expect(JSON.stringify(args.where)).toContain(
        `"client":{"agencyId":"${AGENCY_ID}"}`,
      );
    }
  });
  /** The `where` of every joining read, as JSON. */
  const wheres = (h: {
    findJoinings: { mock: { calls: [{ where: unknown }][] } };
  }) => h.findJoinings.mock.calls.map(([args]) => JSON.stringify(args.where));

  /** The read of the slab rule's raised months. */
  const slabHeldRead = (h: { findHeld: { mock: { calls: unknown[][] } } }) =>
    (h.findHeld.mock.calls as [{ where: Record<string, unknown> }][]).find(
      ([args]) => args.where.ruleId === 'rule',
    );

  it("a Recruiter's sweep reads only the joinings they own, in every rule and term pass", async () => {
    const h = harness({
      rules: [rule, slabRule, receiptsRule],
      rulePages: [[], [], []],
    });
    await h.service.raise(AGENCY_ID, NOW, {
      recipient: { id: 'rec', role: 'RECRUITER' },
    });
    // Three rule passes plus the per-joining and receipts term passes.
    expect(wheres(h)).toHaveLength(5);
    for (const where of wheres(h)) {
      expect(where).toContain('{"submission":{"ownerId":"rec"}}');
      expect(where).not.toContain('"reportsToId"');
    }
  });

  it("a Team Lead's sweep reads only their Recruiters' joinings, in every rule and term pass", async () => {
    const tlRule = { ...rule, roleScope: 'TL' };
    const tlSlab = { ...slabRule, roleScope: 'TL' };
    const tlReceipts = { ...receiptsRule, roleScope: 'TL' };
    const h = harness({
      rules: [tlRule, tlSlab, tlReceipts],
      rulePages: [[], [], []],
    });
    await h.service.raise(AGENCY_ID, NOW, {
      recipient: { id: 'tl', role: 'TL' },
    });
    expect(wheres(h)).toHaveLength(5);
    for (const where of wheres(h)) {
      expect(where).toContain('{"submission":{"owner":{"reportsToId":"tl"}}}');
      expect(where).not.toContain('"ownerId"');
    }
  });

  it("a Team Lead's sweep skips, unread, the Recruiter-scope rules", async () => {
    const h = harness({ rules: [rule, slabRule, receiptsRule] });
    expect(
      await h.service.raise(AGENCY_ID, NOW, {
        recipient: { id: 'tl', role: 'TL' },
      }),
    ).toEqual({ raised: 0, noFee: 0 });
    // Only the two term passes read joinings; no slab month is looked up either.
    expect(wheres(h)).toHaveLength(2);
    expect(wheres(h).every((w) => w.includes('"payoutTerms"'))).toBe(true);
    expect(h.findHeld).not.toHaveBeenCalled();
  });

  it("the term passes read only jobs with a term the recipient holds, of the pass's kinds", async () => {
    const h = harness({});
    await h.service.raise(AGENCY_ID, NOW, {
      recipient: { id: 'rec', role: 'RECRUITER' },
    });
    const [perJoining, receipts] = wheres(h);
    expect(perJoining).toContain(
      '"payoutTerms":{"some":{"kind":{"in":["FLAT_PER_JOINING","CLOSURE_SLAB"]},"userId":"rec"}}',
    );
    expect(receipts).toContain(
      '"payoutTerms":{"some":{"kind":"PERCENT_OF_REVENUE","userId":"rec"}}',
    );
  });

  it.each(['BOSS', 'MANAGER', 'ACCOUNTS'] as const)(
    'a sweep limited to a %s (never a recipient) reads and writes nothing',
    async (role) => {
      const h = harness({
        rules: [rule],
        rulePages: [[joining('j1', recruiter())]],
        termJoinings: [joining('j2', recruiter())],
        terms: [term('rec')],
      });
      expect(
        await h.service.raise(AGENCY_ID, NOW, { recipient: { id: 'u', role } }),
      ).toEqual({ raised: 0, noFee: 0 });
      expect(h.findRules).not.toHaveBeenCalled();
      expect(h.findJoinings).not.toHaveBeenCalled();
      expect(h.findHeld).not.toHaveBeenCalled();
      expect(h.created).not.toHaveBeenCalled();
    },
  );

  it("slab rule: a limited sweep looks up only the recipient's raised months", async () => {
    const h = harness({
      rules: [slabRule],
      rulePages: [[joining('j1', recruiter())]],
    });
    await h.service.raise(AGENCY_ID, NOW, {
      recipient: { id: 'rec', role: 'RECRUITER' },
    });
    const slabHeld = slabHeldRead(h);
    expect(slabHeld?.[0].where).toMatchObject({
      ruleId: 'rule',
      joiningId: null,
      recipientId: 'rec',
    });
  });

  it('an unlimited sweep reads every joining of the agency: no owner, term holder or held-month filter', async () => {
    const h = harness({
      rules: [rule, slabRule, receiptsRule],
      rulePages: [[], [joining('j1', recruiter())], []],
    });
    await h.service.raise(AGENCY_ID, NOW);
    expect(wheres(h)).toHaveLength(5);
    for (const where of wheres(h)) {
      expect(where).not.toContain('"ownerId"');
      expect(where).not.toContain('"reportsToId"');
    }
    const [, , , perJoiningTerm, receiptTerm] = wheres(h);
    expect(perJoiningTerm).toContain('"userId":{"not":null}');
    expect(receiptTerm).toContain('"userId":{"not":null}');
    const slabHeld = slabHeldRead(h);
    expect(slabHeld?.[0].where).toMatchObject({ ruleId: 'rule' });
    expect(slabHeld?.[0].where).not.toHaveProperty('recipientId');
  });
});

describe('IncentiveRaiseService on a filled seat and after a drop (T-2544, D-22544)', () => {
  const NOW = new Date('2026-11-25T06:00:00.000Z');
  const AT = (day: string) => new Date(`${day}T00:00:00.000Z`);
  const receiptsRule = {
    id: 'rule',
    name: 'Deepa receipts rule',
    roleScope: 'RECRUITER',
    kind: 'PERCENT_OF_FEE',
    amountPaise: null,
    basisPoints: 1000,
    onReceipts: true,
    clientId: null,
    agencyId: AGENCY_ID,
    activeFrom: AT('2026-01-01'),
    createdBy: { id: 'boss', role: 'BOSS', archivedAt: null },
    slabs: [],
  };
  const slabRule = {
    ...receiptsRule,
    kind: 'SLAB',
    basisPoints: null,
    onReceipts: false,
    slabs: [
      { fromJoinings: 1, amountPaise: 100_000 },
      { fromJoinings: 2, amountPaise: 200_000 },
    ],
  };
  const percentTerm = (userId: string) => ({
    requirementId: 'req',
    userId,
    kind: 'PERCENT_OF_REVENUE',
    amountPaise: null,
    basisPoints: 1000,
    slabs: null,
  });
  /** An invoice of 11,800 rupees for a fee of 10,000, half of it paid on each day. */
  const line = (
    days: string[],
    offsetPaise = 0,
    creditedPaise = 0,
    others: { id: string; feePaise: number }[] = [],
  ) => ({
    id: 'line',
    feePaise: 1_000_000,
    invoice: {
      creditDebitNotes:
        creditedPaise > 0
          ? [{ subtotalPaise: creditedPaise, invoiceLineId: 'line' }]
          : [],
      lines: [{ id: 'line', feePaise: 1_000_000 }, ...others],
      totalPaise: 1_180_000,
      settledPaise: days.length * 590_000 + offsetPaise,
      offsetPaise,
      payments: days.map((day) => ({
        receivedOn: AT(day),
        amountPaise: 590_000,
        tdsPaise: 0,
      })),
    },
  });
  type Person = 'rec' | 'rec-2' | 'tl';
  type Seated = {
    owner?: Person;
    stage?: 'JOINED' | 'DROPPED';
    lines?: ReturnType<typeof line>[];
    cases?: { status: string; note: string | null }[];
  };
  type Held = {
    joiningId: string;
    recipientId?: Person;
    receiptOn?: string | null;
    amountPaise?: number;
    feePaise?: number;
    topUpSeq?: number;
    ruleId?: string | null;
    status?: string;
  };

  /**
   * A small database: the joinings with their seats (`links`, original to replacement), the live rows, and an insert that
   * keeps every row written, so a second sweep reads what the first wrote.
   */
  function world(over: {
    joinings: Record<string, Seated>;
    links?: Record<string, string>;
    held?: Held[];
    rules?: unknown[];
    terms?: unknown[];
    /** The last joinings of a seat that are neither Joined nor owed their fee. */
    notOwed?: string[];
  }) {
    const links = Object.entries(over.links ?? {}).map(
      ([originalJoiningId, replacementJoiningId]) => ({
        originalJoiningId,
        replacementJoiningId,
      }),
    );
    const joinings = Object.entries(over.joinings).map(([id, each]) => ({
      id,
      joiningDate: AT('2026-10-05'),
      droppedOn: each.stage === 'DROPPED' ? AT('2026-10-20') : null,
      replacementCases: each.cases ?? [],
      invoiceLines: each.lines ?? [],
      changes: [],
      submission: {
        requirementId: 'req',
        stage: each.stage ?? 'JOINED',
        stageChanges: [],
        owner: {
          ...recruiter(),
          id: each.owner ?? 'rec',
          reportsTo: tl,
          userChanges: [],
        },
        invoiceLines: [],
        requirement: {
          client: { id: 'client', billingDays: 0 },
          payoutTerms: [],
          payoutTermChanges: [],
        },
      },
    }));
    const rows: Record<string, unknown>[] = (over.held ?? []).map((row) => ({
      ruleId: 'rule',
      recipientId: 'rec',
      recipient: { role: row.recipientId === 'tl' ? 'TL' : 'RECRUITER' },
      amountPaise: 50_000,
      amountBeforeDropPaise: null,
      feePaise: (row.amountPaise ?? 50_000) * 10,
      topUpSeq: 0,
      status: 'PAID',
      heldAt: null,
      month: AT('2026-10-01'),
      ...row,
      receiptOn: row.receiptOn ? AT(row.receiptOn) : null,
    }));
    type Where = Record<string, { in?: string[] } | string | undefined>;
    const findJoinings = vi.fn(
      ({ where, select }: { where: unknown; select: object }) => {
        // `loadReceiptSeats` asks which of the last joinings still count, then for the lines of the seat.
        if (!('joiningDate' in select) && 'AND' in (where as object)) {
          const [first] = (where as { AND: { id?: { in: string[] } }[] }).AND;
          if (first?.id && !('invoiceLines' in select)) {
            return Promise.resolve(
              first.id.in
                .filter((id) => !over.notOwed?.includes(id))
                .map((id) => ({ id })),
            );
          }
        }
        const ids = (where as { id?: { in: string[] } }).id?.in;
        return Promise.resolve(
          ids ? joinings.filter((j) => ids.includes(j.id)) : joinings,
        );
      },
    );
    const lock = vi.fn();
    const findHeld = vi.fn(({ where }: { where: Where }) => {
      const ids = (where.joiningId as { in?: string[] } | null)?.in;
      return Promise.resolve(
        rows.filter(
          (row) =>
            (!ids || ids.includes(row.joiningId as string)) &&
            (typeof where.ruleId !== 'string' || row.ruleId === where.ruleId) &&
            (!(where.status as { in?: string[] }).in ||
              ['PENDING', 'APPROVED', 'PAID'].includes(row.status as string)),
        ),
      );
    });
    const prisma = {
      incentiveRule: {
        findMany: vi.fn().mockResolvedValue(over.rules ?? [receiptsRule]),
      },
      requirementPayoutTerm: {
        findMany: vi.fn().mockResolvedValue(over.terms ?? []),
      },
      replacementCase: { findMany: vi.fn().mockResolvedValue(links) },
      incentive: {
        findMany: findHeld,
      },
      invoice: { fields: { totalPaise: 'totalPaise' } },
      joining: { findMany: findJoinings, count: vi.fn() },
      $transaction: (fn: (tx: unknown) => unknown) =>
        fn({
          $queryRaw: lock,
          incentive: {
            findMany: findHeld,
            createManyAndReturn: ({
              data,
            }: {
              data: Record<string, unknown>[];
            }) => {
              rows.push(
                ...data.map((row) => ({
                  topUpSeq: 0,
                  amountBeforeDropPaise: null,
                  recipient: {
                    role: row.recipientId === 'tl' ? 'TL' : 'RECRUITER',
                  },
                  status: 'PENDING',
                  heldAt: null,
                  ...row,
                })),
              );
              return Promise.resolve(
                data.map(() => ({ id: 'x', topUpSeq: 0 })),
              );
            },
          },
          incentiveEvent: { createMany: vi.fn() },
        }),
    };
    const service = new IncentiveRaiseService(
      prisma as unknown as PrismaService,
      {} as FeeRevisionsService,
    );
    const start = rows.length;
    /** What was written: joining, person, receipt day and amount. */
    const written = () =>
      rows
        .slice(start)
        .map((row) => [
          row.joiningId,
          row.recipientId,
          (row.receiptOn as Date).toISOString().slice(0, 10),
          row.amountPaise,
        ]);
    return { service, written, rows, start, findJoinings, prisma, lock };
  }

  it.each([
    [
      'was part-paid and then credited in full',
      line(['2026-10-10'], 590_000, 1_000_000),
    ],
    [
      'is the credited line of an invoice with other candidates',
      {
        ...line(['2026-10-10'], 1_180_000, 1_000_000, [
          { id: 'other', feePaise: 1_000_000 },
        ]),
      },
    ],
  ])(
    'raises the rest of the seat’s incentive on the replacement’s invoice when the original’s line %s',
    async (_name, own) => {
      // The second invoice bills two candidates, so its credit leaves it owed.
      if (own.invoice.lines.length > 1) own.invoice.totalPaise = 2_360_000;
      const { service, written } = world({
        joinings: {
          a: { stage: 'DROPPED', lines: [own] },
          c: { owner: 'rec-2', lines: [line(['2026-11-10', '2026-11-20'])] },
        },
        links: { a: 'c' },
        // Half of the seat's 100,000 paise was raised on the original's own invoice.
        held: [{ joiningId: 'a', receiptOn: '2026-10-10' }],
      });
      await service.raise(AGENCY_ID, NOW);
      expect(written()).toEqual([['a', 'rec', '2026-11-10', 50_000]]);
      await service.raise(AGENCY_ID, NOW);
      expect(written()).toHaveLength(1);
    },
  );

  it.each([
    ['REJECTED', '2026-10-10'],
    ['CANCELLED', '2026-10-10'],
    ['REJECTED', null],
    ['CANCELLED', null],
  ])(
    'a %s row of the original (receipt day %s) takes nothing off the replacement’s receipts, under a rule or a job term',
    async (status, receiptOn) => {
      for (const ruleId of ['rule', null]) {
        const over = {
          joinings: {
            a: { stage: 'DROPPED' as const },
            c: { owner: 'rec-2' as const, lines: [line(['2026-11-10'])] },
          },
          links: { a: 'c' },
          held: [{ joiningId: 'a', receiptOn, status, ruleId }],
          ...(ruleId === null
            ? { rules: [], terms: [percentTerm('rec-2')] }
            : {}),
        };
        const { service, written } = world(over);
        await service.raise(AGENCY_ID, NOW);
        expect(written().map((row) => row.slice(0, 3))).toEqual([
          ['c', 'rec-2', '2026-11-10'],
        ]);
        const full = world({ ...over, held: [] });
        await full.service.raise(AGENCY_ID, NOW);
        expect(written()).toEqual(full.written());
      }
    },
  );

  it.each(['REJECTED', 'CANCELLED'])(
    'a %s row still blocks its receipt on its own joining',
    async (status) => {
      const { service, written } = world({
        joinings: { a: { lines: [line(['2026-11-10'])] } },
        held: [{ joiningId: 'a', receiptOn: '2026-11-10', status }],
      });
      await service.raise(AGENCY_ID, NOW);
      expect(written()).toEqual([]);
    },
  );

  it('pays the Team Lead on the replacement when only the Recruiter’s incentive stands on the original, and not twice', async () => {
    const tlFlat = {
      ...receiptsRule,
      id: 'rule-tl',
      roleScope: 'TL',
      kind: 'PER_JOINING',
      amountPaise: 70_000,
      basisPoints: null,
      onReceipts: false,
    };
    const paid = async (held: Held[], extra: object = {}) => {
      const { service, rows, start } = world({
        joinings: { c: { owner: 'rec-2' } },
        links: { a: 'c' },
        rules: [tlFlat],
        held,
        ...extra,
      });
      await service.raise(AGENCY_ID, NOW);
      return rows
        .slice(start)
        .map((row) => [row.joiningId, row.recipientId, row.amountPaise]);
    };
    const recruiterRow: Held = { joiningId: 'a', receiptOn: '2026-10-10' };
    const tlRow: Held = {
      joiningId: 'a',
      recipientId: 'tl',
      ruleId: 'rule-tl',
    };
    expect(await paid([recruiterRow])).toEqual([['c', 'tl', 70_000]]);
    expect(await paid([recruiterRow, tlRow])).toEqual([]);
    // The same for a job term, which pays both sides in one pass.
    const flat = (userId: string) => ({
      ...percentTerm(userId),
      kind: 'FLAT_PER_JOINING',
      amountPaise: 60_000,
      basisPoints: null,
    });
    const terms = { rules: [], terms: [flat('rec-2'), flat('tl')] };
    expect(await paid([recruiterRow], terms)).toEqual([['c', 'tl', 60_000]]);
    expect(await paid([tlRow], terms)).toEqual([['c', 'rec-2', 60_000]]);
  });

  it('a receipt pays each side its own earner: the Recruiter on the original, the Team Lead on the replacement', async () => {
    const { service, written } = world({
      joinings: {
        a: { stage: 'DROPPED' },
        c: { owner: 'rec-2', lines: [line(['2026-11-10'])] },
      },
      links: { a: 'c' },
      rules: [
        receiptsRule,
        { ...receiptsRule, id: 'rule-tl', roleScope: 'TL' },
      ],
      held: [{ joiningId: 'a', receiptOn: '2026-10-01', amountPaise: 1 }],
    });
    await service.raise(AGENCY_ID, NOW);
    expect(written()).toEqual([
      ['a', 'rec', '2026-11-10', 49_999],
      ['c', 'tl', '2026-11-10', 50_000],
    ]);
  });

  it('keeps raising a share for a later receipt after a billable drop, once each', async () => {
    const { service, written } = world({
      joinings: {
        a: { stage: 'DROPPED', lines: [line(['2026-10-10', '2026-11-10'])] },
      },
      held: [{ joiningId: 'a', receiptOn: '2026-10-10' }],
    });
    await service.raise(AGENCY_ID, NOW);
    expect(written()).toEqual([['a', 'rec', '2026-11-10', 50_000]]);
    // A second sweep and a payment that raises again write nothing twice.
    await service.raise(AGENCY_ID, NOW);
    await service.raiseOnPayment(AGENCY_ID, ['inv'], NOW);
    expect(written()).toHaveLength(1);
  });

  it('asks for drops only while the fee is owed, and for the joinings of filled seats', async () => {
    const { service, findJoinings } = world({ joinings: {} });
    await service.raise(AGENCY_ID, NOW);
    const [sweep] = findJoinings.mock.calls.map(([args]) =>
      JSON.stringify(args.where),
    );
    expect(sweep).toContain(
      JSON.stringify({
        OR: [
          JOINED_JOINING,
          DROPPED_BILLABLE_JOINING,
          {
            submission: {
              archivedAt: null,
              candidate: { archivedAt: null },
              requirement: { archivedAt: null },
            },
            replacementCases: { some: { status: 'FULFILLED' } },
          },
        ],
      }),
    );
  });

  it.each([
    ['the replacement’s invoice', { a: [], c: [line(['2026-11-10'])] }],
    ['the original’s invoice', { a: [line(['2026-11-10'])], c: [] }],
  ])(
    'a receipt on %s pays the original whose incentive stands, and nobody else',
    async (_name, lines) => {
      const over = {
        joinings: {
          a: { stage: 'DROPPED' as const, lines: lines.a },
          c: { owner: 'rec-2' as const, lines: lines.c },
        },
        links: { a: 'c' },
        held: [
          {
            joiningId: 'a',
            receiptOn: '2026-10-01',
            amountPaise: 1,
            topUpSeq: 0,
          },
        ],
      };
      for (const run of ['raise', 'raiseOnPayment'] as const) {
        const { service, written } = world(over);
        await (run === 'raise'
          ? service.raise(AGENCY_ID, NOW)
          : service.raiseOnPayment(AGENCY_ID, ['inv'], NOW));
        // One paisa of the share is held already.
        expect(written()).toEqual([['a', 'rec', '2026-11-10', 49_999]]);
      }
    },
  );

  it('pays the replacement when the original never had an incentive, on whichever invoice', async () => {
    for (const lines of [
      { a: [line(['2026-11-10'])], c: [] },
      { a: [], c: [line(['2026-11-10'])] },
    ]) {
      const { service, written } = world({
        joinings: {
          a: { stage: 'DROPPED', lines: lines.a },
          c: { owner: 'rec-2', lines: lines.c },
        },
        links: { a: 'c' },
      });
      await service.raise(AGENCY_ID, NOW);
      expect(written()).toEqual([['c', 'rec-2', '2026-11-10', 50_000]]);
    }
  });

  it('pays the first of three joinings of a seat only, and a job term the same way', async () => {
    const joinings: Record<string, Seated> = {
      a: { stage: 'DROPPED' },
      c: { stage: 'DROPPED', owner: 'rec-2' },
      d: { owner: 'rec-2', lines: [line(['2026-11-10'])] },
    };
    const links = { a: 'c', c: 'd' };
    const ruled = world({
      joinings,
      links,
      held: [{ joiningId: 'a', receiptOn: '2026-10-01', amountPaise: 1 }],
    });
    await ruled.service.raise(AGENCY_ID, NOW);
    expect(ruled.written()).toEqual([['a', 'rec', '2026-11-10', 49_999]]);
    // The whole seat is locked, so a raise that pays another joining of it waits (T-2435aa).
    expect(ruled.lock).toHaveBeenCalledOnce();
    expect([...(ruled.lock.mock.calls[0]?.[1] as string[])].sort()).toEqual([
      'a',
      'c',
      'd',
    ]);
    const termed = world({
      joinings,
      links,
      rules: [],
      terms: [percentTerm('rec'), percentTerm('rec-2')],
      held: [
        {
          joiningId: 'a',
          receiptOn: '2026-10-01',
          amountPaise: 1,
          ruleId: null,
        },
      ],
    });
    await termed.service.raise(AGENCY_ID, NOW);
    expect(termed.written()).toHaveLength(1);
    expect(termed.written()[0]?.slice(0, 3)).toEqual([
      'a',
      'rec',
      '2026-11-10',
    ]);
  });

  it('never raises a receipt a replacement was already paid for before the seat was linked', async () => {
    const { service, written } = world({
      joinings: {
        a: { stage: 'DROPPED' },
        c: { owner: 'rec-2', lines: [line(['2026-11-10', '2026-11-20'])] },
      },
      links: { a: 'c' },
      held: [
        { joiningId: 'a', receiptOn: '2026-10-01', amountPaise: 1 },
        { joiningId: 'c', recipientId: 'rec-2', receiptOn: '2026-11-10' },
      ],
    });
    await service.raise(AGENCY_ID, NOW);
    expect(written()).toEqual([['a', 'rec', '2026-11-20', 49_999]]);
  });

  it('pays nobody while the last joining of the seat dropped and its fee is not owed', async () => {
    const { service, written } = world({
      joinings: {
        a: { stage: 'DROPPED', lines: [line(['2026-11-10'])] },
        c: { stage: 'DROPPED', owner: 'rec-2' },
      },
      links: { a: 'c' },
      held: [{ joiningId: 'a', receiptOn: '2026-10-01', amountPaise: 1 }],
      notOwed: ['c'],
    });
    await service.raise(AGENCY_ID, NOW);
    expect(written()).toEqual([]);
  });

  it('counts the rest of a paid cut receipt row once: its fee is the one its first row holds', async () => {
    const { service, rows, start } = world({
      joinings: { a: { lines: [line(['2026-11-10', '2026-11-20'])] } },
      held: [
        {
          joiningId: 'a',
          receiptOn: '2026-11-10',
          amountPaise: 10_000,
          feePaise: 500_000,
        },
        {
          joiningId: 'a',
          receiptOn: '2026-11-10',
          amountPaise: 40_000,
          feePaise: 500_000,
          topUpSeq: 1,
          status: 'PENDING',
        },
      ],
    });
    await service.raise(AGENCY_ID, NOW);
    expect(rows.slice(start)).toEqual([
      expect.objectContaining({ amountPaise: 50_000, feePaise: 500_000 }),
    ]);
  });

  it('forecasts the seat’s receipts for the one who earns them, not for the replacement', async () => {
    const over = {
      joinings: {
        a: { stage: 'DROPPED' as const },
        c: { owner: 'rec-2' as const, lines: [line(['2026-11-20'])] },
      },
      links: { a: 'c' },
      held: [{ joiningId: 'a', receiptOn: '2026-10-01', amountPaise: 1 }],
    };
    const figures = async (id: Person, extra: object = {}) => {
      const buckets = {
        expectedPaise: 0,
        duePaise: 0,
        overduePaise: 0,
        heldPaise: 0,
        receivedPaise: 0,
        adjustedPaise: 0,
      };
      await world({ ...over, ...extra }).service.forecastOnReceipts(
        { id, agencyId: AGENCY_ID },
        '2026-11-25',
        buckets,
      );
      return [buckets.expectedPaise, buckets.duePaise];
    };
    expect(await figures('rec')).toEqual([50_000, 49_999]);
    expect(await figures('rec-2')).toEqual([0, 0]);
    const terms = {
      rules: [],
      terms: [percentTerm('rec'), percentTerm('rec-2')],
    };
    expect((await figures('rec', terms))[0]).toBe(50_000);
    expect(await figures('rec-2', terms)).toEqual([0, 0]);
  });

  it('a slab month counts a drop outside the period, and tops up when it is counted late', async () => {
    const first = world({
      joinings: { a: {}, b: { stage: 'DROPPED' } },
      rules: [slabRule],
    });
    await first.service.raise(AGENCY_ID, NOW);
    expect(JSON.stringify(first.findJoinings.mock.calls[0]?.[0])).toContain(
      JSON.stringify(SLAB_RAISABLE),
    );
    expect(first.rows).toEqual([
      expect.objectContaining({ joiningCount: 2, amountPaise: 400_000 }),
    ]);
    const late = world({
      joinings: { a: {}, b: { stage: 'DROPPED' } },
      rules: [slabRule],
      held: [{ joiningId: null as never, amountPaise: 100_000 }],
    });
    await late.service.raise(AGENCY_ID, NOW);
    expect(late.rows.slice(1)).toEqual([
      expect.objectContaining({ amountPaise: 300_000, topUpSeq: 1 }),
    ]);
  });

  it('tops up a closure-slab joining dropped outside the period, not one dropped inside it', async () => {
    const closure = {
      ...percentTerm('rec'),
      kind: 'CLOSURE_SLAB',
      basisPoints: null,
      slabs: [
        { fromJoinings: 1, amountPaise: 100_000 },
        { fromJoinings: 2, amountPaise: 200_000 },
      ],
    };
    for (const [cases, topped] of [
      [[], 1],
      [[{ status: 'OPEN', note: null }], 0],
    ] as const) {
      const { service, rows, prisma } = world({
        joinings: { a: { stage: 'DROPPED', cases: [...cases] } },
        rules: [],
        terms: [closure],
        held: [{ joiningId: 'a', ruleId: null, amountPaise: 100_000 }],
      });
      prisma.joining.count.mockResolvedValue(2);
      await service.raise(AGENCY_ID, NOW);
      expect(rows.slice(1)).toHaveLength(topped);
    }
  });

  it('raises nothing per joining for the third joining of a seat whose first incentive stands', async () => {
    const flat = {
      ...receiptsRule,
      kind: 'PER_JOINING',
      amountPaise: 100_000,
      onReceipts: false,
    };
    const run = async (status: string) => {
      const { service, rows } = world({
        joinings: { d: { owner: 'rec-2' } },
        links: { a: 'c', c: 'd' },
        rules: [flat],
        held: [{ joiningId: 'a', status }],
      });
      await service.raise(AGENCY_ID, NOW);
      return rows.slice(1).map((row) => row.joiningId);
    };
    expect(await run('PAID')).toEqual([]);
    // A rejected one does not hold the seat: the joining in it earns its own.
    expect(await run('REJECTED')).toEqual(['d']);
  });
});
