import type { Prisma } from '../generated/prisma/client.js';
import type { IncentiveRoleScope } from '../generated/prisma/enums.js';
import {
  DROP_DAY_OUTSIDE_NOTE,
  DROP_HOLD_REASON,
  DROP_RULE_LAPSE_REASON,
  INCENTIVE_SIDES,
  SEAT_PAID_REASON,
  applyDropIncentiveRule,
  holdDroppedIncentives,
  lapseReplacementIncentives,
  originalIncentiveStands,
  recutDropRuleIncentives,
  releaseIncentiveHold,
  seatPaidNote,
} from './incentive-sync.js';

/**
 * One seat pays one full amount per side (T-2544, D-22544), over several calls in a row: a small in-memory store that
 * answers the `where` shapes these functions send, so the totals asserted are what the rows really hold.
 */
type Row = Record<string, unknown> & {
  id: string;
  status: string;
  amountPaise: number;
  joiningId: string;
};
type Where = Record<string, unknown>;

const OPERATORS: Record<string, (value: unknown, arg: never) => boolean> = {
  in: (value, arg: unknown[]) => arg.includes(value),
  notIn: (value, arg: unknown[]) => !arg.includes(value),
  not: (value, arg) => value !== arg,
};

function matches(row: Where, where: Where): boolean {
  return Object.entries(where).every(([key, want]) => {
    if (key === 'OR') return (want as Where[]).some((w) => matches(row, w));
    const value = row[key];
    if (want === null || typeof want !== 'object') return value === want;
    const [op] = Object.keys(want);
    const operator = op === undefined ? undefined : OPERATORS[op];
    if (operator) return operator(value, (want as Where)[op!] as never);
    const nested = 'is' in want ? (want as { is: Where }).is : (want as Where);
    return value !== null && matches(value as Where, nested);
  });
}

/** The seat's rows and its replacement links, `[dropped, replacement]`. */
function seat(rows: Row[], links: [string, string][] = []) {
  const events: Record<string, unknown>[] = [];
  const locked: unknown[][] = [];
  const tx = {
    $queryRaw: (_sql: TemplateStringsArray, ...values: unknown[]) => {
      locked.push(values);
      return Promise.resolve([]);
    },
    joining: {
      findUnique: ({ where }: { where: { submissionId: string } }) =>
        Promise.resolve({ id: where.submissionId.replace('s-', '') }),
    },
    replacementCase: {
      findMany: ({ where }: { where: Where }) =>
        Promise.resolve(
          links
            .map(([originalJoiningId, replacementJoiningId]) => ({
              status: 'FULFILLED',
              originalJoiningId,
              replacementJoiningId,
            }))
            .filter((link) => matches(link, where)),
        ),
      findFirst: ({ where }: { where: Where }) => {
        const link = links.find(([, to]) => to === where.replacementJoiningId);
        return Promise.resolve(link ? { originalJoiningId: link[0] } : null);
      },
    },
    incentive: {
      findMany: ({ where }: { where: Where }) =>
        Promise.resolve(
          rows.filter((r) => matches(r, where)).map((r) => ({ ...r })),
        ),
      findFirst: ({ where }: { where: Where }) =>
        Promise.resolve(rows.find((r) => matches(r, where)) ?? null),
      count: ({ where }: { where: Where }) =>
        Promise.resolve(rows.filter((r) => matches(r, where)).length),
      updateMany: ({ where, data }: { where: Where; data: Where }) => {
        const hit = rows.filter((r) => matches(r, where));
        for (const r of hit) Object.assign(r, data);
        return Promise.resolve({ count: hit.length });
      },
      aggregate: ({ where }: { where: Where }) =>
        Promise.resolve({
          _max: {
            topUpSeq: Math.max(
              ...rows
                .filter((r) => matches(r, where))
                .map((r) => r.topUpSeq as number),
            ),
          },
        }),
      create: ({ data }: { data: Where }) => {
        const like = rows.find(
          (r) =>
            r.joiningId === data.joiningId &&
            r.recipientId === data.recipientId,
        );
        const id = `rest-${rows.length}`;
        rows.push({
          ...like,
          status: 'PENDING',
          reason: null,
          heldAt: null,
          holdReason: null,
          amountBeforeDropPaise: null,
          ...data,
          id,
        } as Row);
        return Promise.resolve({ id });
      },
    },
    incentiveEvent: {
      create: ({ data }: { data: Record<string, unknown> }) => {
        events.push(data);
        return Promise.resolve({ id: 'e' });
      },
    },
  };
  const db = tx as unknown as Prisma.TransactionClient;
  const of = (status: string[], side: IncentiveRoleScope = 'RECRUITER') =>
    rows
      .filter(
        (r) =>
          status.includes(r.status) &&
          (r.rule as { roleScope: string }).roleScope === side,
      )
      .reduce((sum, r) => sum + r.amountPaise, 0);
  return {
    db,
    rows,
    events,
    locked,
    /** What the seat pays once everything open is paid. */
    total: (side?: IncentiveRoleScope) =>
      of(['PENDING', 'APPROVED', 'PAID'], side),
    open: (side?: IncentiveRoleScope) => of(['PENDING', 'APPROVED'], side),
    row: (id: string) => rows.find((r) => r.id === id)!,
    /** What `ReplacementCasesService.link` does once the case is FULFILLED. */
    link: async (original: string, replacement: string) => {
      links.push([original, replacement]);
      await releaseIncentiveHold(db, { joiningId: original }, 'u-1');
      for (const side of INCENTIVE_SIDES) {
        if (await originalIncentiveStands(db, replacement, side)) {
          await lapseReplacementIncentives(db, replacement, 'u-1', side);
        }
      }
    },
  };
}

