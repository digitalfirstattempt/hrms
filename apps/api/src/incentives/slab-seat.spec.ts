import type { Stage } from '@fa/shared';
import { describe, expect, it } from 'vitest';
import type { FeeRevisionsService } from '../clients/fee-revisions.service.js';
import { monthStartOf } from '../common/date-only.js';
import type { Prisma } from '../generated/prisma/client.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import {
  claimSeats,
  expectedIncentivesOf,
  loadExpectedJoiningsWhere,
} from './incentive-expected.js';
import {
  IncentiveRaiseService,
  seatHeldNote,
  SLAB_TOP_UP_NOTE,
} from './incentive-raise.service.js';
import {
  DROP_DAY_OUTSIDE_NOTE,
  DROP_RULE_LAPSE_REASON,
  releaseIncentiveHold,
} from './incentive-sync.js';
import { loadLinkedSeats } from './seat-earner.js';
import { slabJoiningIds } from './slab-membership.js';
import {
  restoreAfterSlab,
  settleSeatIncentives,
  SLAB_GONE_NOTE,
  slabIncentiveIdsOf,
} from './slab-seat.js';

/**
 * One seat counts once per side in monthly slabs (T-2544a, D-22550), over real sweeps: a small in-memory store that
 * answers the `where`s of the raise, the slab label and the expected amounts, so what is asserted is the rows written.
 */
type Row = Record<string, unknown>;
const AGENCY = '00000000-0000-4000-8000-000000000001';
const at = (day: string) => new Date(`${day}T00:00:00.000Z`);
const noon = (day: string) => new Date(`${day}T06:30:00.000Z`);
const plain = (value: unknown) =>
  value instanceof Date ? value.getTime() : (value ?? null);

const OPS: Record<string, (has: unknown, arg: unknown) => boolean> = {
  in: (has, arg) => (arg as unknown[]).map(plain).includes(plain(has)),
  notIn: (has, arg) => !(arg as unknown[]).map(plain).includes(plain(has)),
  not: (has, arg) => plain(has) !== plain(arg),
  gte: (has, arg) => Number(plain(has)) >= Number(plain(arg)),
  gt: (has, arg) => Number(plain(has)) > Number(plain(arg)),
  lte: (has, arg) => Number(plain(has)) <= Number(plain(arg)),
  lt: (has, arg) => Number(plain(has)) < Number(plain(arg)),
  some: (has, arg) => (has as Row[]).some((r) => matches(r, arg as Row)),
  none: (has, arg) => !(has as Row[]).some((r) => matches(r, arg as Row)),
  every: (has, arg) => (has as Row[]).every((r) => matches(r, arg as Row)),
  is: (has, arg) => has !== null && matches(has as Row, arg as Row),
};

function matches(row: Row, where: Row): boolean {
  return Object.entries(where).every(([key, want]) => {
    if (want === undefined) return true;
    if (key === 'AND') return (want as Row[]).every((w) => matches(row, w));
    if (key === 'OR') return (want as Row[]).some((w) => matches(row, w));
    if (key === 'NOT') return !matches(row, want as Row);
    if (!(key in row)) throw new Error(`The store has no column ${key}`);
    const has = row[key];
    if (want === null || typeof want !== 'object' || want instanceof Date) {
      return plain(has) === plain(want);
    }
    const ops = Object.entries(want as Row);
    if (ops.length > 0 && ops.every(([op]) => op in OPS)) {
      return ops.every(([op, arg]) => OPS[op]!(has, arg));
    }
    return has !== null && matches(has as Row, want as Row);
  });
}

const PAY = 1_000_000;
/** ₹10,000 a joining from the first, ₹20,000 from the third. */
const TIERS = [
  { fromJoinings: 1, amountPaise: PAY },
  { fromJoinings: 3, amountPaise: 2 * PAY },
];
const boss = { id: 'boss', role: 'BOSS', archivedAt: null };

type RuleOver = {
  id?: string;
  roleScope?: 'RECRUITER' | 'TL';
  kind?: 'SLAB' | 'PER_JOINING' | 'PERCENT_OF_FEE';
  basisPoints?: number;
  onReceipts?: boolean;
  clientId?: string | null;
  activeFrom?: string;
  slabs?: typeof TIERS;
};
type Person = 'rec' | 'rec-2';

