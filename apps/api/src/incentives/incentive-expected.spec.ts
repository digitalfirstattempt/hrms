import type { Role } from '@fa/shared';
import type { FeeRevisionsService } from '../clients/fee-revisions.service.js';
import { peopleScope } from '../common/data-scope.js';
import { BILLABLE_JOINING } from '../invoices/billable-page.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import {
  EXPECTED_READ_MAX,
  expectedIncentivesOf,
  expectedJoiningsWhere,
  expectedMoneyOf,
  loadExpectedJoiningsWhere,
  NOTHING_EXPECTED,
  type ExpectedIncentive,
  type ExpectedSeats,
} from './incentive-expected.js';
import { PER_JOINING_RAISABLE } from './incentive-sync.js';
import { RECEIPTS_JOINING } from './seat-earner.js';
import { readsIncentiveOf } from './incentive-price.js';
import { IncentiveRaiseService } from './incentive-raise.service.js';

const AGENCY = '00000000-0000-4000-8000-000000000001';
const day = (value: string) => new Date(`${value}T00:00:00Z`);
const NOW = new Date('2026-12-16T06:00:00Z');
const as = (role: Role, id: string) => ({ agencyId: AGENCY, id, role });
const RECRUITER = as('RECRUITER', 'rec');
const TL = as('TL', 'tl');
const MANAGER = as('MANAGER', 'mgr');
const OWNER = as('BOSS', 'boss');

const line = (
  settledPaise = 0,
  { feePaise = 5_000_000, totalPaise = 5_900_000, offsetPaise = 0 } = {},
) => ({
  id: 'line',
  feePaise,
  invoice: {
    totalPaise,
    settledPaise,
    offsetPaise,
    // What a filled seat reads of the line: not credited.
    creditDebitNotes: [],
    lines: [],
  },
});

/** A joining of 5 Dec with a client billed after 30 days at ₹50,000, not invoiced. */
const joining = (
  over: {
    id?: string;
    joiningDate?: string;
    owner?: Record<string, unknown>;
    client?: Record<string, unknown>;
    droppedOn?: string;
    replacementCases?: unknown[];
    invoiceLines?: unknown[];
    selectionLines?: unknown[];
  } = {},
) => ({
  id: over.id ?? 'join-1',
  joiningDate: day(over.joiningDate ?? '2026-12-05'),
  droppedOn: over.droppedOn ? day(over.droppedOn) : null,
  replacementCases: over.replacementCases ?? [],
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
  changes: [],
  submission: {
    requirementId: 'req-1',
    stageChanges: [],
    stage: over.droppedOn ? 'DROPPED' : 'JOINED',
    invoiceLines: over.selectionLines ?? [],
    owner: {
      id: 'rec',
      name: 'Deepa',
      role: 'RECRUITER',
      archivedAt: null,
      reportsToId: 'tl',
      reportsTo: {
        id: 'tl',
        name: 'Deepa Lead',
        role: 'TL',
        archivedAt: null,
        reportsToId: 'mgr',
      },
      userChanges: [],
      ...over.owner,
    },
    requirement: {
      payoutTerms: [],
      payoutTermChanges: [],
      approvalStatus: 'APPROVED',
      commercialStatus: 'APPROVED',
      feePaise: null,
      feePercentBp: null,
      replacementDays: null,
      feeCtcBasis: null,
      feeSlabs: null,
      paymentTermsDays: null,
      client: {
        id: 'client-1',
        feePaise: 5_000_000,
        billingDays: 30,
        serviceType: 'RECRUITMENT',
        sourcingFeePaise: null,
        sourcingFeeBasisPoints: null,
        sourcingFeeCtcBasis: null,
        feeCtcBasis: null,
        dropPayoutRule: 'FULL',
        ...over.client,
      },
    },
  },
});

const rule = (extra: Record<string, unknown> = {}) => ({
  id: 'rule-1',
  name: 'Flat rule',
  roleScope: 'RECRUITER',
  kind: 'PER_JOINING',
  amountPaise: 100_000,
  basisPoints: null,
  onReceipts: false,
  clientId: null,
  agencyId: AGENCY,
  activeFrom: day('2026-10-01'),
  createdBy: { id: 'boss', role: 'BOSS', archivedAt: null },
  slabs: [],
  ...extra,
});
const percent = (extra: Record<string, unknown> = {}) =>
  rule({
    name: 'Percent rule',
    kind: 'PERCENT_OF_FEE',
    amountPaise: null,
    basisPoints: 500,
    ...extra,
  });
const term = (extra: Record<string, unknown> = {}) => ({
  requirementId: 'req-1',
  userId: 'rec',
  kind: 'FLAT_PER_JOINING',
  amountPaise: 70_000,
  basisPoints: null,
  slabs: null,
  ...extra,
});
const percentTerm = (extra: Record<string, unknown> = {}) =>
  term({
    kind: 'PERCENT_OF_REVENUE',
    amountPaise: null,
    basisPoints: 300,
    ...extra,
  });