const FULL = 3_000_000;
const CUT = 1_000_000;

const row = (joiningId: string, over: Record<string, unknown> = {}): Row => ({
  id: `i-${joiningId}`,
  status: 'PENDING',
  amountPaise: FULL,
  amountBeforeDropPaise: null,
  ruleId: 'r-1',
  rule: { roleScope: 'RECRUITER' },
  recipientId: 'rec-1',
  recipient: { role: 'RECRUITER' },
  joiningId,
  joining: { id: joiningId, submissionId: `s-${joiningId}` },
  receiptOn: null,
  topUpSeq: 0,
  reason: null,
  heldAt: null,
  holdReason: null,
  ...over,
});
const cut = (over: Record<string, unknown> = {}) =>
  row('a', { amountPaise: CUT, amountBeforeDropPaise: FULL, ...over });
const paid = (joiningId: string, amountPaise = FULL, over = {}) =>
  row(joiningId, { status: 'PAID', amountPaise, ...over });

describe('linking a replacement that was already paid (T-2544, D-22544)', () => {
  it('raises no rest beside a full payment of the replacement: 10,000 + 30,000 paid stays 40,000, never 60,000', async () => {
    const s = seat([cut({ status: 'PAID' }), paid('c')]);
    await s.link('a', 'c');
    expect(s.rows).toHaveLength(2);
    expect(s.open()).toBe(0);
    expect(s.total()).toBe(CUT + FULL);
    expect(s.row('i-a')).toMatchObject({ status: 'PAID', amountPaise: CUT });
    expect(s.row('i-c')).toMatchObject({ status: 'PAID', amountPaise: FULL });
    // Said once on the paid row, whose cut is settled.
    expect(s.events).toEqual([
      {
        incentiveId: 'i-a',
        kind: 'REDUCED',
        fromStatus: 'PAID',
        toStatus: 'PAID',
        note: seatPaidNote(2_000_000, 0),
        byId: 'u-1',
      },
    ]);
    await releaseIncentiveHold(s.db, { submissionId: 's-a' }, 'u-1');
    expect(s.total()).toBe(CUT + FULL);
    expect(s.events).toHaveLength(1);
  });

  it('raises the rest less what the replacement was paid: 10,000 + 15,000 paid leaves 5,000, once', async () => {
    const s = seat([cut({ status: 'PAID' }), paid('c', 1_500_000)]);
    await s.link('a', 'c');
    expect(s.total()).toBe(FULL);
    expect(s.open()).toBe(500_000);
    expect(s.rows.at(-1)).toMatchObject({
      joiningId: 'a',
      topUpSeq: 1,
      amountPaise: 500_000,
      status: 'PENDING',
    });
    expect(s.events.at(-1)).toMatchObject({ kind: 'RAISED' });
    expect(s.events.at(-1)?.note).toContain(seatPaidNote(2_000_000, 500_000));
    await releaseIncentiveHold(s.db, { joiningId: 'a' }, 'u-1', 'Again.');
    await releaseIncentiveHold(s.db, { submissionId: 's-a' }, 'u-1');
    expect(s.total()).toBe(FULL);
  });

  const gone = [
    ['an unpaid cut row', cut()],
    ['an approved cut row', cut({ status: 'APPROVED' })],
    [
      'a row the Zero rule lapsed',
      row('a', { status: 'LAPSED', reason: DROP_RULE_LAPSE_REASON }),
    ],
    [
      'a held row',
      row('a', { heldAt: new Date(), holdReason: DROP_HOLD_REASON }),
    ],
    ['a row the Full rule left open', row('a', { status: 'APPROVED' })],
  ] as const;

  it.each(gone)(
    '%s does not come back when the replacement was paid in full: the seat pays 30,000',
    async (_name, original) => {
      const s = seat([{ ...original }, paid('c')]);
      await s.link('a', 'c');
      expect(s.total()).toBe(FULL);
      expect(s.row('i-a')).toMatchObject({
        status: 'LAPSED',
        reason: SEAT_PAID_REASON,
        heldAt: null,
        holdReason: null,
      });
      expect(s.events).toEqual([
        {
          incentiveId: 'i-a',
          kind: 'LAPSED',
          fromStatus: original.status,
          toStatus: 'LAPSED',
          note: SEAT_PAID_REASON,
          byId: 'u-1',
        },
      ]);
      // The seat's incentive is the replacement's now, and a return to Joined brings nothing back.
      expect(await originalIncentiveStands(s.db, 'c', 'RECRUITER')).toBe(false);
      await releaseIncentiveHold(s.db, { submissionId: 's-a' }, 'u-1');
      expect(s.total()).toBe(FULL);
    },
  );

  it.each(gone)(
    '%s comes back at what is left when the replacement was paid in part, and its open rest lapses',
    async (_name, original) => {
      const s = seat([
        { ...original },
        paid('c', CUT),
        row('c', { id: 'i-c2', topUpSeq: 1, amountPaise: 2_000_000 }),
      ]);
      await s.link('a', 'c');
      expect(s.row('i-a')).toMatchObject({
        status: 'PENDING',
        amountPaise: 2_000_000,
        amountBeforeDropPaise: null,
        heldAt: null,
      });
      expect(s.row('i-c2').status).toBe('LAPSED');
      expect(s.total()).toBe(FULL);
      expect(s.events[0]?.note).toContain(seatPaidNote(FULL, 2_000_000));
      await releaseIncentiveHold(s.db, { submissionId: 's-a' }, 'u-1');
      expect(s.total()).toBe(FULL);
    },
  );

  it.each(gone)(
    '%s comes back whole when the replacement is not paid yet, and only the replacement lapses',
    async (_name, original) => {
      const s = seat([{ ...original }, row('c')]);
      await s.link('a', 'c');
      expect(s.row('i-a')).toMatchObject({ amountPaise: FULL, heldAt: null });
      expect(s.row('i-c').status).toBe('LAPSED');
      expect(s.total()).toBe(FULL);
    },
  );

  it('counts each side apart: a paid Team Lead takes nothing from the Recruiter', async () => {
    const tl = { rule: { roleScope: 'TL' }, recipientId: 'tl-1' };
    const s = seat([
      cut(),
      cut({ id: 'i-a-tl', ...tl }),
      paid('c', FULL, { id: 'i-c-tl', ...tl }),
      row('c'),
    ]);
    await s.link('a', 'c');
    expect(s.row('i-a')).toMatchObject({
      status: 'PENDING',
      amountPaise: FULL,
    });
    expect(s.row('i-a-tl').status).toBe('LAPSED');
    expect(s.row('i-c').status).toBe('LAPSED');
    expect(s.total()).toBe(FULL);
    expect(s.total('TL')).toBe(FULL);
  });

  it('puts a job term row on the side of its recipient', async () => {
    const term = { ruleId: null, rule: null };
    const s = seat([
      cut(term),
      paid('c', FULL, {
        ...term,
        recipientId: 'tl-1',
        recipient: { role: 'TL' },
      }),
    ]);
    await releaseIncentiveHold(s.db, { joiningId: 'a' }, 'u-1');
    expect(s.row('i-a').amountPaise).toBe(FULL);
  });

  it('counts the whole chain: what the first joining and a later replacement were paid', async () => {
    // b was replaced by a, a by c, and d replaced c before c was linked.
    const s = seat(
      [paid('b', 500_000), cut(), paid('c', 700_000), paid('d', 300_000)],
      [
        ['b', 'a'],
        ['c', 'd'],
      ],
    );
    await s.link('a', 'c');
    expect(s.row('i-a').amountPaise).toBe(1_500_000);
    expect(s.total()).toBe(FULL);
    // The rows of the others are locked while their payments are counted.
    expect(s.locked).toEqual([[['b', 'c', 'd']]]);
  });

  it('takes a payment off once over several receipt rows', async () => {
    const half = FULL / 2;
    const day = (n: number) => new Date(Date.UTC(2026, 10, n));
    const s = seat([
      cut({
        status: 'PAID',
        amountPaise: 500_000,
        amountBeforeDropPaise: half,
        receiptOn: day(1),
      }),
      cut({
        id: 'i-a2',
        amountPaise: 500_000,
        amountBeforeDropPaise: half,
        receiptOn: day(2),
      }),
      paid('c', 1_200_000),
    ]);
    await s.link('a', 'c');
    expect(s.total()).toBe(FULL);
  });

  it('ends on a cycle of links and reads nothing for a seat of one', async () => {
    const s = seat([cut(), paid('c')], [['c', 'a']]);
    await s.link('a', 'c');
    expect(s.total()).toBe(FULL);
    const alone = seat([cut()]);
    await releaseIncentiveHold(alone.db, { submissionId: 's-a' }, 'u-1');
    expect(alone.total()).toBe(FULL);
    expect(alone.locked).toEqual([]);
  });
});