function world(opts: { rules?: RuleOver[]; dropRule?: string } = {}) {
  const incentives: Row[] = [];
  const events: Row[] = [];
  const cases: Row[] = [];
  const terms: Row[] = [];
  const termChanges: Row[] = [];
  const joinings = new Map<string, Row>();
  const lead = (id: string) => ({
    id,
    agencyId: AGENCY,
    name: 'Deepa Lead',
    role: 'TL',
    archivedAt: null,
    reportsToId: 'mgr',
  });
  const people: Record<string, Row> = {};
  for (const id of ['rec', 'rec-2']) {
    people[id] = {
      id,
      agencyId: AGENCY,
      name: 'Deepa',
      role: 'RECRUITER',
      archivedAt: null,
      reportsToId: 'tl',
      reportsTo: lead('tl'),
      userChanges: [],
    };
  }
  const rules = (opts.rules ?? [{}]).map((rule): Row => ({
    id: 'rule',
    name: 'Deepa slab',
    roleScope: 'RECRUITER',
    kind: 'SLAB',
    amountPaise: rule.kind === 'PER_JOINING' ? PAY : null,
    basisPoints: null,
    onReceipts: false,
    clientId: null,
    agencyId: AGENCY,
    archivedAt: null,
    active: true,
    createdBy: boss,
    slabs: TIERS,
    changes: [],
    createdAt: noon('2026-01-01'),
    ...rule,
    activeFrom: at(rule.activeFrom ?? '2026-01-01'),
  }));
  const requirement: Row = {
    id: 'job',
    clientId: 'client',
    archivedAt: null,
    approvalStatus: 'APPROVED',
    commercialStatus: 'APPROVED',
    feePaise: null,
    feePercentBp: null,
    replacementDays: 90,
    feeCtcBasis: null,
    feeSlabs: null,
    paymentTermsDays: null,
    payoutTerms: terms,
    payoutTermChanges: termChanges,
    client: {
      id: 'client',
      agencyId: AGENCY,
      feePaise: 5_000_000,
      billingDays: 0,
      dropPayoutRule: opts.dropRule ?? 'ZERO',
    },
  };

  const select = (rows: Row[], of?: Row): Row[] =>
    rows.map((row) => {
      const read = { ...row };
      for (const [key, sub] of Object.entries(of ?? {})) {
        const where = (sub as { where?: Row }).where;
        if (where && Array.isArray(row[key])) {
          read[key] = (row[key] as Row[]).filter((r) => matches(r, where));
        }
      }
      return read;
    });
  const table = (rows: () => Row[]) => ({
    findMany: ({
      where = {},
      select: of,
      orderBy,
      cursor,
      skip = 0,
      take,
    }: {
      where?: Row;
      select?: Row;
      orderBy?: Row | Row[];
      cursor?: { id: string };
      skip?: number;
      take?: number;
    }) => {
      const found = rows().filter((r) => matches(r, where));
      const keys = [orderBy ?? []].flat().flatMap((o) => Object.keys(o));
      found.sort((a, b) => {
        for (const key of keys) {
          const [x, y] = [plain(a[key]), plain(b[key])] as [number, number];
          if (x !== y) return x < y ? -1 : 1;
        }
        return 0;
      });
      const from = cursor ? found.findIndex((r) => r.id === cursor.id) : 0;
      return Promise.resolve(
        select(
          found.slice(from + skip, take ? from + skip + take : undefined),
          of,
        ),
      );
    },
    count: ({ where }: { where: Row }) =>
      Promise.resolve(rows().filter((r) => matches(r, where)).length),
  });

  let now = noon('2026-06-01');
  let written = 0;
  /** As the partial unique indexes: one live row per key. */
  const keyOf = (r: Row) =>
    r.status === 'LAPSED'
      ? Symbol('free')
      : [
          r.ruleId,
          r.joiningId ?? plain(r.month),
          r.recipientId,
          plain(r.receiptOn),
          r.topUpSeq,
        ]
          .map(String)
          .join('|');
  const incentiveTable = table(() => incentives);
  const prisma = {
    joining: table(() => [...joinings.values()]),
    incentive: incentiveTable,
    incentiveRule: table(() => rules),
    replacementCase: table(() => cases),
    requirementPayoutTerm: table(() =>
      terms.map((term) => ({
        ...term,
        user: people[term.userId as string] ?? lead(term.userId as string),
        requirement: {
          ...requirement,
          submissions: [...joinings.values()].map((j) => j.submission),
        },
      })),
    ),
    // Above every offset and settlement: the invoices here are open.
    invoice: { fields: { totalPaise: Infinity } },
    $transaction: (fn: (tx: unknown) => unknown) =>
      fn({
        $queryRaw: vi.fn(),
        incentive: {
          ...incentiveTable,
          createManyAndReturn: ({ data }: { data: Row[] }) => {
            const fresh = data
              .map((row) => ({
                id: `inc-${(written += 1)}`,
                topUpSeq: 0,
                receiptOn: null,
                status: 'PENDING',
                amountBeforeDropPaise: null,
                heldAt: null,
                createdAt: now,
                rule: rules.find((r) => r.id === row.ruleId) ?? null,
                recipient: people[row.recipientId as string] ?? lead('tl'),
                ...row,
              }))
              .filter(
                (row) => !incentives.some((r) => keyOf(r) === keyOf(row)),
              );
            incentives.push(...fresh);
            return Promise.resolve(fresh);
          },
        },
        incentiveEvent: {
          createMany: ({ data }: { data: Row[] }) => {
            events.push(...data);
            return Promise.resolve({ count: data.length });
          },
        },
      }),
  } as unknown as PrismaService;
  const revisions = {
    applyInForce: () => Promise.resolve(new Map()),
  } as unknown as FeeRevisionsService;

  const caller = { id: 'boss', role: 'BOSS' as const, agencyId: AGENCY };
  const expectedOn = async (day: string) => {
    const ids = [...joinings.keys()];
    const lines = await expectedIncentivesOf(
      prisma,
      revisions,
      caller,
      ids,
      noon(day),
    );
    // The list's own filter finds the same joinings (`expectedJoiningsWhere`).
    const where = await loadExpectedJoiningsWhere(
      prisma,
      revisions,
      {
        ...caller,
        reportsToId: null,
        recordScope: null,
        branch: null,
      } as never,
      noon(day),
    );
    const listed = [...joinings.values()]
      .filter((j) => matches(j, where as Row))
      .map((j) => j.id as string);
    expect(listed.sort()).toEqual([...lines.keys()].sort());
    return Object.fromEntries(
      [...lines].map(([id, each]) => [
        id,
        each.map((line) => line.amountPaise),
      ]),
    );
  };

  const move = (id: string, to: Stage, on: string) => {
    const submission = joinings.get(id)?.submission as Row;
    (submission.stageChanges as Row[]).push({
      createdAt: noon(on),
      fromStage: submission.stage,
      toStage: to,
    });
    submission.stage = to;
  };
  const summary = (rows: Row[]) =>
    rows.map((r) => [
      r.recipientId,
      (r.month as Date).toISOString().slice(0, 7),
      r.joiningCount ?? r.joiningId,
      r.amountPaise,
    ]);

  return {
    incentives,
    events,
    rules,
    people,
    /** A candidate who joined on `day`, moved to Joined that day (or on `recorded`, when entered late). */
    join(id: string, day: string, owner: Person = 'rec', recorded = day) {
      const joining: Row = {
        id,
        joiningDate: at(day),
        droppedOn: null,
        changes: [{ createdAt: noon(recorded), fromDate: null }],
        invoiceLines: [],
        annualCtcPaise: null,
        monthlyTakeHomePaise: null,
        rateSnapshotAt: null,
        submission: {
          id: `s-${id}`,
          stage: 'SELECTED',
          archivedAt: null,
          requirementId: 'job',
          requirement,
          candidate: { id: `c-${id}`, agencyId: AGENCY, archivedAt: null },
          customStageId: null,
          ownerId: owner,
          owner: people[owner],
          stageChanges: [],
          invoiceLines: [],
        },
      };
      const own = (key: string, get: () => unknown) =>
        Object.defineProperty(joining, key, { enumerable: true, get });
      own('incentives', () => incentives.filter((r) => r.joiningId === id));
      own('replacementCases', () =>
        cases.filter((c) => c.originalJoiningId === id),
      );
      own(
        'replacementFor',
        () => cases.find((c) => c.replacementJoiningId === id) ?? null,
      );
      joinings.set(id, joining);
      move(id, 'JOINED', recorded);
    },
    move,
    /** A drop inside the period opens its case the same day; `opens: false` is one after the period. */
    drop(id: string, day: string, { opens = true } = {}) {
      move(id, 'DROPPED', day);
      (joinings.get(id) as Row).droppedOn = at(day);
      if (!opens) return;
      cases.push({
        originalJoiningId: id,
        originalJoining: joinings.get(id),
        replacementJoiningId: null,
        replacementJoining: null,
        status: 'OPEN',
        note: null,
        createdAt: noon(day),
        closedAt: null,
      });
    },
    link(from: string, to: string, day: string) {
      Object.assign(
        cases.find(
          (c) => c.originalJoiningId === from && c.status === 'OPEN',
        ) as Row,
        {
          status: 'FULFILLED',
          replacementJoiningId: to,
          replacementJoining: joinings.get(to),
          closedAt: noon(day),
        },
      );
    },
    /** The transaction the real writers get. */
    writer(): Prisma.TransactionClient {
      for (const row of incentives) {
        row.reason ??= null;
        row.holdReason ??= null;
        if (!('joining' in row)) {
          Object.defineProperty(row, 'joining', {
            enumerable: true,
            get: () => joinings.get(row.joiningId as string) ?? null,
          });
        }
        row.events ??= [];
      }
      const rows = table(() => incentives);
      const links = table(() => cases);
      const firstOf =
        (of: typeof rows) => async (args: Parameters<typeof of.findMany>[0]) =>
          (await of.findMany(args))[0] ?? null;
      return {
        $queryRaw: () => Promise.resolve([]),
        joining: prisma.joining,
        replacementCase: { ...links, findFirst: firstOf(links) },
        incentive: {
          ...rows,
          findFirst: firstOf(rows),
          updateMany: ({ where, data }: { where: Row; data: Row }) => {
            const hit = incentives.filter((r) => matches(r, where));
            for (const row of hit) Object.assign(row, data);
            return Promise.resolve({ count: hit.length });
          },
        },
        incentiveEvent: {
          create: ({ data }: { data: Row }) => {
            events.push(data);
            const row = incentives.find((r) => r.id === data.incentiveId);
            (row?.events as Row[] | undefined)?.push(data);
            return Promise.resolve({ id: 'e' });
          },
        },
      } as unknown as Prisma.TransactionClient;
    },
    /** A person rejects or cancels a slab row, as `IncentivesService` does. */
    async slabGone(row: Row, day: string, status = 'REJECTED') {
      now = noon(day);
      row.status = status;
      return restoreAfterSlab(
        this.writer(),
        {
          recipientId: row.recipientId as string,
          month: row.month as Date,
          side: (row.rule as Row).roleScope as 'RECRUITER' | 'TL',
        },
        'boss',
      );
    },
    /** `ReplacementCasesService.link` on the incentive side, with the real writers. */
    async realLink(from: string, to: string, day: string) {
      now = noon(day);
      this.link(from, to, day);
      const tx = this.writer();
      await releaseIncentiveHold(tx, { joiningId: from }, 'boss');
      await settleSeatIncentives(tx, to, 'boss');
    },
    cases,
    client: requirement.client as Row,
    expectedOn,
    /** The dropped candidate joins again; the replacement stays linked. */
    back(id: string, day: string) {
      move(id, 'JOINED', day);
      (joinings.get(id) as Row).droppedOn = null;
    },
    /** The client's invoice for one joining, of ₹1,00,000, and what was received on it. */
    bill(id: string, receipts: [string, number][]) {
      const line: Row = {
        id: `line-${id}`,
        feePaise: 10_000_000,
        archivedAt: null,
        invoiceId: `inv-${id}`,
      };
      line.invoice = {
        status: 'ISSUED',
        totalPaise: 10_000_000,
        settledPaise: receipts.reduce((sum, [, paise]) => sum + paise, 0),
        offsetPaise: 0,
        creditDebitNotes: [],
        lines: [line],
        payments: receipts.map(([day, amountPaise]) => ({
          receivedOn: at(day),
          amountPaise,
          tdsPaise: 0,
          archivedAt: null,
        })),
      };
      (joinings.get(id) as Row).invoiceLines = [line];
    },
    forecast: async (day: string, id: Person) => {
      const buckets = {
        expectedPaise: 0,
        duePaise: 0,
        overduePaise: 0,
      } as unknown as Parameters<
        IncentiveRaiseService['forecastOnReceipts']
      >[2];
      await new IncentiveRaiseService(prisma, revisions).forecastOnReceipts(
        { id, agencyId: AGENCY },
        day,
        buckets,
      );
      return buckets;
    },
    joining: (id: string) => joinings.get(id) as Row,
    term(day: string, kind = 'CLOSURE_SLAB', userId = 'rec', slabs = TIERS) {
      terms.push({
        requirementId: 'job',
        createdAt: noon(day),
        userId,
        kind,
        amountPaise: kind === 'FLAT_PER_JOINING' ? PAY : null,
        basisPoints: kind === 'PERCENT_OF_REVENUE' ? 1_000 : null,
        slabs: kind === 'CLOSURE_SLAB' ? slabs : null,
      });
      termChanges.push({ createdAt: noon(day), userId, fromValue: null });
    },
    clearTerm(day: string, userId = 'rec') {
      const index = terms.findIndex((t) => t.userId === userId);
      const [gone] = terms.splice(index, 1);
      termChanges.push({
        createdAt: noon(day),
        userId,
        fromValue: { kind: gone?.kind },
      });
    },
    /** One sweep on `day`: what it wrote, as person, month, count (or joining) and paise. */
    async sweep(day: string, recipient?: { id: string; role: 'RECRUITER' }) {
      now = noon(day);
      const before = incentives.length;
      await new IncentiveRaiseService(prisma, revisions).raise(AGENCY, now, {
        recipient,
      });
      const written = summary(incentives.slice(before));
      // Running it again raises nothing.
      await new IncentiveRaiseService(prisma, revisions).raise(AGENCY, now, {
        recipient,
      });
      expect(incentives).toHaveLength(before + written.length);
      return written;
    },
    inSlab: async (day: string, id: string, caller = 'BOSS', who = 'boss') =>
      (
        await slabJoiningIds(
          prisma,
          { id: who, role: caller as 'BOSS', agencyId: AGENCY },
          [id],
          noon(day),
        )
      ).has(id),
    /** The slab rows the candidate of this joining is shown (T-2138), as person, month and count. */
    slabsOf: async (day: string, id: string, agencyId = AGENCY) => {
      const ids = await slabIncentiveIdsOf(
        prisma,
        { id: `c-${id}`, agencyId },
        (seats) => claimSeats(prisma, revisions, AGENCY, seats, day),
      );
      return incentives
        .filter((r) => ids.includes(r.id as string))
        .map((r) => [
          r.recipientId,
          (r.month as Date).toISOString().slice(0, 7),
          r.joiningCount,
        ]);
    },
    expected: async (day: string, id: string) =>
      (
        await expectedIncentivesOf(
          prisma,
          revisions,
          { id: 'boss', role: 'BOSS', agencyId: AGENCY },
          [id],
          noon(day),
        )
      ).get(id),
  };
}
type World = ReturnType<typeof world>;

/** A joined in June and was in the June slab; it dropped in July and C, of August, took the seat. */
async function replacedAfterSlab(w: World, owner: Person = 'rec') {
  w.join('a', '2026-06-10');
  expect(await w.sweep('2026-07-02')).toEqual([['rec', '2026-06', 1, PAY]]);
  w.drop('a', '2026-07-10');
  w.join('c', '2026-08-05', owner);
  w.link('a', 'c', '2026-08-06');
}