/** A row `loadLinkedSeats` reads: an open or paid incentive of the Recruiter's side. */
const standingRow = (
  joiningId: string,
  roleScope: 'RECRUITER' | 'TL' = 'RECRUITER',
) => ({
  joiningId,
  rule: { roleScope },
  recipient: { role: roleScope },
  createdAt: day('2026-12-01'),
});
const held = (extra: Record<string, unknown> = {}) => ({
  joiningId: 'join-1',
  recipientId: 'rec',
  ruleId: 'rule-1',
  receiptOn: null,
  ...extra,
});
describe('expectedIncentivesOf (T-2514, D-22514)', () => {
  const joinings = vi.fn();
  const rules = vi.fn();
  const incentives = vi.fn();
  const terms = vi.fn();
  const cases = vi.fn();
  const write = vi.fn();
  const applyInForce = vi.fn();
  // Any write is a method the mock answers with `write`, which must never be called.
  const model = (findMany: ReturnType<typeof vi.fn>) => ({
    findMany,
    create: write,
    createMany: write,
    createManyAndReturn: write,
    update: write,
    updateMany: write,
  });
  const prisma = {
    joining: model(joinings),
    incentiveRule: model(rules),
    replacementCase: model(cases),
    incentive: model(incentives),
    requirementPayoutTerm: model(terms),
    $transaction: write,
  } as unknown as PrismaService;
  const revisions = { applyInForce } as unknown as FeeRevisionsService;
  const expected = async (caller = RECRUITER, now = NOW) =>
    (
      await expectedIncentivesOf(prisma, revisions, caller, ['join-1'], now)
    ).get('join-1');

  beforeEach(() => {
    joinings.mockReset().mockResolvedValue([joining()]);
    rules.mockReset().mockResolvedValue([rule()]);
    incentives.mockReset().mockResolvedValue([]);
    terms.mockReset().mockResolvedValue([]);
    cases.mockReset().mockResolvedValue([]);
    applyInForce.mockReset().mockResolvedValue(new Map());
    write.mockReset();
  });
  afterEach(() => expect(write).not.toHaveBeenCalled());

  it('reads nothing for an empty page', async () => {
    const res = await expectedIncentivesOf(prisma, revisions, OWNER, [], NOW);
    expect(res.size).toBe(0);
    expect(joinings).not.toHaveBeenCalled();
  });

  it('shows a flat rule from the joining day with its amount and due day', async () => {
    expect(await expected()).toEqual([
      {
        recipient: { id: 'rec', name: 'Deepa', role: 'RECRUITER' },
        ruleName: 'Flat rule',
        state: 'EXPECTED',
        amountPaise: 100_000,
        dueOn: '2027-01-04',
        dueInDays: 19,
      },
    ]);
    expect(applyInForce).not.toHaveBeenCalled();
  });

  it('reads only the page’s joinings the raise still pays in the agency, dated today in India or earlier', async () => {
    // 20:00 UTC on the 16th is the 17th in India.
    await expected(OWNER, new Date('2026-12-16T20:00:00Z'));
    expect(joinings.mock.calls[0][0].where).toEqual({
      AND: [
        { id: { in: ['join-1'] } },
        { OR: [PER_JOINING_RAISABLE, RECEIPTS_JOINING] },
        { joiningDate: { lte: day('2026-12-17') } },
        { submission: { requirement: { client: { agencyId: AGENCY } } } },
      ],
    });
    joinings.mockResolvedValue([]);
    expect(await expected(OWNER)).toBeUndefined();
  });

  it('reads the agency’s live flat and percent rules, and the rows not lapsed', async () => {
    await expected();
    expect(rules.mock.calls[0][0].where).toEqual({
      agencyId: AGENCY,
      archivedAt: null,
      active: true,
      activeFrom: { lte: day('2026-12-16') },
      kind: { in: ['PER_JOINING', 'PERCENT_OF_FEE'] },
    });
    expect(incentives.mock.calls[0][0].where).toEqual({
      joiningId: { in: ['join-1'] },
      status: { not: 'LAPSED' },
    });
  });

  it.each([
    ['today', 0, '2026-12-05', '2026-12-16', null],
    ['due in the past, not swept yet', -11, '2026-12-05', '2026-12-05', null],
    ['no billing days', -11, '2026-12-05', '2026-12-05', 'none'],
  ])('counts the days to a due day: %s', async (_n, days, _j, dueOn, none) => {
    joinings.mockResolvedValue([
      joining({
        client: { billingDays: none ? null : dueOn === '2026-12-16' ? 11 : 0 },
      }),
    ]);
    expect((await expected())?.[0]).toMatchObject({
      state: 'EXPECTED',
      dueOn,
      dueInDays: days,
    });
  });

  describe('percent of the fee', () => {
    beforeEach(() => rules.mockResolvedValue([percent()]));

    it('prices the fee in force before the invoice, read once for the India day', async () => {
      applyInForce.mockImplementation(
        async (clients: { feePaise: number | null }[]) => {
          for (const c of clients) c.feePaise = 8_000_000;
          return new Map();
        },
      );
      expect((await expected())?.[0]).toMatchObject({
        state: 'EXPECTED',
        amountPaise: 400_000,
        dueOn: '2027-01-04',
      });
      expect(applyInForce).toHaveBeenCalledTimes(1);
      expect(applyInForce.mock.calls[0][1]).toBe('2026-12-16');
    });

    it('prices the invoiced fee once invoiced, on the joining’s line, else its selection’s', async () => {
      joinings.mockResolvedValue([
        joining({ invoiceLines: [line(0, { feePaise: 6_000_000 })] }),
      ]);
      expect((await expected())?.[0].amountPaise).toBe(300_000);
      joinings.mockResolvedValue([
        joining({ selectionLines: [line(0, { feePaise: 4_000_000 })] }),
      ]);
      expect((await expected())?.[0].amountPaise).toBe(200_000);
      expect(applyInForce).not.toHaveBeenCalled();
    });

    it('says there is no fee yet instead of hiding the candidate or showing ₹0', async () => {
      joinings.mockResolvedValue([joining({ client: { feePaise: null } })]);
      expect((await expected())?.[0]).toMatchObject({
        state: 'NO_FEE',
        amountPaise: null,
        dueOn: null,
        dueInDays: null,
      });
    });

    it('shows nothing when the share rounds to nothing', async () => {
      rules.mockResolvedValue([percent({ basisPoints: 1 })]);
      joinings.mockResolvedValue([joining({ client: { feePaise: 100 } })]);
      expect(await expected()).toBeUndefined();
    });
  });

  describe('paid on the client’s money', () => {
    beforeEach(() => rules.mockResolvedValue([percent({ onReceipts: true })]));

    it.each([
      ['not invoiced', [], 250_000],
      ['invoiced, nothing received', [line(0)], 250_000],
      ['half received: the rest only', [line(2_950_000)], 125_000],
    ])('waits for the client: %s', async (_name, invoiceLines, amountPaise) => {
      joinings.mockResolvedValue([joining({ invoiceLines })]);
      expect(await expected()).toEqual([
        expect.objectContaining({
          state: 'WAITS_FOR_CLIENT',
          amountPaise,
          dueOn: null,
          dueInDays: null,
        }),
      ]);
    });

    it('shows nothing once the client has paid all of it or it was credited', async () => {
      for (const paid of [
        line(5_900_000),
        line(0, { offsetPaise: 5_900_000 }),
      ]) {
        joinings.mockResolvedValue([joining({ invoiceLines: [paid] })]);
        expect(await expected()).toBeUndefined();
      }
    });

    it('says there is no fee for a line of ₹0 or no fee at all', async () => {
      joinings.mockResolvedValue([
        joining({ invoiceLines: [line(0, { feePaise: 0 })] }),
      ]);
      expect((await expected())?.[0].state).toBe('NO_FEE');
      joinings.mockResolvedValue([joining({ client: { feePaise: null } })]);
      expect((await expected())?.[0].state).toBe('NO_FEE');
    });

    it('keeps the rest beside a receipt row, and nothing beside a row for the whole joining', async () => {
      joinings.mockResolvedValue([
        joining({ invoiceLines: [line(2_950_000)] }),
      ]);
      incentives.mockResolvedValue([held({ receiptOn: day('2026-12-10') })]);
      expect((await expected())?.[0].amountPaise).toBe(125_000);
      incentives.mockResolvedValue([held()]);
      expect(await expected()).toBeUndefined();
    });

    it('works the same for a percent job term', async () => {
      terms.mockResolvedValue([percentTerm()]);
      expect(await expected()).toEqual([
        expect.objectContaining({
          ruleName: 'Job term',
          state: 'WAITS_FOR_CLIENT',
          amountPaise: 150_000,
        }),
      ]);
      incentives.mockResolvedValue([held({ ruleId: null })]);
      expect(await expected()).toBeUndefined();
    });

    it('is nothing for a percent job term with no percent set', async () => {
      terms.mockResolvedValue([percentTerm({ basisPoints: null })]);
      expect(await expected()).toBeUndefined();
    });
  });

  describe('job terms', () => {
    it('a flat term prices the joining instead of every rule', async () => {
      terms.mockResolvedValue([term()]);
      rules.mockResolvedValue([rule(), percent({ id: 'rule-2' })]);
      expect(await expected()).toEqual([
        expect.objectContaining({
          ruleName: 'Job term',
          state: 'EXPECTED',
          amountPaise: 70_000,
          dueOn: '2027-01-04',
        }),
      ]);
    });

    it('a closure slab has no amount per candidate (slabJoiningIds labels it), and no rule steps in', async () => {
      terms.mockResolvedValue([
        term({
          kind: 'CLOSURE_SLAB',
          amountPaise: null,
          slabs: [{ fromJoinings: 1, amountPaise: 1_000 }],
        }),
      ]);
      expect(await expected()).toBeUndefined();
    });

    it('is only for the person it names: the Team Lead keeps the rule', async () => {
      terms.mockResolvedValue([term()]);
      rules.mockResolvedValue([rule({ roleScope: 'TL' })]);
      expect((await expected(OWNER))?.map((l) => l.ruleName)).toEqual([
        'Job term',
        'Flat rule',
      ]);
    });

    it('stops at the months the raise still reads (12 back)', async () => {
      terms.mockResolvedValue([term()]);
      joinings.mockResolvedValue([joining({ joiningDate: '2025-12-01' })]);
      expect(await expected()).toHaveLength(1);
      joinings.mockResolvedValue([joining({ joiningDate: '2025-11-30' })]);
      expect(await expected()).toBeUndefined();
    });

    it('any row the person has on the joining takes its place, another person’s does not', async () => {
      terms.mockResolvedValue([term()]);
      incentives.mockResolvedValue([held({ ruleId: 'another' })]);
      expect(await expected()).toBeUndefined();
      incentives.mockResolvedValue([held({ recipientId: 'tl' })]);
      expect(await expected()).toHaveLength(1);
    });
  });

  describe('who and which rule, as the raise', () => {
    it('is nothing with a rule for another client, a later first day, or a creator who does not cover the person', async () => {
      for (const other of [
        { clientId: 'client-2' },
        { activeFrom: day('2026-12-06') },
        { createdBy: { id: 'mgr-2', role: 'MANAGER', archivedAt: null } },
        { createdBy: { id: 'boss', role: 'BOSS', archivedAt: new Date() } },
        { amountPaise: null },
      ]) {
        rules.mockResolvedValue([rule(other)]);
        expect(await expected()).toBeUndefined();
      }
      for (const same of [
        { clientId: 'client-1' },
        { activeFrom: day('2026-12-05') },
        { createdBy: { id: 'mgr', role: 'MANAGER', archivedAt: null } },
      ]) {
        rules.mockResolvedValue([rule(same)]);
        expect(await expected()).toHaveLength(1);
      }
    });

    it('is nothing for an archived recruiter or an owner who is not one, and reads no rule then', async () => {
      for (const owner of [{ archivedAt: new Date() }, { role: 'MANAGER' }]) {
        rules.mockClear();
        joinings.mockResolvedValue([
          joining({ owner: { ...owner, reportsTo: null } }),
        ]);
        expect(await expected(OWNER)).toBeUndefined();
        expect(rules).not.toHaveBeenCalled();
      }
    });

    it('is nothing for a joining whose seat has a standing incentive, however far back in the chain (T-2544)', async () => {
      // join-1 replaced c, which replaced a; a's incentive stands.
      const chain = () =>
        cases
          .mockResolvedValueOnce([
            { originalJoiningId: 'c', replacementJoiningId: 'join-1' },
          ])
          .mockResolvedValueOnce([
            { originalJoiningId: 'a', replacementJoiningId: 'c' },
          ]);
      const standing = (ids: string[]) =>
        incentives.mockImplementation(
          ({ where }: { where: { status: { in?: string[] } } }) =>
            Promise.resolve(
              where.status.in ? ids.map((id) => standingRow(id)) : [],
            ),
        );
      chain();
      standing(['a']);
      expect(await expected()).toBeUndefined();
      chain();
      standing([]);
      expect(await expected()).toHaveLength(1);
      terms.mockResolvedValue([term()]);
      chain();
      standing(['a']);
      expect(await expected()).toBeUndefined();
    });
  });

  describe('a dropped joining (T-2544)', () => {
    const dropped = (over: Parameters<typeof joining>[0] = {}) =>
      joining({ droppedOn: '2026-12-10', ...over });

    it('expects the full incentive for a drop outside the period, whatever the client’s drop payout rule', async () => {
      for (const dropPayoutRule of ['ZERO', 'PRO_RATA', 'FULL']) {
        joinings.mockResolvedValue([
          dropped({ client: { dropPayoutRule }, replacementCases: [] }),
        ]);
        expect(await expected()).toEqual([
          expect.objectContaining({
            state: 'EXPECTED',
            amountPaise: 100_000,
            dueOn: '2027-01-04',
          }),
        ]);
      }
    });

    it('expects nothing more once it is raised', async () => {
      joinings.mockResolvedValue([dropped()]);
      incentives.mockResolvedValue([held()]);
      expect(await expected()).toBeUndefined();
    });

    it('expects the cut amount for a Pro rata drop inside the period, and no receipts', async () => {
      const inside = dropped({
        client: { dropPayoutRule: 'PRO_RATA' },
        replacementCases: [{ status: 'OPEN', note: null }],
      });
      // Dropped on day 5 of 50 days: a tenth is kept.
      (
        inside.submission.requirement as { replacementDays: number | null }
      ).replacementDays = 50;
      joinings.mockResolvedValue([inside]);
      expect(await expected()).toEqual([
        expect.objectContaining({ amountPaise: 10_000 }),
      ]);
      rules.mockResolvedValue([percent({ onReceipts: true })]);
      expect(await expected()).toBeUndefined();
    });

    it('still waits for the client’s money on a drop whose fee is owed: outside the period, or inside it at a Full client', async () => {
      rules.mockResolvedValue([percent({ onReceipts: true })]);
      for (const over of [
        { client: { dropPayoutRule: 'ZERO' }, replacementCases: [] },
        { replacementCases: [{ status: 'OPEN', note: null }] },
      ]) {
        joinings.mockResolvedValue([dropped(over)]);
        expect(await expected()).toEqual([
          expect.objectContaining({
            state: 'WAITS_FOR_CLIENT',
            amountPaise: 250_000,
          }),
        ]);
      }
    });

    it('a replaced joining whose incentive stands waits on the seat’s invoice, and has no per-joining amount left', async () => {
      const replaced = dropped({
        replacementCases: [{ status: 'FULFILLED', note: null }],
      });
      cases.mockResolvedValue([
        { originalJoiningId: 'join-1', replacementJoiningId: 'c' },
      ]);
      incentives.mockImplementation(
        ({ where }: { where: { status: { in?: string[] } } }) =>
          Promise.resolve(where.status.in ? [standingRow('join-1')] : []),
      );
      // The client is billed 80,000 rupees on the replacement's invoice, not on this one's.
      joinings.mockImplementation(
        ({ select }: { select: Record<string, unknown> }) =>
          Promise.resolve(
            select.joiningDate
              ? [replaced]
              : select.submission
                ? [
                    {
                      id: 'join-1',
                      invoiceLines: [],
                      submission: { invoiceLines: [] },
                    },
                    {
                      id: 'c',
                      invoiceLines: [line(0, { feePaise: 8_000_000 })],
                      submission: { invoiceLines: [] },
                    },
                  ]
                : [{ id: 'c' }],
          ),
      );
      rules.mockResolvedValue([rule(), percent({ onReceipts: true })]);
      expect(await expected()).toEqual([
        expect.objectContaining({
          state: 'WAITS_FOR_CLIENT',
          amountPaise: 400_000,
        }),
      ]);
    });
  });

  it('a raised row replaces the expected one of its rule only, never both', async () => {
    rules.mockResolvedValue([
      rule(),
      rule({ id: 'rule-2', name: 'Second rule', amountPaise: 20_000 }),
    ]);
    incentives.mockResolvedValue([held()]);
    expect((await expected())?.map((l) => l.ruleName)).toEqual(['Second rule']);
    // One row per rule and joining, whoever it was raised for: a new owner does not earn it again.
    incentives.mockResolvedValue([
      held({ recipientId: 'old-owner' }),
      held({ ruleId: 'rule-2' }),
    ]);
    expect(await expected()).toBeUndefined();
  });

  describe('who reads it', () => {
    beforeEach(() =>
      rules.mockResolvedValue([
        rule(),
        rule({ id: 'rule-2', name: 'TL rule', roleScope: 'TL' }),
      ]),
    );

    it.each([
      ['the RECRUITER: their own', RECRUITER, ['Flat rule']],
      ['another RECRUITER', as('RECRUITER', 'rec-2'), []],
      ['the TL: the team’s and their own', TL, ['Flat rule', 'TL rule']],
      ['another TL', as('TL', 'tl-2'), []],
      ['a MANAGER, on their client', MANAGER, ['Flat rule', 'TL rule']],
      ['the BOSS', OWNER, ['Flat rule', 'TL rule']],
      ['ACCOUNTS: raised ones only', as('ACCOUNTS', 'acc'), []],
    ])('%s', async (_name, caller, names) => {
      expect(((await expected(caller)) ?? []).map((l) => l.ruleName)).toEqual(
        names,
      );
    });

    it('My incentives limits a Manager to their own chain', async () => {
      const mine = async (id: string) =>
        (
          await expectedIncentivesOf(
            prisma,
            revisions,
            as('MANAGER', id),
            ['join-1'],
            NOW,
            readsIncentiveOf,
          )
        ).size;
      expect(await mine('mgr')).toBe(1);
      expect(await mine('mgr-2')).toBe(0);
    });
  });

  it.each([1, 25])(
    'runs the same few queries for %i joinings (no N+1)',
    async (count) => {
      const ids = Array.from({ length: count }, (_, i) => `join-${i}`);
      joinings.mockResolvedValue(ids.map((id) => joining({ id })));
      rules.mockResolvedValue([percent()]);
      const res = await expectedIncentivesOf(
        prisma,
        revisions,
        RECRUITER,
        ids,
        NOW,
      );
      expect(res.size).toBe(count);
      for (const read of [
        joinings,
        rules,
        incentives,
        terms,
        cases,
        applyInForce,
      ]) {
        expect(read).toHaveBeenCalledTimes(1);
      }
    },
  );

  // The one price and due day: what is shown until the due day is the row the raise then writes.
  it.each([
    ['a flat rule', [rule()], []],
    ['a percent rule', [percent()], []],
    ['a flat job term', [], [term()]],
  ])('equals the row raised on the due day: %s', async (_n, live, jobTerms) => {
    rules.mockResolvedValue(live);
    terms.mockResolvedValue(jobTerms);
    const [shown] = (await expected()) ?? [];
    const created = vi.fn().mockResolvedValue([]);
    const raiser = new IncentiveRaiseService(
      {
        incentiveRule: { findMany: vi.fn().mockResolvedValue(live) },
        replacementCase: { findMany: vi.fn().mockResolvedValue([]) },
        requirementPayoutTerm: {
          findMany: vi.fn().mockResolvedValue(jobTerms),
        },
        joining: {
          // The receipts pass of the term sweep finds nothing.
          findMany: vi.fn((args: { select: { annualCtcPaise?: boolean } }) =>
            Promise.resolve(args.select.annualCtcPaise ? [joining()] : []),
          ),
        },
        incentive: { findMany: vi.fn().mockResolvedValue([]) },
        invoice: { fields: { totalPaise: 'totalPaise' } },
        $transaction: (fn: (tx: unknown) => unknown) =>
          fn({ incentive: { createManyAndReturn: created } }),
      } as unknown as PrismaService,
      revisions,
    );
    await raiser.raise(AGENCY, new Date('2027-01-03T06:00:00Z'));
    expect(created).not.toHaveBeenCalled();
    await raiser.raise(AGENCY, new Date('2027-01-04T06:00:00Z'));
    expect(created).toHaveBeenCalledTimes(1);
    expect(created.mock.calls[0][0].data).toEqual([
      expect.objectContaining({
        recipientId: shown.recipient.id,
        ruleName: shown.ruleName,
        amountPaise: shown.amountPaise,
        dueOn: day(shown.dueOn as string),
      }),
    ]);
  });
});