describe('the drop rule on a paid part and its rest (T-2544, D-22544)', () => {
  /** Joined 1 Nov 2026, 90 days. */
  const on = (dropDay: string, rule: 'PRO_RATA' | 'ZERO' = 'PRO_RATA') => ({
    rule,
    joiningId: 'a',
    joiningDay: '2026-11-01',
    dropDay,
    replacementDays: 90,
    userId: 'u-1',
  });
  const DAY_30 = '2026-12-01';
  const DAY_45 = '2026-12-16';
  const DAY_60 = '2026-12-31';
  const outside = (s: ReturnType<typeof seat>) =>
    releaseIncentiveHold(
      s.db,
      { joiningId: 'a' },
      'u-1',
      DROP_DAY_OUTSIDE_NOTE,
    );
  const inside = async (s: ReturnType<typeof seat>, day: string) => {
    await holdDroppedIncentives(s.db, 'a', 'u-1');
    return applyDropIncentiveRule(s.db, on(day));
  };

  it('day 30 to outside and back to day 30 pays 10,000 again, not 16,667, however often', async () => {
    const s = seat([cut({ status: 'PAID' })]);
    for (let round = 0; round < 3; round += 1) {
      await outside(s);
      expect(s.total()).toBe(FULL);
      expect(await inside(s, DAY_30)).toEqual({
        lapsed: 1,
        reduced: 0,
        released: 0,
      });
      expect(s.total()).toBe(CUT);
      expect(s.rows).toHaveLength(2);
    }
    expect(s.events.at(-1)?.note).toContain('₹10,000 of ₹30,000');
    // A replacement then completes the seat's one full amount.
    await s.link('a', 'c');
    expect(s.total()).toBe(FULL);
  });

  it('back to a later day keeps what that day earns less what is paid, and a correction works it out again', async () => {
    const s = seat([cut({ status: 'PAID' })]);
    await outside(s);
    await inside(s, DAY_45);
    expect(s.total()).toBe(1_500_000);
    expect(s.open()).toBe(500_000);
    expect(s.rows[1]).toMatchObject({
      amountBeforeDropPaise: 2_000_000,
      heldAt: null,
    });
    await recutDropRuleIncentives(s.db, on(DAY_60));
    expect(s.total()).toBe(2_000_000);
    await recutDropRuleIncentives(s.db, on('2026-11-10'));
    expect(s.total()).toBe(CUT);
    await recutDropRuleIncentives(s.db, on(DAY_45));
    expect(s.total()).toBe(1_500_000);
  });

  it('Zero lapses the rest and leaves the paid part', async () => {
    const s = seat([cut({ status: 'PAID' })]);
    await outside(s);
    await applyDropIncentiveRule(s.db, on(DAY_30, 'ZERO'));
    expect(s.total()).toBe(CUT);
  });

  it('shares what is left over two open rows to the paisa, and keeps another receipt day and person apart', async () => {
    const s = seat([
      paid('a', 100),
      row('a', { id: 'i-2', topUpSeq: 1, amountPaise: 100 }),
      row('a', { id: 'i-3', topUpSeq: 2, amountPaise: 101 }),
      row('a', { id: 'i-4', receiptOn: new Date(0), amountPaise: 300 }),
      row('a', { id: 'i-5', ruleId: 'r-2', amountPaise: 300 }),
    ]);
    await applyDropIncentiveRule(s.db, on(DAY_60));
    // 301 whole on day 60 of 90: 201 kept, 100 paid, 101 left for 100 + 101.
    expect(s.row('i-2').amountPaise + s.row('i-3').amountPaise).toBe(101);
    expect(s.row('i-4').amountPaise).toBe(200);
    expect(s.row('i-5').amountPaise).toBe(200);
  });
});