describe('a seat counts once in monthly slabs (T-2544a)', () => {
  it('₹10,000 for the seat in June, nothing more for the replacement in August', async () => {
    const w = world();
    await replacedAfterSlab(w);
    expect(await w.sweep('2026-09-02')).toEqual([]);
    expect(await w.sweep('2026-10-02')).toEqual([]);
    expect(w.incentives).toHaveLength(1);
  });

  it('leaves the replacement out of the tier too: two others in August stay at ₹10,000 each, not ₹20,000', async () => {
    const w = world();
    await replacedAfterSlab(w);
    w.join('x', '2026-08-07');
    w.join('y', '2026-08-09');
    expect(await w.sweep('2026-09-02')).toEqual([
      ['rec', '2026-08', 2, 2 * PAY],
    ]);
  });

  it.each(['PENDING', 'APPROVED', 'PAID'])(
    'a %s row keeps the seat',
    async (status) => {
      const w = world();
      await replacedAfterSlab(w);
      w.incentives[0]!.status = status;
      expect(await w.sweep('2026-09-02')).toEqual([]);
      expect(w.incentives[0]!.status).toBe(status);
    },
  );

  it.each(['REJECTED', 'CANCELLED', 'LAPSED'])(
    'a %s row leaves the seat to the replacement, once',
    async (status) => {
      const w = world();
      await replacedAfterSlab(w);
      expect(await w.sweep('2026-09-02')).toEqual([]);
      w.incentives[0]!.status = status;
      expect(await w.sweep('2026-09-03')).toEqual([['rec', '2026-08', 1, PAY]]);
    },
  );

  it('counts the replacement when the first one dropped before the month was raised', async () => {
    const w = world();
    w.join('a', '2026-06-10');
    w.join('x', '2026-06-12');
    w.drop('a', '2026-06-20');
    // June holds X alone: its row did not count A, although it is A's person and month.
    expect(await w.sweep('2026-07-02')).toEqual([['rec', '2026-06', 1, PAY]]);
    w.join('c', '2026-08-05');
    w.link('a', 'c', '2026-08-06');
    expect(await w.sweep('2026-09-02')).toEqual([['rec', '2026-08', 1, PAY]]);
  });

  it('counts the replacement when the first month was below the first tier', async () => {
    const w = world({
      rules: [{ slabs: [{ fromJoinings: 2, amountPaise: PAY }] }],
    });
    w.join('a', '2026-06-10');
    expect(await w.sweep('2026-07-02')).toEqual([]);
    w.drop('a', '2026-07-10');
    w.join('c', '2026-08-05');
    w.join('x', '2026-08-06');
    w.link('a', 'c', '2026-08-06');
    expect(await w.sweep('2026-09-02')).toEqual([
      ['rec', '2026-08', 2, 2 * PAY],
    ]);
  });

  it('pays the first recruiter only when the replacement is another recruiter’s', async () => {
    const w = world();
    await replacedAfterSlab(w, 'rec-2');
    w.join('x', '2026-08-07', 'rec-2');
    expect(await w.sweep('2026-09-02')).toEqual([['rec-2', '2026-08', 1, PAY]]);
    // The second recruiter's own read says the same.
    expect(
      await w.sweep('2026-09-03', { id: 'rec-2', role: 'RECRUITER' }),
    ).toEqual([]);
  });

  it('keeps the two sides apart: a Recruiter slab does not take the Team Lead’s', async () => {
    const w = world({
      rules: [{}, { id: 'rule-tl', roleScope: 'TL', activeFrom: '2026-08-01' }],
    });
    await replacedAfterSlab(w);
    expect(await w.sweep('2026-09-02')).toEqual([['tl', '2026-08', 1, PAY]]);
    expect(await w.sweep('2026-10-02')).toEqual([]);
  });

  it('counts the seat once on the Team Lead’s side, also when the recruiters differ', async () => {
    const w = world({ rules: [{ roleScope: 'TL' }] });
    w.join('a', '2026-06-10');
    expect(await w.sweep('2026-07-02')).toEqual([['tl', '2026-06', 1, PAY]]);
    w.drop('a', '2026-07-10');
    w.join('c', '2026-08-05', 'rec-2');
    w.link('a', 'c', '2026-08-06');
    expect(await w.sweep('2026-09-02')).toEqual([]);
  });

  it('a slab of another rule holds the seat as well', async () => {
    const w = world({
      rules: [{ id: 'a-old' }, { id: 'b-new', activeFrom: '2026-08-01' }],
    });
    await replacedAfterSlab(w);
    expect(await w.sweep('2026-09-02')).toEqual([]);
  });

  it('both in one month: counted once, whoever the month counted', async () => {
    const w = world();
    w.join('a', '2026-06-02');
    w.drop('a', '2026-06-10');
    w.join('c', '2026-06-20');
    w.link('a', 'c', '2026-06-21');
    expect(await w.sweep('2026-07-02')).toEqual([['rec', '2026-06', 1, PAY]]);

    const late = world();
    late.join('a', '2026-06-02');
    await late.sweep('2026-07-02');
    late.drop('a', '2026-07-05');
    // C's June joining was recorded only now; another recruiter has it.
    late.join('c', '2026-06-20', 'rec-2', '2026-07-06');
    late.link('a', 'c', '2026-07-07');
    expect(await late.sweep('2026-07-08')).toEqual([]);
  });

  it('a third one on the seat counts no more than the second', async () => {
    const w = world();
    await replacedAfterSlab(w);
    await w.sweep('2026-09-02');
    w.drop('c', '2026-09-05');
    w.join('d', '2026-09-20');
    w.link('c', 'd', '2026-09-21');
    expect(await w.sweep('2026-10-02')).toEqual([]);

    // When C was the one counted, D is left out for C.
    const second = world();
    second.join('a', '2026-06-10');
    second.drop('a', '2026-06-20');
    second.join('c', '2026-07-05');
    second.link('a', 'c', '2026-07-06');
    expect(await second.sweep('2026-08-02')).toEqual([
      ['rec', '2026-07', 1, PAY],
    ]);
    second.drop('c', '2026-08-05');
    second.join('d', '2026-08-20');
    second.link('c', 'd', '2026-08-21');
    expect(await second.sweep('2026-09-02')).toEqual([]);
  });

  it('a replacement not linked yet counts as anyone', async () => {
    const w = world();
    w.join('a', '2026-06-10');
    await w.sweep('2026-07-02');
    w.drop('a', '2026-07-10');
    w.join('c', '2026-08-05');
    expect(await w.sweep('2026-09-02')).toEqual([['rec', '2026-08', 1, PAY]]);
    // Linked after both rows were raised: neither is touched and nothing is added.
    w.link('a', 'c', '2026-09-05');
    expect(await w.sweep('2026-09-06')).toEqual([]);
    expect(w.incentives.map((r) => r.status)).toEqual(['PENDING', 'PENDING']);
  });
});

describe('the top-up of a month that counted a replaced joining (T-2544a)', () => {
  it('a late joining is paid on top: the seat keeps its ₹10,000 and is not taken for someone else', async () => {
    const w = world();
    await replacedAfterSlab(w);
    w.join('late', '2026-06-25', 'rec', '2026-08-20');
    // June: A (its seat is filled by C) and the late one, ₹20,000 in all.
    expect(await w.sweep('2026-09-02')).toEqual([['rec', '2026-06', 2, PAY]]);
    expect(w.events.at(-1)).toMatchObject({ note: SLAB_TOP_UP_NOTE });
  });

  it('reaches the tier with the seat counted once: three in June are ₹60,000 in all', async () => {
    const w = world();
    await replacedAfterSlab(w);
    w.join('l1', '2026-06-25', 'rec', '2026-08-20');
    w.join('l2', '2026-06-26', 'rec', '2026-08-20');
    expect(await w.sweep('2026-09-02')).toEqual([
      ['rec', '2026-06', 3, 5 * PAY],
    ]);
  });

  it('does not count the dropped one while nobody fills its seat, nor when the replacement dropped too', async () => {
    const w = world();
    w.join('a', '2026-06-10');
    await w.sweep('2026-07-02');
    w.drop('a', '2026-07-10');
    w.join('late', '2026-06-25', 'rec', '2026-07-20');
    expect(await w.sweep('2026-07-21')).toEqual([]);
    w.join('c', '2026-08-05');
    w.link('a', 'c', '2026-08-06');
    w.drop('c', '2026-08-10');
    expect(await w.sweep('2026-08-11')).toEqual([]);
    // D fills it: June owes the late one again.
    w.join('d', '2026-08-15');
    w.link('c', 'd', '2026-08-16');
    expect(await w.sweep('2026-08-17')).toEqual([['rec', '2026-06', 2, PAY]]);
  });

  it('counts a joining only a top-up counted, and a standing top-up beside a cancelled first row', async () => {
    const w = world();
    w.join('x', '2026-06-05');
    await w.sweep('2026-07-02');
    w.join('a', '2026-06-10', 'rec', '2026-07-03');
    expect(await w.sweep('2026-07-04')).toEqual([['rec', '2026-06', 2, PAY]]);
    w.drop('a', '2026-07-10');
    w.join('c', '2026-08-05');
    w.link('a', 'c', '2026-08-06');
    expect(await w.sweep('2026-09-02')).toEqual([]);
    // The first row never counted A; the top-up that did is cancelled, so C counts.
    w.incentives[1]!.status = 'CANCELLED';
    expect(await w.sweep('2026-09-03')).toEqual([['rec', '2026-08', 1, PAY]]);
  });
});

describe('the first one is back at Joined (T-2544a)', () => {
  it('keeps its month when it was counted', async () => {
    const w = world();
    await replacedAfterSlab(w);
    w.move('a', 'JOINED', '2026-08-20');
    w.joining('a').droppedOn = null;
    expect(await w.sweep('2026-09-02')).toEqual([]);
  });

  it('is not counted again when the replacement was, also after its month got a top-up for another', async () => {
    const w = world();
    w.join('x', '2026-06-05');
    w.join('a', '2026-06-10');
    w.drop('a', '2026-06-20');
    w.join('c', '2026-07-05');
    w.link('a', 'c', '2026-07-06');
    expect(await w.sweep('2026-08-02')).toEqual([
      ['rec', '2026-06', 1, PAY],
      ['rec', '2026-07', 1, PAY],
    ]);
    w.move('a', 'JOINED', '2026-08-10');
    w.joining('a').droppedOn = null;
    expect(await w.sweep('2026-08-11')).toEqual([]);
    w.join('late', '2026-06-25', 'rec', '2026-08-12');
    expect(await w.sweep('2026-08-13')).toEqual([['rec', '2026-06', 2, PAY]]);
    // A was at Joined when that top-up was written, and still not in it.
    expect(await w.sweep('2026-08-14')).toEqual([]);
  });

  it('both at Joined and nothing raised yet: the first month that pays takes the seat', async () => {
    const seat = (slabs: typeof TIERS) => {
      const w = world({ rules: [{ slabs }] });
      w.join('a', '2026-06-10');
      w.drop('a', '2026-06-20');
      w.join('c', '2026-07-05');
      w.join('x', '2026-07-06');
      w.link('a', 'c', '2026-07-06');
      w.move('a', 'JOINED', '2026-07-20');
      w.joining('a').droppedOn = null;
      return w;
    };
    expect(await seat(TIERS).sweep('2026-08-02')).toEqual([
      ['rec', '2026-06', 1, PAY],
      ['rec', '2026-07', 1, PAY],
    ]);
    // One sweep writes both rows at one time, in any order: July holds X only.
    const both = seat(TIERS);
    await both.sweep('2026-08-02');
    both.incentives.reverse();
    expect(await both.sweep('2026-08-03')).toEqual([]);
    both.join('late', '2026-07-08', 'rec', '2026-08-04');
    expect(await both.sweep('2026-08-05')).toEqual([
      ['rec', '2026-07', 2, PAY],
    ]);
    // June alone is below the tier, so July counts C.
    expect(
      await seat([{ fromJoinings: 2, amountPaise: PAY }]).sweep('2026-08-02'),
    ).toEqual([['rec', '2026-07', 2, 2 * PAY]]);
  });

  it('both at Joined in one month: once', async () => {
    const w = world();
    w.join('a', '2026-06-02');
    w.drop('a', '2026-06-05');
    w.join('c', '2026-06-10', 'rec-2');
    w.link('a', 'c', '2026-06-11');
    w.move('a', 'JOINED', '2026-06-20');
    w.joining('a').droppedOn = null;
    expect(await w.sweep('2026-07-02')).toEqual([['rec', '2026-06', 1, PAY]]);
  });
});