describe('expectedMoneyOf', () => {
  const one = (over: Partial<ExpectedIncentive> = {}): ExpectedIncentive => ({
    recipient: { id: 'rec', name: 'Deepa', role: 'RECRUITER' },
    ruleName: 'R',
    state: 'EXPECTED',
    amountPaise: 100,
    dueOn: '2026-12-20',
    dueInDays: 4,
    ...over,
  });
  const waits = one({
    state: 'WAITS_FOR_CLIENT',
    amountPaise: 50,
    dueOn: null,
    dueInDays: null,
  });
  const noFee = one({
    state: 'NO_FEE',
    amountPaise: null,
    dueOn: null,
    dueInDays: null,
  });

  it('is all null with nothing expected', () => {
    expect(expectedMoneyOf(undefined)).toEqual(NOTHING_EXPECTED);
    expect(expectedMoneyOf([])).toEqual(NOTHING_EXPECTED);
  });

  it('adds the dated amounts under the earliest due day and keeps what waits for the client apart', () => {
    expect(
      expectedMoneyOf([
        waits,
        one(),
        noFee,
        one({ dueOn: '2026-12-10', dueInDays: -6 }),
        waits,
      ]),
    ).toEqual({
      expectedPaise: 200,
      expectedDueOn: '2026-12-10',
      expectedDueInDays: -6,
      expectedState: 'EXPECTED',
      expectedWaitingPaise: 100,
    });
  });

  it('has nothing waiting beside a dated amount when no source waits for the client', () => {
    expect(expectedMoneyOf([one(), noFee])).toEqual({
      expectedPaise: 100,
      expectedDueOn: '2026-12-20',
      expectedDueInDays: 4,
      expectedState: 'EXPECTED',
      expectedWaitingPaise: null,
    });
  });

  it('gives an amount that only waits for the client once, with no due day', () => {
    expect(expectedMoneyOf([noFee, waits])).toEqual({
      expectedPaise: 50,
      expectedDueOn: null,
      expectedDueInDays: null,
      expectedState: 'WAITS_FOR_CLIENT',
      expectedWaitingPaise: null,
    });
  });

  it('has no amount, not 0, while no fee is set', () => {
    expect(expectedMoneyOf([noFee])).toMatchObject({
      expectedPaise: null,
      expectedState: 'NO_FEE',
      expectedWaitingPaise: null,
    });
  });
});