describe('whether the row really counted the first one (T-2544a)', () => {
  /** A in June with a standing row, changed by `after` before C joins; what August pays. */
  const august = async (
    before: (w: World) => void,
    after: (w: World) => void,
    rules: RuleOver[] = [{}],
  ) => {
    const w = world({ rules });
    w.join('a', '2026-06-10');
    w.join('x', '2026-06-12');
    before(w);
    await w.sweep('2026-07-02');
    after(w);
    w.drop('a', '2026-07-10');
    w.join('c', '2026-08-05');
    w.link('a', 'c', '2026-08-06');
    return (await w.sweep('2026-09-02')).filter(
      ([, month]) => month === '2026-08',
    );
  };
  const nothing = () => {};

  it('a client-only rule edited later still counted it, and one that named another client did not', async () => {
    const edit = (w: World, from: string | null, to: string | null) => {
      const [rule] = w.rules as [Row];
      rule.clientId = to;
      (rule.changes as Row[]).push({
        createdAt: noon('2026-07-05'),
        fromValue: { clientId: from },
      });
    };
    const second = { id: 'rule-2', activeFrom: '2026-08-01' };
    expect(
      await august(nothing, (w) => edit(w, null, 'other'), [{}, second]),
    ).toEqual([]);
    // The rule named another client in June, and X's row was that client's.
    const w = world({ rules: [{ clientId: 'other' }] });
    w.join('a', '2026-06-10');
    w.incentives.push({
      id: 'old',
      kind: 'SLAB',
      ruleId: 'rule',
      rule: w.rules[0],
      recipientId: 'rec',
      joiningId: null,
      month: at(monthStartOf('2026-06-10')),
      status: 'PAID',
      amountPaise: PAY,
      amountBeforeDropPaise: null,
      heldAt: null,
      topUpSeq: 0,
      createdAt: noon('2026-07-02'),
    });
    edit(w, 'other', null);
    w.drop('a', '2026-07-10');
    w.join('c', '2026-08-05');
    w.link('a', 'c', '2026-08-06');
    expect(await w.sweep('2026-09-02')).toEqual([['rec', '2026-08', 1, PAY]]);
  });

  it('a rule that started after its joining day never counted it', async () => {
    const w = world({ rules: [{ activeFrom: '2026-07-01' }] });
    w.join('a', '2026-06-10');
    w.join('x', '2026-07-01');
    await w.sweep('2026-08-02');
    w.drop('a', '2026-08-03');
    w.join('c', '2026-08-05');
    w.link('a', 'c', '2026-08-06');
    expect(await w.sweep('2026-09-02')).toEqual([['rec', '2026-08', 1, PAY]]);
  });

  it('a job term it had in June took it out of the row; the term is gone when C joins', async () => {
    const w = world();
    w.join('a', '2026-06-10');
    w.term('2026-06-01', 'PERCENT_OF_REVENUE');
    w.incentives.push({
      id: 'other-job',
      kind: 'SLAB',
      ruleId: 'rule',
      rule: w.rules[0],
      recipientId: 'rec',
      joiningId: null,
      month: at('2026-06-01'),
      status: 'PAID',
      amountPaise: PAY,
      amountBeforeDropPaise: null,
      heldAt: null,
      topUpSeq: 0,
      createdAt: noon('2026-07-02'),
    });
    w.clearTerm('2026-07-05');
    w.drop('a', '2026-07-10');
    w.join('c', '2026-08-05');
    w.link('a', 'c', '2026-08-06');
    expect(await w.sweep('2026-09-02')).toEqual([['rec', '2026-08', 1, PAY]]);
  });

  it('a flat term set after the row was raised does not pay the seat again', async () => {
    const w = world();
    await replacedAfterSlab(w);
    w.term('2026-08-01', 'FLAT_PER_JOINING');
    expect(await w.expected('2026-08-10', 'c')).toBeUndefined();
    expect(await w.sweep('2026-09-02')).toEqual([]);
  });

  it('a joining date moved to another month after the row is read as it was, and before the row as it is', async () => {
    const moved = (w: World, day: string, on: string) => {
      const a = w.joining('a');
      (a.changes as Row[]).push({
        createdAt: noon(on),
        fromDate: a.joiningDate,
      });
      a.joiningDate = at(day);
    };
    expect(
      await august(nothing, (w) => moved(w, '2026-05-30', '2026-07-05')),
    ).toEqual([]);
    // Moved to July before June was raised: June never counted it, and July never got a row (it dropped).
    expect(
      await august((w) => moved(w, '2026-07-01', '2026-06-20'), nothing),
    ).toEqual([['rec', '2026-08', 1, PAY]]);
  });

  it('a recruiter who changed Team Lead: the row of the lead then holds the seat, one of the lead now does not', async () => {
    const line = (w: World, from: string, to: string, on: string) => {
      const person = w.people.rec as Row;
      person.reportsToId = to;
      person.reportsTo = { ...(person.reportsTo as Row), id: to };
      (person.userChanges as Row[]).push({
        kind: 'REPORTING_LINE',
        createdAt: noon(on),
        fromReportsToId: from,
      });
    };
    const w = world({ rules: [{ roleScope: 'TL' }] });
    w.join('a', '2026-06-10');
    // The new lead has a June row of their own, for another recruiter.
    w.people['rec-2']!.reportsToId = 'tl-2';
    w.people['rec-2']!.reportsTo = {
      ...(w.people['rec-2']!.reportsTo as Row),
      id: 'tl-2',
    };
    w.join('x', '2026-06-11', 'rec-2');
    expect(await w.sweep('2026-07-02')).toEqual([
      ['tl', '2026-06', 1, PAY],
      ['tl-2', '2026-06', 1, PAY],
    ]);
    line(w, 'tl', 'tl-2', '2026-07-05');
    w.drop('a', '2026-07-10');
    w.join('c', '2026-08-05');
    w.link('a', 'c', '2026-08-06');
    // The old lead's June row counted A, so C pays no lead.
    expect(await w.sweep('2026-09-02')).toEqual([]);
    // Without that row only the new lead's stands, which never counted A.
    w.incentives.find((r) => r.recipientId === 'tl')!.status = 'CANCELLED';
    expect(await w.sweep('2026-09-03')).toEqual([['tl-2', '2026-08', 1, PAY]]);
  });

  it('a drop after the period was counted; a drop day corrected into it later opens the case that is filled', async () => {
    const w = world();
    w.join('a', '2026-06-01');
    w.drop('a', '2026-06-29', { opens: false });
    expect(await w.sweep('2026-07-02')).toEqual([['rec', '2026-06', 1, PAY]]);
    w.cases.push({
      originalJoiningId: 'a',
      originalJoining: w.joining('a'),
      replacementJoiningId: null,
      status: 'OPEN',
      note: null,
      createdAt: noon('2026-07-05'),
      closedAt: null,
    });
    w.join('c', '2026-08-05');
    w.link('a', 'c', '2026-08-06');
    expect(await w.sweep('2026-09-02')).toEqual([]);
  });

  it.each([
    [
      'closed as outside the period before the row',
      '2026-06-30',
      'in the row',
      [],
    ],
    [
      'closed as outside the period only after the row',
      '2026-07-05',
      'not in it',
      [['rec', '2026-08', 1, PAY]],
    ],
  ])('a case %s: the first one was %s', async (_when, closed, _was, paid) => {
    const w = world();
    w.join('a', '2026-06-01');
    w.join('x', '2026-06-02');
    w.drop('a', '2026-06-20');
    const close = () =>
      Object.assign(w.cases[0] as Row, {
        status: 'CANCELLED',
        note: DROP_DAY_OUTSIDE_NOTE,
        closedAt: noon(closed),
      });
    if (closed < '2026-07-02') close();
    await w.sweep('2026-07-02');
    if (closed > '2026-07-02') {
      close();
      // Hold June where it was: X only.
      w.incentives[0]!.status = 'PAID';
    }
    // Corrected into the period again: a second case, which C fills.
    w.cases.push({
      ...w.cases[0],
      status: 'OPEN',
      note: null,
      createdAt: noon('2026-07-06'),
      closedAt: null,
    });
    w.join('c', '2026-08-05');
    w.link('a', 'c', '2026-08-06');
    expect(await w.sweep('2026-09-02')).toEqual(paid);
  });

  it('a joining moved back to Selected before the row was not in it, nor was one dropped from Selected', async () => {
    for (const to of ['SELECTED', 'DROPPED'] as const) {
      const w = world();
      w.join('a', '2026-06-10');
      w.join('x', '2026-06-12');
      const a = w.joining('a').submission as Row;
      a.stageChanges = [
        {
          createdAt: noon('2026-06-10'),
          fromStage: 'INTERVIEW',
          toStage: 'SELECTED',
        },
        ...(to === 'DROPPED'
          ? [
              {
                createdAt: noon('2026-06-20'),
                fromStage: 'SELECTED',
                toStage: to,
              },
            ]
          : []),
      ];
      a.stage = to;
      expect(await w.sweep('2026-07-02')).toEqual([['rec', '2026-06', 1, PAY]]);
      w.move('a', 'JOINED', '2026-07-03');
      w.drop('a', '2026-07-10');
      w.join('c', '2026-08-05');
      w.link('a', 'c', '2026-08-06');
      expect(await w.sweep('2026-09-02')).toEqual([['rec', '2026-08', 1, PAY]]);
    }
  });
});

describe('closure-slab job terms (T-2544a)', () => {
  it('the replacement earns no term row and does not lift the tier of the others', async () => {
    const w = world({ rules: [] });
    w.term('2026-06-01');
    w.join('a', '2026-06-10');
    expect(await w.sweep('2026-07-02')).toEqual([['rec', '2026-06', 'a', PAY]]);
    w.drop('a', '2026-07-10');
    w.join('c', '2026-08-05');
    w.link('a', 'c', '2026-08-06');
    w.join('x', '2026-08-07');
    w.join('y', '2026-08-09');
    // Two count in August, below the third-joining tier.
    expect(await w.sweep('2026-09-02')).toEqual([
      ['rec', '2026-08', 'x', PAY],
      ['rec', '2026-08', 'y', PAY],
    ]);
  });

  it('counts the replacement when the first one earned nothing', async () => {
    const w = world({ rules: [] });
    w.term('2026-06-01');
    w.join('a', '2026-06-10');
    w.drop('a', '2026-06-20');
    w.join('c', '2026-08-05');
    w.link('a', 'c', '2026-08-06');
    w.join('x', '2026-08-07');
    w.join('y', '2026-08-09');
    expect(await w.sweep('2026-09-02')).toEqual([
      ['rec', '2026-08', 'c', 2 * PAY],
      ['rec', '2026-08', 'x', 2 * PAY],
      ['rec', '2026-08', 'y', 2 * PAY],
    ]);
  });

  it('keeps the paid first one in its own month’s count, so a late joining reaches the tier', async () => {
    const w = world({ rules: [] });
    w.term('2026-06-01');
    w.join('a', '2026-06-10');
    w.join('x', '2026-06-11');
    await w.sweep('2026-07-02');
    w.drop('a', '2026-07-10');
    w.join('c', '2026-08-05');
    w.link('a', 'c', '2026-08-06');
    w.join('late', '2026-06-25', 'rec', '2026-08-20');
    // Three in June: X goes up to ₹20,000 and the late one starts there. A's own paid row is left as it is.
    expect(await w.sweep('2026-09-02')).toEqual([
      ['rec', '2026-06', 'late', 2 * PAY],
      ['rec', '2026-06', 'x', PAY],
    ]);
  });

  it('a slab rule counted the first one, then the job got a term: the replacement earns none under it', async () => {
    const w = world();
    await replacedAfterSlab(w);
    w.term('2026-08-01');
    w.join('x', '2026-08-07');
    w.join('y', '2026-08-09');
    expect(await w.sweep('2026-09-02')).toEqual([
      ['rec', '2026-08', 'x', PAY],
      ['rec', '2026-08', 'y', PAY],
    ]);
  });
});

describe('what Lineups, Joinings and the expected amounts show (T-2544a)', () => {
  it('the first one is in the slab, the replacement is not', async () => {
    const w = world();
    await replacedAfterSlab(w);
    expect(await w.inSlab('2026-08-10', 'a')).toBe(true);
    expect(await w.inSlab('2026-08-10', 'c')).toBe(false);
    w.incentives[0]!.status = 'REJECTED';
    expect(await w.inSlab('2026-08-10', 'a')).toBe(false);
    expect(await w.inSlab('2026-08-10', 'c')).toBe(true);
  });

  it('a dropped one whose seat is open, or whose replacement dropped, is not in the slab', async () => {
    const w = world();
    w.join('a', '2026-06-10');
    await w.sweep('2026-07-02');
    expect(await w.inSlab('2026-07-03', 'a')).toBe(true);
    w.drop('a', '2026-07-10');
    expect(await w.inSlab('2026-07-11', 'a')).toBe(false);
    w.join('c', '2026-08-05');
    w.link('a', 'c', '2026-08-06');
    w.drop('c', '2026-08-10');
    expect(await w.inSlab('2026-08-11', 'a')).toBe(false);
  });

  it('nor is the replacement under a closure-slab term set later', async () => {
    const w = world();
    await replacedAfterSlab(w);
    w.term('2026-08-01');
    expect(await w.inSlab('2026-08-10', 'c')).toBe(false);
  });

  it('a per-joining rule that came after the slab neither shows nor raises an amount for the replacement', async () => {
    const w = world({
      rules: [
        {},
        { id: 'flat', kind: 'PER_JOINING', activeFrom: '2026-08-01' },
      ],
    });
    await replacedAfterSlab(w);
    expect(await w.expected('2026-08-10', 'c')).toBeUndefined();
    expect(await w.sweep('2026-09-02')).toEqual([]);
    w.incentives[0]!.status = 'CANCELLED';
    expect(await w.expected('2026-09-03', 'c')).toHaveLength(1);
  });
});

describe('a seat already paid per joining, then a slab (T-2545f)', () => {
  /** A of a recruiter with a flat term is raised in June and drops; C, of a recruiter in the slab, takes the seat. */
  async function flatThenSlab(w: World, owner: Person = 'rec-2') {
    w.term('2026-06-01', 'FLAT_PER_JOINING');
    w.join('a', '2026-06-10');
    expect(await w.sweep('2026-07-02')).toEqual([['rec', '2026-06', 'a', PAY]]);
    w.drop('a', '2026-07-10');
    w.join('c', '2026-08-05', owner);
    w.link('a', 'c', '2026-08-06');
  }

  it('the replacement counts in no slab: ₹10,000 for the side, neither tier nor amount', async () => {
    const w = world();
    await flatThenSlab(w);
    expect(await w.inSlab('2026-08-10', 'c')).toBe(false);
    expect(await w.sweep('2026-09-02')).toEqual([]);
    const others = world();
    await flatThenSlab(others);
    others.join('x', '2026-08-07', 'rec-2');
    others.join('y', '2026-08-09', 'rec-2');
    expect(await others.sweep('2026-09-02')).toEqual([
      ['rec-2', '2026-08', 2, 2 * PAY],
    ]);
  });

  it('nor when the term was removed, or a flat rule gave way to a slab rule', async () => {
    const w = world();
    await flatThenSlab(w, 'rec');
    w.clearTerm('2026-08-10');
    expect(await w.sweep('2026-09-02')).toEqual([]);
    const moved = world({
      rules: [
        { id: 'flat', kind: 'PER_JOINING' },
        { id: 'slab', activeFrom: '2026-08-01' },
      ],
    });
    moved.join('a', '2026-06-10');
    await moved.sweep('2026-07-02');
    moved.drop('a', '2026-07-10');
    moved.join('c', '2026-08-05');
    moved.link('a', 'c', '2026-08-06');
    expect(await moved.sweep('2026-09-02')).toEqual([]);
  });

  it('counts it again once the first one’s incentive is rejected, and keeps the sides apart', async () => {
    const w = world();
    await flatThenSlab(w);
    await w.sweep('2026-09-02');
    w.incentives[0]!.status = 'REJECTED';
    expect(await w.sweep('2026-09-03')).toEqual([['rec-2', '2026-08', 1, PAY]]);
    const lead = world({ rules: [{ roleScope: 'TL' }] });
    lead.term('2026-06-01', 'FLAT_PER_JOINING');
    lead.join('a', '2026-06-10');
    lead.drop('a', '2026-06-20');
    lead.incentives.push(paidRow('a', '2026-06-21'));
    lead.join('c', '2026-08-05', 'rec-2');
    lead.link('a', 'c', '2026-08-06');
    expect(await lead.sweep('2026-09-02')).toEqual([['tl', '2026-08', 1, PAY]]);
  });

  it('a row raised for others while the seat was paid elsewhere is not taken as having counted it', async () => {
    const w = world();
    w.term('2026-06-01');
    w.join('a', '2026-06-10');
    await w.sweep('2026-07-02');
    w.drop('a', '2026-07-10');
    w.join('c', '2026-08-05', 'rec-2');
    w.link('a', 'c', '2026-08-06');
    w.join('x', '2026-08-07', 'rec-2');
    expect(await w.sweep('2026-09-02')).toEqual([['rec-2', '2026-08', 1, PAY]]);
    // A comes back: its own closure-slab row still follows the tier of its month.
    w.back('a', '2026-09-05');
    w.join('l1', '2026-06-20', 'rec', '2026-09-05');
    w.join('l2', '2026-06-21', 'rec', '2026-09-05');
    expect(await w.sweep('2026-09-06')).toEqual([
      ['rec', '2026-06', 'a', PAY],
      ['rec', '2026-06', 'l1', 2 * PAY],
      ['rec', '2026-06', 'l2', 2 * PAY],
    ]);
  });
});

/** A paid flat row of the Recruiter's side on one joining. */
const paidRow = (joiningId: string, day: string, amountPaise = PAY): Row => ({
  id: `paid-${joiningId}`,
  kind: 'PER_JOINING',
  ruleId: null,
  rule: null,
  recipientId: 'rec',
  recipient: { role: 'RECRUITER' },
  joiningId,
  month: at('2026-06-01'),
  receiptOn: null,
  status: 'PAID',
  amountPaise,
  amountBeforeDropPaise: null,
  heldAt: null,
  topUpSeq: 0,
  createdAt: noon(day),
});

describe('a slab counted the first one, then the client’s receipts (T-2545f)', () => {
  it('a receipts rule or a percent term set later pays the replacement nothing', async () => {
    const rule = world({
      rules: [
        { id: 'slab' },
        {
          id: 'receipts',
          kind: 'PERCENT_OF_FEE',
          basisPoints: 1_000,
          onReceipts: true,
          activeFrom: '2026-08-01',
        },
      ],
    });
    await replacedAfterSlab(rule);
    rule.bill('c', [['2026-08-20', 5_000_000]]);
    expect(await rule.expectedOn('2026-08-21')).toEqual({});
    expect((await rule.forecast('2026-08-21', 'rec')).expectedPaise).toBe(0);
    expect(await rule.sweep('2026-09-02')).toEqual([]);

    const term = world();
    await replacedAfterSlab(term);
    term.term('2026-08-01', 'PERCENT_OF_REVENUE');
    term.bill('c', [['2026-08-20', 5_000_000]]);
    expect(await term.expected('2026-08-21', 'c')).toBeUndefined();
    expect((await term.forecast('2026-08-21', 'rec')).expectedPaise).toBe(0);
    expect(await term.sweep('2026-09-02')).toEqual([]);
  });

  it('a receipts rule beside the slab pays the one the slab counted, once per receipt', async () => {
    const w = world({
      rules: [
        { id: 'slab' },
        {
          id: 'receipts',
          kind: 'PERCENT_OF_FEE',
          basisPoints: 1_000,
          onReceipts: true,
        },
      ],
    });
    await replacedAfterSlab(w, 'rec-2');
    w.bill('c', [['2026-08-20', 5_000_000]]);
    expect(await w.sweep('2026-09-02')).toEqual([
      ['rec', '2026-06', 'a', 500_000],
    ]);
  });
});