/**
 * The list's `where`. That it matches `expectedIncentivesOf` row for row was checked against Postgres with random rules,
 * terms, rows and replacements (T-2514); these pin its parts.
 */
describe('expectedJoiningsWhere', () => {
  const fields = { totalPaise: 'total' } as never;
  const NO_SEATS: ExpectedSeats = {
    linked: [],
    settled: { RECRUITER: [], TL: [] },
    receipts: { RECRUITER: [], TL: [] },
  };
  const where = (
    caller: ReturnType<typeof as>,
    rules: unknown[],
    terms: unknown[] = [],
    seats: ExpectedSeats = NO_SEATS,
  ) =>
    JSON.stringify(
      expectedJoiningsWhere(
        caller,
        rules as never,
        terms as never,
        seats,
        '2026-12-16',
        fields,
      ),
    );
  const flat = {
    requirementId: 'req-1',
    userId: 'rec',
    kind: 'FLAT_PER_JOINING',
    role: 'RECRUITER',
  };

  it('matches nothing with no rule and no term, or only a rule whose creator covers nobody', () => {
    const nothing = JSON.stringify({ id: { in: [] } });
    expect(where(OWNER, [])).toBe(nothing);
    for (const createdBy of [
      { id: 'boss', role: 'BOSS', archivedAt: new Date() },
      { id: 'tl', role: 'TL', archivedAt: null },
    ]) {
      expect(where(OWNER, [rule({ createdBy })])).toBe(nothing);
    }
    expect(where(OWNER, [], [{ ...flat, kind: 'CLOSURE_SLAB' }])).toBe(nothing);
  });

  it('is the joinings the raise still pays, dated today or earlier, in the agency, with no row of the rule', () => {
    const parts = expectedJoiningsWhere(
      OWNER,
      [rule()] as never,
      [],
      NO_SEATS,
      '2026-12-16',
      fields,
    ).AND as unknown[];
    expect(parts.slice(0, 3)).toEqual([
      { joiningDate: { lte: day('2026-12-16') } },
      { submission: { requirement: { client: { agencyId: AGENCY } } } },
      { OR: [PER_JOINING_RAISABLE] },
    ]);
    expect(where(OWNER, [rule()])).toContain(
      '"incentives":{"none":{"ruleId":"rule-1","status":{"not":"LAPSED"}}}',
    );
  });

  it.each([RECRUITER, TL, MANAGER])(
    'keeps $role to the people of incentiveScope',
    (caller) => {
      expect(where(caller, [rule()])).toContain(
        JSON.stringify(peopleScope(caller)),
      );
    },
  );

  it('limits a Manager’s rule to their chain, on both sides', () => {
    const createdBy = { id: 'mgr-9', role: 'MANAGER', archivedAt: null };
    expect(where(OWNER, [rule({ createdBy })])).toContain(
      '{"OR":[{"reportsToId":"mgr-9"},{"reportsTo":{"reportsToId":"mgr-9"}}]}',
    );
    const tlSide = where(OWNER, [rule({ createdBy, roleScope: 'TL' })]);
    expect(tlSide).toContain('{"reportsToId":"mgr-9"}');
    expect(tlSide).not.toContain('"reportsTo":{"reportsToId":"mgr-9"}');
  });

  it('leaves a job with a term for the person to the term, a closure slab too', () => {
    const closure = where(OWNER, [rule()], [{ ...flat, kind: 'CLOSURE_SLAB' }]);
    expect(closure).toContain(
      '{"NOT":{"OR":[{"submission":{"requirementId":{"in":["req-1"]},"ownerId":"rec"}}]}}',
    );
    expect(closure).not.toContain('"recipientId"');
    const both = where(OWNER, [], [flat, { ...flat, requirementId: 'req-2' }]);
    expect(both).toContain('"requirementId":{"in":["req-1","req-2"]}');
    expect(both).toContain('"none":{"recipientId":"rec"');
    // 12 months back, as the term pass.
    expect(both).toContain('"gte":"2025-12-01');
  });

  it('finds a Team Lead’s term through their Recruiters', () => {
    expect(where(OWNER, [], [{ ...flat, userId: 'tl', role: 'TL' }])).toContain(
      '"owner":{"reportsToId":"tl"}',
    );
  });

  it('asks of a receipts basis only that no whole row is there and the client still owes', () => {
    const receipts = where(OWNER, [percent({ onReceipts: true })]);
    expect(receipts).toContain('"receiptOn":null');
    expect(receipts).toContain('"settledPaise":{"gte":"total"}');
    expect(where(OWNER, [percent()])).not.toContain('settledPaise');
    expect(
      where(OWNER, [], [{ ...flat, kind: 'PERCENT_OF_REVENUE' }]),
    ).toContain('"settledPaise":{"gte":"total"}');
  });

  it('leaves the settled joinings of filled seats out per joining, and takes only the earner of a seat on receipts (T-2544)', () => {
    const seats = {
      linked: ['a', 'c', 'd'],
      settled: { RECRUITER: ['a', 'c'], TL: ['a'] },
      receipts: { RECRUITER: ['a'], TL: ['d'] },
    };
    for (const perJoining of [
      where(OWNER, [rule()], [], seats),
      where(OWNER, [], [flat], seats),
    ]) {
      expect(perJoining).toContain('{"id":{"notIn":["a","c"]}}');
      expect(perJoining).not.toContain('settledPaise');
    }
    const receipts = where(OWNER, [percent({ onReceipts: true })], [], seats);
    expect(receipts).toContain('{"id":{"notIn":["a","c","d"]}}');
    expect(receipts).toContain('{"id":{"in":["a"]}}');
    // The Team Lead's side has its own settled joinings and earner.
    const tlSide = where(
      OWNER,
      [
        rule({ roleScope: 'TL' }),
        percent({ roleScope: 'TL', onReceipts: true }),
      ],
      [],
      seats,
    );
    expect(tlSide).toContain('{"id":{"notIn":["a"]}}');
    expect(tlSide).toContain('{"id":{"in":["d"]}}');
    expect(tlSide).not.toContain('{"id":{"notIn":["a","c"]}}');
    // A replaced joining is read only as the earner of a side.
    expect(tlSide).toContain('{"id":{"in":["a","d"]}}');
    // Only a drop whose fee is owed waits for the client.
    expect(receipts).toContain(JSON.stringify(BILLABLE_JOINING));
  });

  it('loads rules, terms and filled seats in bounded reads of the caller’s agency and people', async () => {
    const read = () => vi.fn().mockResolvedValue([]);
    const [rules, terms, cases, incentives, joinings] = [
      read(),
      read(),
      read(),
      read(),
      read(),
    ];
    rules.mockResolvedValue([rule()]);
    terms.mockResolvedValue([
      { ...flat, user: { role: 'RECRUITER' } },
      { ...flat, userId: null, user: null },
    ]);
    const link = (
      original: string,
      replacement: string,
      stage = 'DROPPED',
    ) => ({
      originalJoiningId: original,
      replacementJoiningId: replacement,
      originalJoining: { submission: { stage } },
    });
    // a -> c -> d where a's incentive stands; p -> q where none does and q's invoice is paid.
    cases.mockResolvedValue([link('a', 'c'), link('c', 'd'), link('p', 'q')]);
    incentives.mockResolvedValue([standingRow('a')]);
    const billed = (id: string, invoiceLines: unknown[] = []) => ({
      id,
      invoiceLines,
      submission: { invoiceLines: [] },
    });
    joinings.mockImplementation(
      ({ select }: { select: Record<string, unknown> }) =>
        Promise.resolve(
          // `loadSlabSeats` asks for the logs of the seat; no slab was raised here.
          select.changes || select.annualCtcPaise
            ? []
            : select.submission
              ? [
                  billed('a'),
                  billed('c'),
                  billed('d', [line(0)]),
                  billed('q', [line(5_900_000)]),
                ]
              : [{ id: 'd' }, { id: 'q' }],
        ),
    );
    const res = await loadExpectedJoiningsWhere(
      {
        incentiveRule: { findMany: rules },
        requirementPayoutTerm: { findMany: terms },
        replacementCase: { findMany: cases },
        incentive: { findMany: incentives },
        joining: { findMany: joinings },
        invoice: { fields },
      } as unknown as PrismaService,
      { applyInForce: vi.fn().mockResolvedValue(new Map()) },
      TL,
      NOW,
    );
    expect(res).toEqual(
      expectedJoiningsWhere(
        TL,
        [rule()] as never,
        [flat] as never,
        {
          linked: ['a', 'c', 'd', 'p', 'q'],
          settled: {
            RECRUITER: ['a', 'c', 'd', 'p'],
            // Only the Recruiter's incentive stands on a: the Team Lead still earns on d.
            TL: ['a', 'c', 'p'],
          },
          receipts: { RECRUITER: ['a'], TL: ['d'] },
        },
        '2026-12-16',
        fields,
      ),
    );
    expect(terms.mock.calls[0][0]).toMatchObject({
      take: EXPECTED_READ_MAX,
      where: {
        user: {
          AND: [
            peopleScope(TL),
            { role: { in: ['RECRUITER', 'TL'] }, archivedAt: null },
          ],
        },
        requirement: { client: { agencyId: AGENCY } },
      },
    });
    expect(cases.mock.calls[0][0]).toMatchObject({
      take: EXPECTED_READ_MAX,
      where: { status: 'FULFILLED' },
    });
    expect(JSON.stringify(cases.mock.calls[0][0].where)).toContain(AGENCY);
  });
});