describe('the first one back at Joined beside its replacement, nothing raised yet (T-2544b)', () => {
  const SOURCES: [string, (w: World) => void, RuleOver[]][] = [
    ['a flat rule', () => {}, [{ kind: 'PER_JOINING' }]],
    ['a flat job term', (w) => w.term('2026-05-01', 'FLAT_PER_JOINING'), []],
    ['a closure-slab job term', (w) => w.term('2026-05-01'), []],
    [
      'a percent rule on the fee',
      () => {},
      [{ kind: 'PERCENT_OF_FEE', basisPoints: 2_000 }],
    ],
  ];
  const both = (
    set: (w: World) => void,
    rules: RuleOver[],
    owner: Person = 'rec',
  ) => {
    const w = world({ rules });
    set(w);
    w.join('a', '2026-06-10');
    w.drop('a', '2026-06-20');
    w.join('c', '2026-06-25', owner);
    w.link('a', 'c', '2026-06-26');
    w.back('a', '2026-06-28');
    return w;
  };

  it.each(SOURCES)(
    '%s raises the seat once, on the first one, in one sweep',
    async (_name, set, rules) => {
      const w = both(set, rules);
      expect(await w.sweep('2026-07-02')).toEqual([
        ['rec', '2026-06', 'a', PAY],
      ]);
      expect(await w.sweep('2026-08-02')).toEqual([]);
    },
  );

  it.each(SOURCES)(
    '%s: the same for a chain of three',
    async (_name, set, rules) => {
      const w = both(set, rules);
      w.drop('c', '2026-06-27');
      w.join('d', '2026-06-28');
      w.link('c', 'd', '2026-06-29');
      w.back('c', '2026-06-30');
      expect(await w.sweep('2026-07-02')).toEqual([
        ['rec', '2026-06', 'a', PAY],
      ]);
      // With A gone again, C is the earliest that may earn.
      const later = both(set, rules);
      later.drop('c', '2026-06-27');
      later.join('d', '2026-06-28');
      later.link('c', 'd', '2026-06-29');
      later.back('c', '2026-06-30');
      later.move('a', 'SELECTED', '2026-06-30');
      expect(await later.sweep('2026-07-02')).toEqual([
        ['rec', '2026-06', 'c', PAY],
      ]);
    },
  );

  it('the expected amounts show it once too, before and after it is due, and the list counts the same', async () => {
    for (const [name, set, rules] of SOURCES) {
      // A closure slab has no expected amount.
      if (name.startsWith('a closure')) continue;
      const w = both(set, rules);
      expect(await w.expectedOn('2026-06-29')).toEqual({ a: [PAY] });
      await w.sweep('2026-07-02');
      expect(await w.expectedOn('2026-07-03')).toEqual({});
    }
  });

  it('a recruiter’s own read raises nothing for the later one while the first one may earn', async () => {
    const w = both(() => {}, [{ kind: 'PER_JOINING' }], 'rec-2');
    expect(
      await w.sweep('2026-07-02', { id: 'rec-2', role: 'RECRUITER' }),
    ).toEqual([]);
    expect(await w.sweep('2026-07-03')).toEqual([['rec', '2026-06', 'a', PAY]]);
  });

  it('waits for the first one when the later one falls due before it', async () => {
    const w = both(() => {}, [{ kind: 'PER_JOINING' }]);
    w.joining('a').joiningDate = at('2026-06-30');
    w.client.billingDays = 30;
    // C is due on 25 July, A on 30 July.
    expect(await w.sweep('2026-07-26')).toEqual([]);
    expect(await w.expectedOn('2026-07-26')).toEqual({ a: [PAY] });
    expect(await w.sweep('2026-07-30')).toEqual([['rec', '2026-06', 'a', PAY]]);
  });

  it('across jobs: the first one is on a flat term, the later one under the rule', async () => {
    const w = both(
      (each) => each.term('2026-05-01', 'FLAT_PER_JOINING'),
      [{ kind: 'PER_JOINING' }],
      'rec-2',
    );
    expect(await w.sweep('2026-07-02')).toEqual([['rec', '2026-06', 'a', PAY]]);
  });

  it('goes to the later one when the first one may not earn', async () => {
    const early = both(() => {}, [
      { kind: 'PER_JOINING', activeFrom: '2026-07-01' },
    ]);
    early.joining('c').joiningDate = at('2026-07-01');
    expect(await early.sweep('2026-07-02')).toEqual([
      ['rec', '2026-07', 'c', PAY],
    ]);
    const rejected = both(() => {}, [{ kind: 'PER_JOINING' }]);
    rejected.incentives.push({
      ...paidRow('a', '2026-06-29'),
      ruleId: 'rule',
      rule: rejected.rules[0],
      status: 'REJECTED',
    });
    expect(await rejected.sweep('2026-07-02')).toEqual([
      ['rec', '2026-06', 'c', PAY],
    ]);
    const below = both(
      (w) =>
        w.term('2026-05-01', 'CLOSURE_SLAB', 'rec', [
          { fromJoinings: 2, amountPaise: PAY },
        ]),
      [],
    );
    below.joining('c').joiningDate = at('2026-07-05');
    below.join('x', '2026-07-06');
    expect(await below.sweep('2026-08-02')).toEqual([
      ['rec', '2026-07', 'c', PAY],
      ['rec', '2026-07', 'x', PAY],
    ]);
  });

  it('a closure slab counts the seat once for the others of the month too', async () => {
    const w = both((each) => each.term('2026-05-01'), []);
    w.join('x', '2026-06-12');
    // A and X are two, below the third-joining tier: C lifts nobody.
    expect(await w.sweep('2026-07-02')).toEqual([
      ['rec', '2026-06', 'a', PAY],
      ['rec', '2026-06', 'x', PAY],
    ]);
  });

  it('the later one has its incentive already: the first one gets only what that leaves', async () => {
    for (const [kept, rest] of [
      [PAY, []],
      [400_000, [['rec', '2026-06', 'a', 600_000]]],
    ] as const) {
      for (const [, set, rules] of SOURCES) {
        const w = both(set, rules);
        w.incentives.push({
          ...paidRow('c', '2026-06-27', kept),
          ...(rules.length > 0 && { ruleId: 'rule', rule: w.rules[0] }),
        });
        expect(await w.sweep('2026-07-02')).toEqual(rest);
        if (rest.length > 0) {
          expect(w.events.at(-1)).toMatchObject({
            note: seatHeldNote(PAY, 400_000),
          });
        }
      }
      const flat = both(() => {}, [{ kind: 'PER_JOINING' }]);
      flat.incentives.push({
        ...paidRow('c', '2026-06-27', kept),
        ruleId: 'rule',
        rule: flat.rules[0],
      });
      expect(await flat.expectedOn('2026-07-02')).toEqual(
        rest.length === 0 ? {} : { a: [600_000] },
      );
    }
  });

  it('a slab that counted the later one leaves the first one nothing per joining', async () => {
    const w = world({
      rules: [
        { id: 'flat', kind: 'PER_JOINING', clientId: 'client' },
        { id: 'slab' },
      ],
    });
    w.rules[0]!.active = false;
    w.join('a', '2026-06-10');
    w.drop('a', '2026-06-20');
    w.join('c', '2026-06-25');
    w.link('a', 'c', '2026-06-26');
    expect(await w.sweep('2026-07-02')).toEqual([['rec', '2026-06', 1, PAY]]);
    w.rules[0]!.active = true;
    w.back('a', '2026-07-05');
    // The flat rule beside the slab is C's own: A gets neither.
    expect(await w.expectedOn('2026-07-06')).toEqual({ c: [PAY] });
    expect(await w.sweep('2026-07-06')).toEqual([['rec', '2026-06', 'c', PAY]]);
  });

  it('one earner per receipt, before and after the first one has its own incentive', async () => {
    const receipts: RuleOver = {
      id: 'receipts',
      kind: 'PERCENT_OF_FEE',
      basisPoints: 1_000,
      onReceipts: true,
    };
    const only = both(() => {}, [receipts]);
    only.bill('c', [['2026-06-29', 5_000_000]]);
    expect(await only.sweep('2026-07-02')).toEqual([
      ['rec', '2026-06', 'c', 500_000],
    ]);
    // Beside a flat rule the receipts follow the one who has the seat, whichever rule is read first.
    for (const id of ['a-flat', 'z-flat']) {
      const w = both(() => {}, [receipts, { id, kind: 'PER_JOINING' }]);
      w.rules.sort((x, y) => (String(x.id) < String(y.id) ? -1 : 1));
      w.bill('c', [['2026-06-29', 5_000_000]]);
      expect(
        (await w.sweep('2026-07-02')).map(([, , who, paise]) => [who, paise]),
      ).toEqual(
        id === 'a-flat'
          ? [
              ['a', PAY],
              ['a', 500_000],
            ]
          : [
              ['a', 500_000],
              ['a', PAY],
            ],
      );
    }
  });

  it('holds across pages of the sweep', async () => {
    const w = both(() => {}, [{ kind: 'PER_JOINING' }], 'rec-2');
    w.joining('c').joiningDate = at('2026-06-30');
    for (let i = 0; i < 2_000; i += 1) w.join(`x${i}`, '2026-06-15');
    const raised = await w.sweep('2026-07-02');
    expect(raised).toHaveLength(2_001);
    expect(raised.some(([, , who]) => who === 'c')).toBe(false);
  });
});

describe('the links are read in batches (T-2545f)', () => {
  it('never binds more than 20,000 ids in one read, and finds a seat across two', async () => {
    const reads: number[] = [];
    const links = [{ originalJoiningId: 'j0', replacementJoiningId: 'j15000' }];
    const seats = await loadLinkedSeats(
      {
        replacementCase: {
          findMany: ({ where }: { where: { OR: Row[] } }) => {
            const [to, from] = where.OR as [
              { replacementJoiningId: { in: string[] } },
              { originalJoiningId: { in: string[] } },
            ];
            reads.push(
              to.replacementJoiningId.in.length +
                from.originalJoiningId.in.length,
            );
            return Promise.resolve(
              links.filter(
                (l) =>
                  to.replacementJoiningId.in.includes(l.replacementJoiningId) ||
                  from.originalJoiningId.in.includes(l.originalJoiningId),
              ),
            );
          },
        },
        incentive: { findMany: () => Promise.resolve([]) },
      } as never,
      Array.from({ length: 16_000 }, (_, i) => `j${i}`),
    );
    expect(reads).toEqual([20_000, 12_000]);
    expect(seats.get('j15000')?.joiningIds).toEqual(['j0', 'j15000']);
    expect(seats.get('j0')?.joiningIds).toEqual(['j0', 'j15000']);
  });
});

describe('a flat rule and a slab rule side by side (T-2544c)', () => {
  const FLAT: RuleOver = { id: 'flat', kind: 'PER_JOINING' };
  /** A earned the flat amount, dropped before June's slab was raised, and C took the seat in August. */
  async function besideFlat(rules: RuleOver[], owner: Person = 'rec') {
    const w = world({ rules });
    w.join('a', '2026-06-10');
    // The flat amount falls due at once; June's slab waits for the month to end.
    const raised = await w.sweep('2026-06-12');
    w.drop('a', '2026-06-20');
    w.join('c', '2026-08-05', owner);
    w.link('a', 'c', '2026-08-06');
    return { w, raised };
  }

  it('₹10,000 flat on A, and C counts in August: with X and Y three, at ₹20,000 each', async () => {
    const { w, raised } = await besideFlat([FLAT, { id: 'slab' }]);
    expect(raised).toEqual([['rec', '2026-06', 'a', PAY]]);
    w.rules[0]!.active = false;
    expect(await w.inSlab('2026-08-10', 'c')).toBe(true);
    w.join('x', '2026-08-07');
    w.join('y', '2026-08-09');
    expect(await w.sweep('2026-09-02')).toEqual([
      ['rec', '2026-08', 3, 6 * PAY],
    ]);
    // C has no flat amount of its own: the seat had it on A.
    w.rules[0]!.active = true;
    expect(await w.expectedOn('2026-09-02')).toEqual({ x: [PAY], y: [PAY] });
  });

  it('the seat counts once: the first one the slab counted, or a third one in its place', async () => {
    const first = world({ rules: [FLAT, { id: 'slab' }] });
    await replacedAfterBoth(first);
    expect(await first.sweep('2026-09-02')).toEqual([]);
    const { w } = await besideFlat([FLAT, { id: 'slab' }]);
    expect(await w.sweep('2026-09-02')).toEqual([['rec', '2026-08', 1, PAY]]);
    w.drop('c', '2026-09-05');
    w.join('d', '2026-09-20');
    w.link('c', 'd', '2026-09-21');
    expect(await w.sweep('2026-10-02')).toEqual([]);
  });

  it('on the Team Lead’s side the same', async () => {
    const { w } = await besideFlat(
      [
        { ...FLAT, roleScope: 'TL' },
        { id: 'slab', roleScope: 'TL' },
      ],
      'rec-2',
    );
    expect(await w.sweep('2026-09-02')).toEqual([['tl', '2026-08', 1, PAY]]);
  });

  it('also when the first one’s recruiter has left since', async () => {
    const { w } = await besideFlat([FLAT, { id: 'slab' }], 'rec-2');
    w.people.rec!.archivedAt = at('2026-08-01');
    expect(await w.sweep('2026-09-02')).toEqual([['rec-2', '2026-08', 1, PAY]]);
  });

  it('a slab rule whose maker has left since still counted the seat, so another rule does not', async () => {
    const { w } = await besideFlat([FLAT, { id: 'slab' }]);
    await w.sweep('2026-09-02');
    w.rules[1]!.createdBy = { ...boss, archivedAt: at('2026-09-03') };
    w.rules.push({ ...w.rules[1], id: 'slab-2', createdBy: boss });
    w.drop('c', '2026-09-05');
    w.join('d', '2026-09-20');
    w.link('c', 'd', '2026-09-21');
    expect(
      (await w.sweep('2026-10-02')).filter(([, month]) => month === '2026-09'),
    ).toEqual([]);
  });

  it.each([
    ['started later', { id: 'slab', activeFrom: '2026-08-01' }],
    ['is another Manager’s, who does not cover its recruiter', { id: 'slab' }],
  ] as const)(
    'the replacement stays out when the slab rule %s',
    async (name, slab) => {
      const { w } = await besideFlat([FLAT, slab], 'rec-2');
      if (name.startsWith('is another')) {
        w.rules[1]!.createdBy = {
          id: 'mgr-2',
          role: 'MANAGER',
          archivedAt: null,
        };
        w.people['rec-2']!.reportsToId = 'mgr-2';
      }
      expect(await w.sweep('2026-09-02')).toEqual([]);
      expect(await w.inSlab('2026-09-02', 'c')).toBe(false);
    },
  );

  it('and when a job term paid the first one, also a term that is gone', async () => {
    for (const gone of [false, true]) {
      const w = world();
      w.term('2026-06-01', 'FLAT_PER_JOINING');
      w.join('a', '2026-06-10');
      await w.sweep('2026-06-12');
      w.drop('a', '2026-06-20');
      if (gone) w.clearTerm('2026-07-05');
      w.join('c', '2026-08-05', 'rec-2');
      w.link('a', 'c', '2026-08-06');
      expect(await w.sweep('2026-09-02')).toEqual([]);
      expect(w.incentives).toHaveLength(1);
    }
  });

  it('a row that counted the replacement beside the flat amount is known to have', async () => {
    const { w } = await besideFlat([FLAT, { id: 'slab' }]);
    await w.sweep('2026-09-02');
    w.join('late', '2026-08-20', 'rec', '2026-09-05');
    w.rules[0]!.active = false;
    expect(await w.sweep('2026-09-06')).toEqual([['rec', '2026-08', 2, PAY]]);
  });
});

/** A with its flat amount and its June slab, then replaced by C in August. */
async function replacedAfterBoth(w: World) {
  w.join('a', '2026-06-10');
  expect(await w.sweep('2026-07-02')).toHaveLength(2);
  w.drop('a', '2026-07-10');
  w.join('c', '2026-08-05');
  w.link('a', 'c', '2026-08-06');
}

describe('a link after a slab counted the replacement (T-2544c)', () => {
  /** A's own ₹10,000 lapsed at a Zero client; C's month was raised before anyone linked them. */
  async function late(over: Row, rules: RuleOver[] = [{}], byTerm = true) {
    const w = world({ rules });
    if (byTerm) w.term('2026-06-01', 'FLAT_PER_JOINING');
    w.join('a', '2026-06-10');
    await w.sweep('2026-06-12');
    w.drop('a', '2026-06-20');
    Object.assign(w.incentives[0] as Row, over);
    w.join('c', '2026-08-05', 'rec-2');
    await w.sweep('2026-09-02');
    const slab = w.incentives.at(-1) as Row;
    expect(slab).toMatchObject({ kind: 'SLAB', recipientId: 'rec-2' });
    await w.realLink('a', 'c', '2026-09-05');
    return w;
  }
  const lapsed = { status: 'LAPSED', reason: DROP_RULE_LAPSE_REASON };
  const standing = (w: World) =>
    w.incentives
      .filter((r) => ['PENDING', 'APPROVED', 'PAID'].includes(String(r.status)))
      .map((r) => [r.kind, r.amountPaise]);

  it.each([
    ['lapsed at a Zero client', lapsed],
    ['open at a Full client', { status: 'APPROVED' }],
    ['cut and unpaid', { amountPaise: 400_000, amountBeforeDropPaise: PAY }],
  ])(
    'what the first one had %s does not stand beside it: ₹10,000 for the seat',
    async (_name, over) => {
      const w = await late(over);
      expect(standing(w)).toEqual([['SLAB', PAY]]);
      expect(await w.sweep('2026-09-06')).toEqual([]);
      // Nor does it come back when they return.
      w.back('a', '2026-09-10');
      expect(await w.sweep('2026-09-11')).toEqual([]);
    },
  );

  it('what the first one was paid stays, and the slab row with it', async () => {
    const w = await late({ status: 'PAID' });
    expect(standing(w)).toEqual([
      ['PER_JOINING', PAY],
      ['SLAB', PAY],
    ]);
    expect(await w.sweep('2026-09-06')).toEqual([]);
  });

  it('beside a flat rule the first one gets its flat amount back', async () => {
    const w = await late(
      lapsed,
      [{ id: 'flat', kind: 'PER_JOINING' }, { id: 'slab' }],
      false,
    );
    // The replacement's own flat amount lapses; the seat has one flat amount and one slab count.
    expect(standing(w)).toEqual([
      ['PER_JOINING', PAY],
      ['SLAB', PAY],
    ]);
    expect(await w.sweep('2026-09-06')).toEqual([]);
  });

  it('the sides stay apart', async () => {
    const lead = world({ rules: [{ roleScope: 'TL' }] });
    lead.term('2026-06-01', 'FLAT_PER_JOINING');
    lead.join('a', '2026-06-10');
    await lead.sweep('2026-06-12');
    lead.drop('a', '2026-06-20');
    Object.assign(lead.incentives[0] as Row, lapsed);
    lead.join('c', '2026-08-05', 'rec-2');
    await lead.sweep('2026-09-02');
    await lead.realLink('a', 'c', '2026-09-05');
    expect(standing(lead)).toEqual([
      ['PER_JOINING', PAY],
      ['SLAB', PAY],
    ]);
  });
});

describe('the slab row that took a seat is rejected or cancelled (T-2552a)', () => {
  /** A's own ₹10,000 lapsed at the link, as C counted in R2's August row. */
  async function taken(rules: RuleOver[] = [{}]) {
    const w = world({ rules });
    w.term('2026-06-01', 'FLAT_PER_JOINING');
    w.join('a', '2026-06-10');
    await w.sweep('2026-06-12');
    w.drop('a', '2026-06-20');
    w.join('c', '2026-08-05', 'rec-2');
    await w.sweep('2026-09-02');
    const slab = w.incentives.at(-1) as Row;
    expect(slab).toMatchObject({ kind: 'SLAB', recipientId: 'rec-2' });
    await w.realLink('a', 'c', '2026-09-05');
    expect(w.incentives[0]).toMatchObject({ status: 'LAPSED' });
    return { w, slab, own: w.incentives[0] as Row };
  }

  it.each(['REJECTED', 'CANCELLED'])(
    '%s: the first one’s ₹10,000 comes back, to be approved again, and the seat earns it once',
    async (status) => {
      const { w, slab, own } = await taken();
      expect(await w.slabGone(slab, '2026-09-10', status)).toEqual([
        { latest: 'c', earlier: ['a'] },
      ]);
      expect(own).toMatchObject({
        status: 'PENDING',
        reason: null,
        amountPaise: PAY,
        approvedAt: null,
      });
      expect(w.events.at(-1)).toMatchObject({
        kind: 'RELEASED',
        fromStatus: 'LAPSED',
        toStatus: 'PENDING',
        note: SLAB_GONE_NOTE,
      });
      expect(await w.sweep('2026-09-11')).toEqual([]);
      // Asked again it finds nothing.
      expect(await w.slabGone(slab, '2026-09-12', status)).toEqual([]);
    },
  );

  it('nothing comes back while another slab row that counted the seat stands', async () => {
    const { w, slab, own } = await taken();
    const { id: _id, ...copy } = slab;
    w.incentives.push({
      ...copy,
      id: 'top-up',
      topUpSeq: 1,
      status: 'PENDING',
    });
    expect(await w.slabGone(slab, '2026-09-10')).toEqual([]);
    expect(own.status).toBe('LAPSED');
  });

  it('nor while the replacement has an incentive of its own', async () => {
    const { w, slab, own } = await taken();
    w.incentives.push({
      ...own,
      id: 'of-c',
      joiningId: 'c',
      recipientId: 'rec-2',
      status: 'PAID',
      reason: null,
      createdAt: noon('2026-09-06'),
      events: [],
    });
    Object.defineProperty(w.incentives.at(-1), 'joining', {
      enumerable: true,
      get: () => w.joining('c'),
    });
    expect(await w.slabGone(slab, '2026-09-10')).toEqual([]);
    expect(own.status).toBe('LAPSED');
  });

  it('another person’s, another month’s or the other side’s row brings nothing back', async () => {
    const { w, slab, own } = await taken();
    slab.status = 'REJECTED';
    const ask = (over: Row) =>
      restoreAfterSlab(
        w.writer(),
        {
          recipientId: 'rec-2',
          month: slab.month as Date,
          side: 'RECRUITER',
          ...over,
        } as Parameters<typeof restoreAfterSlab>[1],
        'boss',
      );
    expect(await ask({ recipientId: 'rec' })).toEqual([]);
    expect(await ask({ month: at('2026-07-01') })).toEqual([]);
    expect(await ask({ side: 'TL', recipientId: 'tl' })).toEqual([]);
    expect(own.status).toBe('LAPSED');
    expect(await ask({})).toHaveLength(1);
    expect(own.status).toBe('PENDING');
  });

  it('a job term’s row stays lapsed beside a slab that pays the seat, also when the term is gone since', async () => {
    const { w, slab, own } = await taken();
    const { id: _id, ...copy } = slab;
    w.incentives.push({
      ...copy,
      id: 'top-up',
      topUpSeq: 1,
      status: 'PENDING',
    });
    w.clearTerm('2026-09-08');
    const topUp = w.incentives.at(-1) as Row;
    expect(await w.slabGone(topUp, '2026-09-10')).toEqual([]);
    expect(slab.status).toBe('PENDING');
    expect(own.status).toBe('LAPSED');
  });

  it('locks who is in the seat, then the cases, and reads the seat again before it writes', async () => {
    const { w, slab, own } = await taken();
    slab.status = 'REJECTED';
    const tx = w.writer();
    const locks: string[] = [];
    tx.$queryRaw = ((sql: TemplateStringsArray) => {
      const text = sql.join('?');
      locks.push(text.includes('replacement_cases') ? 'cases' : 'submissions');
      // A slab row that counted the seat landed while this waited.
      if (locks.length === 1) slab.status = 'PENDING';
      return Promise.resolve([]);
    }) as never;
    const ask = {
      recipientId: 'rec-2',
      month: slab.month as Date,
      side: 'RECRUITER' as const,
    };
    expect(await restoreAfterSlab(tx, ask, 'boss')).toEqual([]);
    expect(locks).toEqual(['submissions', 'cases']);
    expect(own.status).toBe('LAPSED');
  });

  it('a row lapsed for another reason stays lapsed', async () => {
    const { w, slab, own } = await taken();
    own.reason = DROP_RULE_LAPSE_REASON;
    expect(await w.slabGone(slab, '2026-09-10')).toEqual([]);
    expect(own.status).toBe('LAPSED');
  });
});

describe('a row that left the replacement out is not taken as having counted it (T-2544c)', () => {
  /** Both at Joined in June; X, of the replacement's recruiter, gives R2 a June row without C. */
  function both(rules: RuleOver[]) {
    const w = world({ rules });
    w.join('a', '2026-06-10');
    w.drop('a', '2026-06-12');
    w.join('c', '2026-06-15', 'rec-2');
    w.link('a', 'c', '2026-06-16');
    w.back('a', '2026-06-20');
    w.join('x', '2026-06-18', 'rec-2');
    return w;
  }
  /** The client of one joining bills after 30 days, so what waits for it falls due later. */
  const slow = (w: World, id: string) => {
    const submission = w.joining(id).submission as Row;
    const requirement = submission.requirement as Row;
    submission.requirement = {
      ...requirement,
      client: { ...(requirement.client as Row), billingDays: 30 },
    };
  };

  it('the first one’s month waits for another client’s billing days: it still gets its own later', async () => {
    const w = both([{}]);
    // Another joining of A's recruiter in June falls due on 15 July.
    w.join('slow', '2026-06-15');
    slow(w, 'slow');
    expect(await w.sweep('2026-07-02')).toEqual([['rec-2', '2026-06', 1, PAY]]);
    expect(await w.sweep('2026-07-16')).toEqual([
      ['rec', '2026-06', 2, 2 * PAY],
    ]);
    expect(await w.sweep('2026-07-17')).toEqual([]);
  });

  it('nor by the replacement’s recruiter’s own read', async () => {
    const w = both([{}]);
    const own = { id: 'rec-2', role: 'RECRUITER' as const };
    expect(await w.sweep('2026-07-02', own)).toEqual([
      ['rec-2', '2026-06', 1, PAY],
    ]);
    expect(await w.sweep('2026-07-03')).toEqual([['rec', '2026-06', 1, PAY]]);
  });

  it('nor when the first one waited for its own amount per joining', async () => {
    const w = both([{}]);
    w.term('2026-06-01', 'FLAT_PER_JOINING');
    w.joining('a').joiningDate = at('2026-07-01');
    slow(w, 'a');
    expect(await w.sweep('2026-07-02')).toEqual([['rec-2', '2026-06', 1, PAY]]);
    expect(await w.sweep('2026-07-03')).toEqual([]);
    // Due on 31 July.
    expect(await w.sweep('2026-08-01')).toEqual([['rec', '2026-07', 'a', PAY]]);
    expect(await w.sweep('2026-08-02')).toEqual([]);
  });

  it('a claim that began only after the row does not undo what the row counted', async () => {
    const w = both([{ activeFrom: '2026-06-01' }]);
    w.joining('a').joiningDate = at('2026-05-10');
    expect(await w.sweep('2026-07-02')).toEqual([
      ['rec-2', '2026-06', 2, 2 * PAY],
    ]);
    // A flat rule made later would pay A too: the seat was counted on C already.
    w.rules.push({
      ...w.rules[0],
      id: 'flat',
      kind: 'PER_JOINING',
      amountPaise: PAY,
      slabs: [],
      activeFrom: at('2026-05-01'),
      createdAt: noon('2026-07-05'),
    });
    expect(
      (await w.sweep('2026-07-06')).filter(([, , who]) => who === 'a'),
    ).toEqual([]);
  });
});

describe('slabIncentiveIdsOf: the slab rows of one candidate (T-2138)', () => {
  it('is the row that counted them for the Recruiter and for the Team Lead, not another month or person', async () => {
    const w = world({ rules: [{}, { id: 'rule-tl', roleScope: 'TL' }] });
    w.join('a', '2026-06-10');
    w.join('x', '2026-06-12');
    w.join('late', '2026-07-03');
    w.join('other', '2026-06-15', 'rec-2');
    await w.sweep('2026-08-02');
    expect(await w.slabsOf('2026-08-02', 'a')).toEqual([
      ['rec', '2026-06', 2],
      ['tl', '2026-06', 3],
    ]);
    expect(await w.slabsOf('2026-08-02', 'late')).toEqual([
      ['rec', '2026-07', 1],
      ['tl', '2026-07', 1],
    ]);
  });

  it('is nothing for a candidate who never joined, or of another agency', async () => {
    const w = world();
    w.join('a', '2026-06-10');
    await w.sweep('2026-07-02');
    expect(await w.slabsOf('2026-07-02', 'nobody')).toEqual([]);
    expect(await w.slabsOf('2026-07-02', 'a', 'other-agency')).toEqual([]);
  });

  it('leaves out a row that did not count them: dropped before the month was raised, or on a job term', async () => {
    const w = world();
    w.join('gone', '2026-06-10');
    w.join('x', '2026-06-12');
    w.drop('gone', '2026-06-20');
    await w.sweep('2026-07-02');
    expect(await w.slabsOf('2026-07-02', 'gone')).toEqual([]);
    expect(await w.slabsOf('2026-07-02', 'x')).toEqual([['rec', '2026-06', 1]]);
    // A term set after the row was written changes nothing about whom the row counted.
    w.term('2026-07-05');
    expect(await w.slabsOf('2026-07-06', 'x')).toEqual([['rec', '2026-06', 1]]);
  });

  it('stays with the candidate who was counted after a drop and a replacement, never the replacement', async () => {
    const w = world();
    await replacedAfterSlab(w);
    await w.sweep('2026-09-02');
    expect(await w.slabsOf('2026-09-02', 'a')).toEqual([['rec', '2026-06', 1]]);
    expect(await w.slabsOf('2026-09-02', 'c')).toEqual([]);
  });

  it.each(['REJECTED', 'CANCELLED', 'LAPSED'])(
    'leaves out a %s row',
    async (status) => {
      const w = world();
      w.join('a', '2026-06-10');
      await w.sweep('2026-07-02');
      w.incentives[0]!.status = status;
      expect(await w.slabsOf('2026-07-02', 'a')).toEqual([]);
    },
  );
});
