import { droppedIncentiveKeptPaise } from '@fa/shared';
import {
  EVER_JOINED_SUBMISSION,
  JOINED_JOINING,
} from '../common/joined-joining.js';
import { LIVE_SUBMISSION } from '../common/live-submission.js';
import type { Prisma } from '../generated/prisma/client.js';
import {
  COUNTED_JOINING,
  DROPPED_OUTSIDE_PERIOD_JOINING,
  DROPPED_PAYABLE_JOINING,
  dropDaysServed,
  raisedDropAmountPaise,
  DROP_HOLD_REASON,
  DROP_RULE_FULL_RELEASED_NOTE,
  DROP_RULE_KEPT_WHOLE_NOTE,
  DROP_RULE_LAPSE_REASON,
  DROP_RULE_RESTORED_NOTE,
  LEFT_JOINED_REASON,
  applyDropIncentiveRule,
  droppedIncentiveNote,
  REPLACEMENT_SEAT_REASON,
  coveredByOriginal,
  dropRestNote,
  droppedOutsidePeriod,
  DROP_DAY_CORRECTED_NOTE,
  DROP_DAY_OUTSIDE_NOTE,
  holdDroppedIncentives,
  recutDropRuleIncentives,
  lapseIncentives,
  lapseReplacementIncentives,
  onSide,
  originalIncentiveStands,
  sideOfIncentive,
  releaseIncentiveHold,
} from './incentive-sync.js';

describe('incentive hold on a drop (T-1748, FLOW-048)', () => {
  const tx = {
    incentive: { findMany: vi.fn(), updateMany: vi.fn() },
    incentiveEvent: { create: vi.fn() },
    joining: { findUnique: vi.fn() },
    replacementCase: { findMany: vi.fn().mockResolvedValue([]) },
  };
  const db = tx as unknown as Prisma.TransactionClient;
  const move = (from: string, to: string) =>
    ({ submissionId: 's-1', from, to, userId: 'u-1' }) as Parameters<
      typeof lapseIncentives
    >[1];

  beforeEach(() => {
    vi.clearAllMocks();
    tx.incentive.findMany.mockResolvedValue([]);
    tx.incentive.updateMany.mockResolvedValue({ count: 1 });
  });

  it('holds nothing on a drop itself: the hold follows the replacement case (the payout audit)', async () => {
    tx.incentive.findMany.mockResolvedValue([
      { id: 'i-1', status: 'APPROVED' },
    ]);
    await lapseIncentives(db, move('JOINED', 'DROPPED'));
    // No clause guess of its own any more: `onDropAfterJoining` holds through `holdDroppedIncentives` when a case is open.
    expect(tx.joining.findUnique).not.toHaveBeenCalled();
    expect(tx.incentive.findMany).not.toHaveBeenCalled();
    expect(tx.incentive.updateMany).not.toHaveBeenCalled();
    expect(tx.incentiveEvent.create).not.toHaveBeenCalled();
  });

  it('holdDroppedIncentives holds an approved incentive of the joining, clearing the approval, with a HELD event', async () => {
    tx.incentive.findMany.mockResolvedValue([
      { id: 'i-1', status: 'APPROVED' },
    ]);
    expect(await holdDroppedIncentives(db, 'j-1', 'u-1')).toBe(1);
    expect(tx.incentive.findMany.mock.calls[0][0].where).toEqual({
      joiningId: 'j-1',
      status: { in: ['PENDING', 'APPROVED'] },
      heldAt: null,
      // A cut row is payable at the cut, never held again (T-2546).
      amountBeforeDropPaise: null,
    });
    expect(tx.incentive.updateMany.mock.calls[0][0].where).toEqual({
      id: 'i-1',
      status: 'APPROVED',
      heldAt: null,
    });
    expect(tx.incentive.updateMany.mock.calls[0][0].data).toMatchObject({
      status: 'PENDING',
      approvedAt: null,
      approvedById: null,
      holdReason: DROP_HOLD_REASON,
    });
    expect(tx.incentive.updateMany.mock.calls[0][0].data.heldAt).toBeInstanceOf(
      Date,
    );
    expect(tx.incentiveEvent.create.mock.calls[0][0].data).toMatchObject({
      incentiveId: 'i-1',
      kind: 'HELD',
      fromStatus: 'APPROVED',
      toStatus: 'PENDING',
      byId: 'u-1',
    });
  });

  it('holdDroppedIncentives writes no event and counts nothing when the row changed meanwhile, or nothing is open', async () => {
    tx.incentive.findMany.mockResolvedValue([
      { id: 'i-1', status: 'APPROVED' },
    ]);
    tx.incentive.updateMany.mockResolvedValue({ count: 0 });
    expect(await holdDroppedIncentives(db, 'j-1', 'u-1')).toBe(0);
    expect(tx.incentiveEvent.create).not.toHaveBeenCalled();
    tx.incentive.findMany.mockResolvedValue([]);
    expect(await holdDroppedIncentives(db, 'j-1', 'u-1')).toBe(0);
  });

  it('still lapses on any other move out of Joined, and clears a hold', async () => {
    tx.incentive.findMany.mockResolvedValue([{ id: 'i-1', status: 'PENDING' }]);
    await lapseIncentives(db, move('JOINED', 'SELECTED'));

    expect(tx.incentive.updateMany.mock.calls[0][0].data).toMatchObject({
      status: 'LAPSED',
      reason: LEFT_JOINED_REASON,
      heldAt: null,
      holdReason: null,
    });
    expect(tx.incentiveEvent.create.mock.calls[0][0].data.kind).toBe('LAPSED');
  });

  it('lifts the drop hold when the candidate is moved back to Joined', async () => {
    tx.incentive.findMany.mockResolvedValue([{ id: 'i-1' }]);
    await lapseIncentives(db, move('DROPPED', 'JOINED'));

    const where = tx.incentive.findMany.mock.calls[0][0].where;
    expect(where.holdReason).toBe(DROP_HOLD_REASON);
    expect(tx.incentive.updateMany.mock.calls[0][0].data).toEqual({
      heldAt: null,
      holdReason: null,
    });
    expect(tx.incentiveEvent.create.mock.calls[0][0].data.kind).toBe(
      'RELEASED',
    );
  });

  it('does the same on a move to Joined through the earlier stages (T-2546), and writes nothing on a first joining', async () => {
    await lapseIncentives(db, move('SELECTED', 'JOINED'));
    expect(tx.incentive.findMany.mock.calls[0][0].where.holdReason).toBe(
      DROP_HOLD_REASON,
    );
    expect(tx.incentive.updateMany).not.toHaveBeenCalled();
  });

  it('does nothing for any other move', async () => {
    await lapseIncentives(db, move('JOINED', 'JOINED'));
    await lapseIncentives(db, move('OFFERED', 'DROPPED'));
    expect(tx.incentive.findMany).not.toHaveBeenCalled();
  });

  it('release lifts only holds with the drop reason and counts them; none held gives 0', async () => {
    expect(await releaseIncentiveHold(db, { joiningId: 'j-1' }, 'u-1')).toBe(0);
    // Held rows first, then nothing the drop payout rule cut or lapsed.
    tx.incentive.findMany
      .mockResolvedValueOnce([{ id: 'i-1' }, { id: 'i-2' }])
      .mockResolvedValueOnce([]);
    tx.incentive.updateMany
      .mockResolvedValueOnce({ count: 1 })
      .mockResolvedValueOnce({ count: 0 });
    expect(await releaseIncentiveHold(db, { joiningId: 'j-1' }, 'u-1')).toBe(1);
    expect(tx.incentiveEvent.create).toHaveBeenCalledTimes(1);
  });

  it("lapses the replacement's own open incentives with the seat reason; a paid one is not matched", async () => {
    tx.incentive.findMany.mockResolvedValue([{ id: 'i-9', status: 'PENDING' }]);
    expect(await lapseReplacementIncentives(db, 'j-2', 'u-1', 'TL')).toBe(1);
    expect(tx.incentive.findMany.mock.calls[0][0].where).toEqual({
      joiningId: 'j-2',
      status: { in: ['PENDING', 'APPROVED'] },
      ...onSide('TL'),
    });
    const [lapsed, cut, open] = tx.incentive.updateMany.mock.calls.map(
      ([call]) => call as { where: object; data: object },
    );
    expect(open?.data).toMatchObject({
      status: 'LAPSED',
      reason: REPLACEMENT_SEAT_REASON,
    });
    // What its own drop or a step back lapsed, and the rest of a row paid at its cut, never come back (T-2545f).
    expect(lapsed).toEqual({
      where: {
        joiningId: 'j-2',
        status: 'LAPSED',
        reason: { in: [DROP_RULE_LAPSE_REASON, LEFT_JOINED_REASON] },
        ...onSide('TL'),
      },
      data: { reason: REPLACEMENT_SEAT_REASON },
    });
    expect(cut).toEqual({
      where: {
        joiningId: 'j-2',
        status: 'PAID',
        amountBeforeDropPaise: { not: null },
        ...onSide('TL'),
      },
      data: { amountBeforeDropPaise: null },
    });
  });

  it('the seat has its incentive when any earlier joining of it has an open or paid one, any rule or term (T-2367aa, T-2544)', async () => {
    const count = vi.fn().mockResolvedValueOnce(1).mockResolvedValueOnce(0);
    // d replaced c, which replaced a.
    const links: Record<string, string> = { d: 'c', c: 'a' };
    const findFirst = vi.fn(
      ({ where }: { where: { replacementJoiningId: string } }) => {
        const originalJoiningId = links[where.replacementJoiningId];
        return Promise.resolve(
          originalJoiningId ? { originalJoiningId } : null,
        );
      },
    );
    const db2 = {
      incentive: { count },
      replacementCase: { findFirst },
    } as unknown as Prisma.TransactionClient;
    expect(await originalIncentiveStands(db2, 'd', 'RECRUITER')).toBe(true);
    expect(await originalIncentiveStands(db2, 'd', 'RECRUITER')).toBe(false);
    expect(count.mock.calls[0][0]).toEqual({
      where: {
        joiningId: { in: ['c', 'a'] },
        status: { in: ['PENDING', 'APPROVED', 'PAID'] },
        ...onSide('RECRUITER'),
      },
    });
    // A joining that replaces nobody has no earlier incentive, and none is read.
    expect(await originalIncentiveStands(db2, 'a', 'RECRUITER')).toBe(false);
    expect(count).toHaveBeenCalledTimes(2);
  });

  it('the raise prefilter leaves out a replacement of a joining whose incentive stands, whichever rule or term raised it', () => {
    const where = JSON.stringify(coveredByOriginal('TL'));
    expect(where).toContain('"replacementFor"');
    expect(where).toContain('"status":"FULFILLED"');
    expect(where).toContain('"PAID"');
    expect(where).toContain(JSON.stringify(onSide('TL').OR));
    expect(where).not.toContain('"RECRUITER"');
  });

  it.each([
    ['a rule by its scope', { roleScope: 'TL' }, 'RECRUITER', 'TL'],
    ['a rule by its scope', { roleScope: 'RECRUITER' }, 'TL', 'RECRUITER'],
    ['a job term by its recipient', null, 'TL', 'TL'],
    ['a job term by its recipient', null, 'RECRUITER', 'RECRUITER'],
    ['a job term of someone promoted since', null, 'MANAGER', 'RECRUITER'],
  ] as const)(
    'puts an incentive on one side of the seat: %s (T-2544)',
    (_name, rule, role, side) => {
      expect(sideOfIncentive({ rule, recipient: { role } })).toBe(side);
    },
  );

  it('asks for a side as sideOfIncentive reads it (T-2544)', () => {
    expect(onSide('RECRUITER')).toEqual({
      OR: [
        { rule: { is: { roleScope: 'RECRUITER' } } },
        { ruleId: null, recipient: { role: { not: 'TL' } } },
      ],
    });
    expect(onSide('TL')).toEqual({
      OR: [
        { rule: { is: { roleScope: 'TL' } } },
        { ruleId: null, recipient: { role: 'TL' } },
      ],
    });
  });

  it('holds and releases a term row, which has no rule, the same way (T-2317)', async () => {
    tx.incentive.findMany.mockResolvedValue([
      { id: 'term-1', status: 'PENDING' },
    ]);
    await holdDroppedIncentives(db, 'j-1', 'u-1');
    expect(
      JSON.stringify(tx.incentive.findMany.mock.calls[0][0].where),
    ).not.toContain('ruleId');
    expect(tx.incentive.updateMany.mock.calls[0][0].data).toMatchObject({
      status: 'PENDING',
      holdReason: DROP_HOLD_REASON,
    });
    vi.clearAllMocks();
    tx.incentive.findMany
      .mockResolvedValueOnce([{ id: 'term-1' }])
      .mockResolvedValueOnce([]);
    tx.incentive.updateMany.mockResolvedValue({ count: 1 });
    expect(await releaseIncentiveHold(db, { joiningId: 'j-1' }, 'u-1')).toBe(1);
    expect(tx.incentive.updateMany.mock.calls[0][0].data).toEqual({
      heldAt: null,
      holdReason: null,
    });
  });
});

describe('applyDropIncentiveRule (T-2367, D-22367)', () => {
  const tx = {
    incentive: { findMany: vi.fn(), updateMany: vi.fn() },
    incentiveEvent: { create: vi.fn() },
    replacementCase: { findMany: vi.fn() },
  };
  const db = tx as unknown as Prisma.TransactionClient;
  /** Joined 1 Nov 2026, dropped 1 Dec 2026: day 30 of a 90-day period. */
  const input = (
    rule: 'ZERO' | 'PRO_RATA' | 'FULL',
    over: Partial<{ dropDay: string; replacementDays: number }> = {},
  ) => ({
    rule,
    joiningId: 'j-1',
    joiningDay: '2026-11-01',
    dropDay: '2026-12-01',
    replacementDays: 90,
    userId: 'u-1',
    ...over,
  });
  const held = (over: Record<string, unknown> = {}) => ({
    id: 'i-1',
    status: 'PENDING',
    amountPaise: 300_000,
    holdReason: DROP_HOLD_REASON,
    ...over,
  });

  beforeEach(() => {
    vi.resetAllMocks();
    tx.incentive.updateMany.mockResolvedValue({ count: 1 });
    tx.replacementCase.findMany.mockResolvedValue([]);
  });

  it('writes only the open incentives of the joining (a PAID one is read for what is paid and stays: recovery is outside the system)', async () => {
    tx.incentive.findMany.mockResolvedValue([
      held({ status: 'PAID', holdReason: null }),
    ]);
    await applyDropIncentiveRule(db, input('ZERO'));
    expect(tx.incentive.findMany.mock.calls[0][0].where).toEqual({
      joiningId: 'j-1',
      OR: [
        {
          status: { in: ['PENDING', 'APPROVED'] },
          // A row the rule already cut is never cut again (a re-drop, a drop-day correction).
          amountBeforeDropPaise: null,
        },
        { status: 'PAID' },
      ],
    });
    expect(tx.incentive.updateMany).not.toHaveBeenCalled();
    expect(tx.incentiveEvent.create).not.toHaveBeenCalled();
  });

  it('Zero lapses a held incentive with the reason, clearing the hold, and one LAPSED event', async () => {
    tx.incentive.findMany.mockResolvedValue([held()]);
    expect(await applyDropIncentiveRule(db, input('ZERO'))).toEqual({
      lapsed: 1,
      reduced: 0,
      released: 0,
    });
    expect(tx.incentive.updateMany).toHaveBeenCalledWith({
      where: { id: 'i-1', status: 'PENDING', amountPaise: 300_000 },
      data: {
        status: 'LAPSED',
        reason: DROP_RULE_LAPSE_REASON,
        heldAt: null,
        holdReason: null,
      },
    });
    expect(tx.incentiveEvent.create.mock.calls[0][0].data).toEqual({
      incentiveId: 'i-1',
      kind: 'LAPSED',
      fromStatus: 'PENDING',
      toStatus: 'LAPSED',
      note: DROP_RULE_LAPSE_REASON,
      byId: 'u-1',
    });
  });

  it('Zero lapses an APPROVED one too', async () => {
    tx.incentive.findMany.mockResolvedValue([
      held({ status: 'APPROVED', holdReason: null }),
    ]);
    await applyDropIncentiveRule(db, input('ZERO'));
    expect(tx.incentive.updateMany.mock.calls[0][0].where.status).toBe(
      'APPROVED',
    );
    expect(tx.incentiveEvent.create.mock.calls[0][0].data.fromStatus).toBe(
      'APPROVED',
    );
  });

  it('Pro rata cuts it to the days served, lifts the drop hold and writes one REDUCED event', async () => {
    tx.incentive.findMany.mockResolvedValue([held()]);
    expect(await applyDropIncentiveRule(db, input('PRO_RATA'))).toEqual({
      lapsed: 0,
      reduced: 1,
      released: 0,
    });
    // 3,000 rupees, 30 of 90 days served: 1,000 kept.
    expect(tx.incentive.updateMany).toHaveBeenCalledWith({
      where: { id: 'i-1', status: 'PENDING', amountPaise: 300_000 },
      data: {
        amountPaise: 100_000,
        amountBeforeDropPaise: 300_000,
        heldAt: null,
        holdReason: null,
      },
    });
    expect(tx.incentiveEvent.create.mock.calls[0][0].data).toEqual({
      incentiveId: 'i-1',
      kind: 'REDUCED',
      fromStatus: 'PENDING',
      toStatus: 'PENDING',
      note: droppedIncentiveNote('PRO_RATA', 300_000, 100_000, 30, 90),
      byId: 'u-1',
    });
  });

  it("Pro rata keeps a hold that is not the drop's", async () => {
    tx.incentive.findMany.mockResolvedValue([
      held({ holdReason: 'Under review.' }),
    ]);
    await applyDropIncentiveRule(db, input('PRO_RATA'));
    expect(tx.incentive.updateMany.mock.calls[0][0].data).toEqual({
      amountPaise: 100_000,
      amountBeforeDropPaise: 300_000,
    });
  });

  it('Pro rata on the joining day keeps nothing, so it lapses', async () => {
    tx.incentive.findMany.mockResolvedValue([held()]);
    expect(
      await applyDropIncentiveRule(
        db,
        input('PRO_RATA', { dropDay: '2026-11-01' }),
      ),
    ).toEqual({ lapsed: 1, reduced: 0, released: 0 });
  });

  it('Pro rata on the last day of the period keeps all of it and lifts the drop hold, which nothing else would (T-2546)', async () => {
    tx.incentive.findMany.mockResolvedValue([held()]);
    expect(
      await applyDropIncentiveRule(
        db,
        input('PRO_RATA', { dropDay: '2027-01-30' }),
      ),
    ).toEqual({ lapsed: 0, reduced: 0, released: 1 });
    expect(tx.incentive.updateMany.mock.calls).toEqual([
      [
        {
          where: {
            id: 'i-1',
            status: 'PENDING',
            holdReason: DROP_HOLD_REASON,
          },
          data: { heldAt: null, holdReason: null },
        },
      ],
    ]);
    expect(tx.incentiveEvent.create.mock.calls[0][0].data).toEqual({
      incentiveId: 'i-1',
      kind: 'RELEASED',
      fromStatus: 'PENDING',
      toStatus: 'PENDING',
      note: DROP_RULE_KEPT_WHOLE_NOTE,
      byId: 'u-1',
    });
  });

  it('Pro rata on the last day writes nothing for a row that is not held, or was changed meanwhile', async () => {
    tx.incentive.findMany.mockResolvedValue([held({ holdReason: null })]);
    const last = input('PRO_RATA', { dropDay: '2027-01-30' });
    const none = { lapsed: 0, reduced: 0, released: 0 };
    expect(await applyDropIncentiveRule(db, last)).toEqual(none);
    expect(tx.incentive.updateMany).not.toHaveBeenCalled();
    tx.incentive.findMany.mockResolvedValue([held()]);
    tx.incentive.updateMany.mockResolvedValue({ count: 0 });
    expect(await applyDropIncentiveRule(db, last)).toEqual(none);
    expect(tx.incentiveEvent.create).not.toHaveBeenCalled();
  });

  it('rounds in paise: 1 paisa on day 1 of 2 lapses, 100 paise on day 1 of 3 keeps 33', async () => {
    tx.incentive.findMany.mockResolvedValue([held({ amountPaise: 100 })]);
    await applyDropIncentiveRule(
      db,
      input('PRO_RATA', { dropDay: '2026-11-02', replacementDays: 3 }),
    );
    expect(tx.incentive.updateMany.mock.calls[0][0].data.amountPaise).toBe(33);

    vi.clearAllMocks();
    tx.incentive.updateMany.mockResolvedValue({ count: 1 });
    tx.incentive.findMany.mockResolvedValue([held({ amountPaise: 1 })]);
    expect(
      await applyDropIncentiveRule(
        db,
        input('PRO_RATA', { dropDay: '2026-11-02', replacementDays: 2 }),
      ),
    ).toEqual({ lapsed: 1, reduced: 0, released: 0 });
  });

  it('Full lifts the drop hold on the joining with a guarded update and one RELEASED event each (T-2367aa)', async () => {
    tx.incentive.findMany.mockResolvedValue([{ id: 'i-1' }, { id: 'i-2' }]);
    expect(await applyDropIncentiveRule(db, input('FULL'))).toEqual({
      lapsed: 0,
      reduced: 0,
      released: 2,
    });
    // Only PENDING rows the drop held: a PAID row and a hold with another reason are never read.
    expect(tx.incentive.findMany).toHaveBeenCalledTimes(1);
    expect(tx.incentive.findMany.mock.calls[0][0]).toEqual({
      where: {
        joiningId: 'j-1',
        status: 'PENDING',
        heldAt: { not: null },
        holdReason: DROP_HOLD_REASON,
      },
      select: { id: true },
    });
    // The amount stays whole and the approval stays cleared: it goes through the normal approve and pay path.
    expect(tx.incentive.updateMany.mock.calls).toEqual([
      [
        {
          where: { id: 'i-1', status: 'PENDING', holdReason: DROP_HOLD_REASON },
          data: { heldAt: null, holdReason: null },
        },
      ],
      [
        {
          where: { id: 'i-2', status: 'PENDING', holdReason: DROP_HOLD_REASON },
          data: { heldAt: null, holdReason: null },
        },
      ],
    ]);
    expect(tx.incentiveEvent.create).toHaveBeenCalledTimes(2);
    expect(tx.incentiveEvent.create).toHaveBeenCalledWith({
      data: {
        incentiveId: 'i-1',
        kind: 'RELEASED',
        fromStatus: 'PENDING',
        toStatus: 'PENDING',
        note: DROP_RULE_FULL_RELEASED_NOTE,
        byId: 'u-1',
      },
      select: { id: true },
    });
  });

  it('Full with nothing held (no open row, or a hold with another reason, or already paid) writes nothing', async () => {
    tx.incentive.findMany.mockResolvedValue([]);
    expect(await applyDropIncentiveRule(db, input('FULL'))).toEqual({
      lapsed: 0,
      reduced: 0,
      released: 0,
    });
    expect(tx.incentive.updateMany).not.toHaveBeenCalled();
    expect(tx.incentiveEvent.create).not.toHaveBeenCalled();
  });

  it('Full on a row changed meanwhile (guarded update hits nothing) writes no event and counts nothing', async () => {
    tx.incentive.findMany.mockResolvedValue([{ id: 'i-1' }]);
    tx.incentive.updateMany.mockResolvedValue({ count: 0 });
    expect(await applyDropIncentiveRule(db, input('FULL'))).toEqual({
      lapsed: 0,
      reduced: 0,
      released: 0,
    });
    expect(tx.incentiveEvent.create).not.toHaveBeenCalled();
  });

  it('Full on the joining day keeps the whole too: no cut, only the hold lifted', async () => {
    tx.incentive.findMany.mockResolvedValue([{ id: 'i-1' }]);
    expect(
      await applyDropIncentiveRule(
        db,
        input('FULL', { dropDay: '2026-11-01' }),
      ),
    ).toEqual({ lapsed: 0, reduced: 0, released: 1 });
    expect(tx.incentive.updateMany.mock.calls[0][0].data).toEqual({
      heldAt: null,
      holdReason: null,
    });
  });

  it('after Full, a replacement joining finds nothing held, cut or lapsed: returns 0 and writes nothing (no double pay)', async () => {
    tx.incentive.findMany.mockResolvedValue([]);
    expect(await releaseIncentiveHold(db, { joiningId: 'j-1' }, 'u-1')).toBe(0);
    expect(tx.incentive.findMany).toHaveBeenCalledTimes(2);
    expect(tx.incentive.updateMany).not.toHaveBeenCalled();
    expect(tx.incentiveEvent.create).not.toHaveBeenCalled();
  });

  it('a row changed meanwhile (guarded update hits nothing) writes no event', async () => {
    tx.incentive.findMany.mockResolvedValue([held()]);
    tx.incentive.updateMany.mockResolvedValue({ count: 0 });
    expect(await applyDropIncentiveRule(db, input('PRO_RATA'))).toEqual({
      lapsed: 0,
      reduced: 0,
      released: 0,
    });
    expect(tx.incentiveEvent.create).not.toHaveBeenCalled();
  });

  it('words the cut with both amounts, the day and the rule', () => {
    expect(droppedIncentiveNote('PRO_RATA', 300_000, 100_000, 30, 90)).toBe(
      "₹3,000 cut to ₹1,000: dropped on day 30 of the 90-day replacement period, client's drop payout rule pro rata by days served.",
    );
  });
});

describe('undoing the drop payout rule on a restore (T-2367, D-22367)', () => {
  const tx = {
    incentive: {
      findMany: vi.fn(),
      findFirst: vi.fn(),
      updateMany: vi.fn(),
      aggregate: vi.fn(),
      create: vi.fn(),
    },
    incentiveEvent: { create: vi.fn() },
    joining: { findUnique: vi.fn().mockResolvedValue(null) },
    replacementCase: { findMany: vi.fn() },
  };
  const db = tx as unknown as Prisma.TransactionClient;
  const move = (from: string, to: string) =>
    ({ submissionId: 's-1', from, to, userId: 'u-1' }) as Parameters<
      typeof lapseIncentives
    >[1];
  /** A row as `restoreDropRuleIncentives` reads it. */
  const row = (over: Record<string, unknown> = {}) => ({
    id: 'i-1',
    status: 'LAPSED',
    amountPaise: 300_000,
    amountBeforeDropPaise: null,
    ruleId: 'r-1',
    recipientId: 'rec-1',
    joiningId: 'j-1',
    receiptOn: null,
    topUpSeq: 0,
    month: new Date('2026-10-01T00:00:00.000Z'),
    ruleName: 'Deepa rule',
    kind: 'PER_JOINING',
    basisPoints: null,
    ratePaise: 300_000,
    feePaise: null,
    dueOn: new Date('2026-11-01T00:00:00.000Z'),
    ...over,
  });
  /** No drop hold to lift (Zero lapsed it, Pro rata lifted it), then the rule's rows. */
  const ruleRows = (...rows: ReturnType<typeof row>[]) =>
    tx.incentive.findMany.mockResolvedValueOnce([]).mockResolvedValueOnce(rows);
  const restoredData = (amountPaise: number) => ({
    status: 'PENDING',
    reason: null,
    approvedAt: null,
    approvedById: null,
    amountPaise,
    amountBeforeDropPaise: null,
  });

  beforeEach(() => {
    vi.resetAllMocks();
    tx.incentive.findMany.mockResolvedValue([]);
    tx.incentive.findFirst.mockResolvedValue(null);
    tx.replacementCase.findMany.mockResolvedValue([]);
    tx.incentive.updateMany.mockResolvedValue({ count: 1 });
    tx.incentive.aggregate.mockResolvedValue({ _max: { topUpSeq: 0 } });
    tx.incentive.create.mockResolvedValue({ id: 'i-rest' });
  });

  it('reads only what the rule did on the joining: a row it lapsed, or an open or paid row it cut', async () => {
    ruleRows();
    expect(await releaseIncentiveHold(db, { joiningId: 'j-1' }, 'u-1')).toBe(0);
    expect(tx.incentive.findMany.mock.calls[1][0].where).toEqual({
      joining: { id: 'j-1' },
      OR: [
        { status: 'LAPSED', reason: DROP_RULE_LAPSE_REASON },
        {
          status: { in: ['PENDING', 'APPROVED', 'PAID'] },
          amountBeforeDropPaise: { not: null },
        },
      ],
    });
    expect(tx.incentive.updateMany).not.toHaveBeenCalled();
  });

  it('Dropped back to Joined after Zero: the lapsed incentive is PENDING again at its amount, one RELEASED event', async () => {
    ruleRows(row());
    await lapseIncentives(db, move('DROPPED', 'JOINED'));
    expect(tx.incentive.findMany.mock.calls[1][0].where.joining).toEqual({
      submissionId: 's-1',
    });
    // No live row takes its place: the partial unique index allows it back.
    expect(tx.incentive.findFirst.mock.calls[0][0].where).toEqual({
      id: { not: 'i-1' },
      joiningId: 'j-1',
      receiptOn: null,
      topUpSeq: 0,
      status: { not: 'LAPSED' },
      ruleId: 'r-1',
    });
    expect(tx.incentive.updateMany).toHaveBeenCalledWith({
      where: { id: 'i-1', status: 'LAPSED', amountPaise: 300_000 },
      data: restoredData(300_000),
    });
    expect(tx.incentiveEvent.create).toHaveBeenCalledWith({
      data: {
        incentiveId: 'i-1',
        kind: 'RELEASED',
        fromStatus: 'LAPSED',
        toStatus: 'PENDING',
        note: DROP_RULE_RESTORED_NOTE,
        byId: 'u-1',
      },
      select: { id: true },
    });
  });

  it('Dropped back to Joined after Pro rata: the cut amount is put back, the approval ends, one RELEASED event', async () => {
    ruleRows(
      row({
        status: 'APPROVED',
        amountPaise: 100_000,
        amountBeforeDropPaise: 300_000,
      }),
    );
    await lapseIncentives(db, move('DROPPED', 'JOINED'));
    expect(tx.incentive.findFirst).not.toHaveBeenCalled();
    expect(tx.incentive.updateMany).toHaveBeenCalledWith({
      where: { id: 'i-1', status: 'APPROVED', amountPaise: 100_000 },
      data: restoredData(300_000),
    });
    expect(tx.incentiveEvent.create.mock.calls[0][0].data).toMatchObject({
      kind: 'RELEASED',
      fromStatus: 'APPROVED',
      toStatus: 'PENDING',
    });
  });

  it('a Pro rata cut to nothing (lapsed) comes back the same as a Zero lapse', async () => {
    ruleRows(row({ amountPaise: 1 }));
    expect(await releaseIncentiveHold(db, { joiningId: 'j-1' }, 'u-1')).toBe(1);
    expect(tx.incentive.updateMany.mock.calls[0][0].data).toEqual(
      restoredData(1),
    );
  });

  it('a replacement fulfilling after Pro rata counts the cut original as restored, so the seat earns one incentive', async () => {
    // The rule lifted the drop hold: nothing is held, only the cut row is restored.
    ruleRows(
      row({
        status: 'PENDING',
        amountPaise: 100_000,
        amountBeforeDropPaise: 300_000,
      }),
    );
    const restored = await releaseIncentiveHold(
      db,
      { joiningId: 'j-1' },
      'u-1',
    );
    expect(restored).toBe(1);
    expect(tx.incentive.updateMany.mock.calls[0][0].data.amountPaise).toBe(
      300_000,
    );
  });

  it('adds a lifted hold and a restored row together', async () => {
    tx.incentive.findMany
      .mockResolvedValueOnce([{ id: 'i-0' }])
      .mockResolvedValueOnce([row()]);
    expect(await releaseIncentiveHold(db, { joiningId: 'j-1' }, 'u-1')).toBe(2);
    expect(tx.incentiveEvent.create).toHaveBeenCalledTimes(2);
  });

  it('skips a lapsed rule row when a live row already takes its place (no unique violation)', async () => {
    ruleRows(row());
    tx.incentive.findFirst.mockResolvedValue({ id: 'i-new' });
    expect(await releaseIncentiveHold(db, { joiningId: 'j-1' }, 'u-1')).toBe(0);
    expect(tx.incentive.updateMany).not.toHaveBeenCalled();
    expect(tx.incentiveEvent.create).not.toHaveBeenCalled();
  });

  it('checks a lapsed term row (no rule) against the live term row of the same recruiter and receipt day', async () => {
    ruleRows(
      row({ ruleId: null, receiptOn: new Date('2026-12-01T00:00:00.000Z') }),
    );
    await releaseIncentiveHold(db, { joiningId: 'j-1' }, 'u-1');
    expect(tx.incentive.findFirst.mock.calls[0][0].where).toEqual({
      id: { not: 'i-1' },
      joiningId: 'j-1',
      receiptOn: new Date('2026-12-01T00:00:00.000Z'),
      topUpSeq: 0,
      status: { not: 'LAPSED' },
      ruleId: null,
      recipientId: 'rec-1',
    });
  });

  /** 10,000 of 30,000 rupees was paid after the drop. */
  const paidCut = (over: Record<string, unknown> = {}) =>
    row({
      status: 'PAID',
      amountPaise: 1_000_000,
      amountBeforeDropPaise: 3_000_000,
      ratePaise: 3_000_000,
      ...over,
    });

  it('a cut amount already PAID stays paid and the rest is raised once, on the same person, with its reason (T-2544)', async () => {
    ruleRows(paidCut());
    expect(await releaseIncentiveHold(db, { joiningId: 'j-1' }, 'u-1')).toBe(1);
    expect(tx.incentive.updateMany).toHaveBeenCalledOnce();
    expect(tx.incentive.updateMany).toHaveBeenCalledWith({
      where: {
        id: 'i-1',
        status: 'PAID',
        amountPaise: 1_000_000,
        amountBeforeDropPaise: 3_000_000,
      },
      data: { amountBeforeDropPaise: null },
    });
    expect(tx.incentive.create).toHaveBeenCalledOnce();
    expect(tx.incentive.create.mock.calls[0][0].data).toEqual({
      ruleId: 'r-1',
      recipientId: 'rec-1',
      joiningId: 'j-1',
      receiptOn: null,
      topUpSeq: 1,
      month: new Date('2026-10-01T00:00:00.000Z'),
      ruleName: 'Deepa rule',
      kind: 'PER_JOINING',
      basisPoints: null,
      ratePaise: 3_000_000,
      feePaise: null,
      dueOn: new Date('2026-11-01T00:00:00.000Z'),
      amountPaise: 2_000_000,
    });
    expect(tx.incentiveEvent.create).toHaveBeenCalledOnce();
    expect(tx.incentiveEvent.create.mock.calls[0][0].data).toEqual({
      incentiveId: 'i-rest',
      kind: 'RAISED',
      fromStatus: null,
      toStatus: 'PENDING',
      note: dropRestNote(1_000_000, 3_000_000),
      byId: 'u-1',
    });
  });

  it('the rest of a paid cut names both amounts and why', () => {
    const note = dropRestNote(1_000_000, 3_000_000);
    expect(note).toContain('10,000');
    expect(note).toContain('30,000');
    expect(note).toContain('a replacement joined');
  });

  it('raises the rest of each paid receipt row on its own day, past the last key in use (T-2544)', async () => {
    const receiptOn = new Date('2026-12-01T00:00:00.000Z');
    ruleRows(
      paidCut({
        ruleId: null,
        receiptOn,
        kind: 'PERCENT_OF_FEE',
        basisPoints: 500,
        ratePaise: null,
        feePaise: 60_000_000,
      }),
    );
    tx.incentive.aggregate.mockResolvedValue({ _max: { topUpSeq: 2 } });
    await releaseIncentiveHold(db, { joiningId: 'j-1' }, 'u-1');
    expect(tx.incentive.aggregate.mock.calls[0][0].where).toEqual({
      ruleId: null,
      recipientId: 'rec-1',
      joiningId: 'j-1',
      receiptOn,
      status: { not: 'LAPSED' },
    });
    expect(tx.incentive.create.mock.calls[0][0].data).toMatchObject({
      receiptOn,
      topUpSeq: 3,
      basisPoints: 500,
      amountPaise: 2_000_000,
    });
  });

  it('raises no rest on a second call or a lost race: only the caller that cleared the cut writes it (T-2544)', async () => {
    ruleRows(paidCut());
    tx.incentive.updateMany.mockResolvedValue({ count: 0 });
    expect(await releaseIncentiveHold(db, { joiningId: 'j-1' }, 'u-1')).toBe(0);
    expect(tx.incentive.create).not.toHaveBeenCalled();
    expect(tx.incentiveEvent.create).not.toHaveBeenCalled();
  });

  it('raises no rest when nothing is missing (T-2544)', async () => {
    ruleRows(paidCut({ amountPaise: 3_000_000 }));
    expect(await releaseIncentiveHold(db, { joiningId: 'j-1' }, 'u-1')).toBe(0);
    expect(tx.incentive.create).not.toHaveBeenCalled();
  });

  it('restores an unpaid cut in place, with no rest row', async () => {
    ruleRows(paidCut({ status: 'APPROVED' }));
    expect(await releaseIncentiveHold(db, { joiningId: 'j-1' }, 'u-1')).toBe(1);
    expect(tx.incentive.create).not.toHaveBeenCalled();
    expect(tx.incentive.updateMany.mock.calls[0][0].data.amountPaise).toBe(
      3_000_000,
    );
  });

  it('a row changed meanwhile (guarded update hits nothing) is not counted and writes no event', async () => {
    ruleRows(row(), row({ id: 'i-2' }));
    tx.incentive.updateMany
      .mockResolvedValueOnce({ count: 0 })
      .mockResolvedValueOnce({ count: 1 });
    expect(await releaseIncentiveHold(db, { joiningId: 'j-1' }, 'u-1')).toBe(1);
    expect(tx.incentiveEvent.create).toHaveBeenCalledTimes(1);
    expect(tx.incentiveEvent.create.mock.calls[0][0].data.incentiveId).toBe(
      'i-2',
    );
  });
});

describe('a drop-day correction works the rule out again (the payout audit)', () => {
  const tx = {
    incentive: { findMany: vi.fn(), findFirst: vi.fn(), updateMany: vi.fn() },
    incentiveEvent: { create: vi.fn() },
    replacementCase: { findMany: vi.fn() },
  };
  const db = tx as unknown as Prisma.TransactionClient;
  const input = (
    rule: 'ZERO' | 'PRO_RATA' | 'FULL',
    dropDay = '2026-01-20',
  ) => ({
    rule,
    joiningId: 'j-1',
    joiningDay: '2026-01-05',
    dropDay,
    replacementDays: 30,
    userId: 'u-1',
  });

  beforeEach(() => {
    vi.resetAllMocks();
    tx.incentive.findMany.mockResolvedValue([]);
    tx.incentive.findFirst.mockResolvedValue(null);
    tx.replacementCase.findMany.mockResolvedValue([]);
    tx.incentive.updateMany.mockResolvedValue({ count: 1 });
  });

  it.each(['ZERO', 'FULL'] as const)(
    'does nothing under %s: its outcome does not depend on the day',
    async (rule) => {
      expect(await recutDropRuleIncentives(db, input(rule))).toEqual({
        lapsed: 0,
        reduced: 0,
        released: 0,
      });
      expect(tx.incentive.findMany).not.toHaveBeenCalled();
    },
  );

  it('Pro rata restores the unapproved cut row to its full amount, then cuts it again on the new day', async () => {
    // Cut on day 15 of 30 (Rs 3,000 to Rs 1,500); the drop day is corrected to day 24.
    tx.incentive.findMany
      .mockResolvedValueOnce([
        {
          id: 'i-1',
          status: 'PENDING',
          amountPaise: 150_000,
          amountBeforeDropPaise: 300_000,
          ruleId: 'r-1',
          recipientId: 'rec-1',
          joiningId: 'j-1',
          receiptOn: null,
        },
      ])
      .mockResolvedValueOnce([
        {
          id: 'i-1',
          status: 'PENDING',
          amountPaise: 300_000,
          holdReason: null,
        },
      ]);
    const out = await recutDropRuleIncentives(
      db,
      input('PRO_RATA', '2026-01-29'),
    );
    // The restore reads only PENDING cut rows: an approved cut keeps the amount it was approved at.
    expect(
      JSON.stringify(tx.incentive.findMany.mock.calls[0][0].where),
    ).toContain('"in":["PENDING"]');
    expect(tx.incentive.updateMany.mock.calls[0][0].data).toMatchObject({
      status: 'PENDING',
      amountPaise: 300_000,
      amountBeforeDropPaise: null,
    });
    expect(tx.incentiveEvent.create.mock.calls[0][0].data.note).toBe(
      DROP_DAY_CORRECTED_NOTE,
    );
    expect(tx.incentive.updateMany.mock.calls[1][0].data).toEqual({
      amountPaise: droppedIncentiveKeptPaise('PRO_RATA', 300_000, 24, 30),
      amountBeforeDropPaise: 300_000,
    });
    expect(out).toEqual({ lapsed: 0, reduced: 1, released: 0 });
  });

  it('releaseIncentiveHold with a note writes it on the release and the restore', async () => {
    tx.incentive.findMany
      .mockResolvedValueOnce([{ id: 'i-1' }])
      .mockResolvedValueOnce([
        {
          id: 'i-2',
          status: 'LAPSED',
          amountPaise: 300_000,
          amountBeforeDropPaise: null,
          ruleId: 'r-1',
          recipientId: 'rec-1',
          joiningId: 'j-1',
          receiptOn: null,
        },
      ]);
    expect(
      await releaseIncentiveHold(db, { joiningId: 'j-1' }, 'u-1', 'Moved out.'),
    ).toBe(2);
    expect(
      tx.incentiveEvent.create.mock.calls.map((c) => c[0].data.note),
    ).toEqual(['Moved out.', 'Moved out.']);
  });
});

describe('a joining dropped before its incentive was raised (T-2367a, D-22367a)', () => {
  it('is Dropped, live, with a drop day, an OPEN or CANCELLED case and a Pro rata or Full client rule (T-2367aaa)', () => {
    expect(DROPPED_PAYABLE_JOINING).toEqual({
      droppedOn: { not: null },
      submission: {
        AND: [
          LIVE_SUBMISSION,
          { stage: 'DROPPED' },
          EVER_JOINED_SUBMISSION,
          {
            requirement: {
              client: { dropPayoutRule: { in: ['PRO_RATA', 'FULL'] } },
            },
          },
        ],
      },
      replacementCases: { some: { status: { in: ['OPEN', 'CANCELLED'] } } },
      NOT: {
        replacementCases: {
          every: { status: 'CANCELLED', note: DROP_DAY_OUTSIDE_NOTE },
        },
      },
    });
  });

  it('keeps a cancelled case payable but never a fulfilled one, nor only cases cancelled because the drop day moved out of the period', () => {
    const statuses = (
      DROPPED_PAYABLE_JOINING.replacementCases as {
        some: { status: { in: string[] } };
      }
    ).some.status.in;
    expect(statuses).toContain('CANCELLED');
    expect(statuses).toContain('OPEN');
    expect(statuses).not.toContain('FULFILLED');
    expect(DROPPED_PAYABLE_JOINING.NOT).toEqual({
      replacementCases: {
        every: { status: 'CANCELLED', note: DROP_DAY_OUTSIDE_NOTE },
      },
    });
  });

  it('needs a move to Joined in the stage log, whatever came after it (T-2508, D-22508a)', () => {
    expect(EVER_JOINED_SUBMISSION).toEqual({
      stageChanges: { some: { toStage: 'JOINED' } },
    });
  });

  it('never counts a Zero client rule (T-2367aaa)', () => {
    expect(JSON.stringify(DROPPED_PAYABLE_JOINING)).not.toContain('ZERO');
  });

  it('counts for approve and pay next to Joined, a fulfilled replacement and a drop outside the period', () => {
    expect(COUNTED_JOINING).toEqual({
      OR: [
        JOINED_JOINING,
        { replacementCases: { some: { status: 'FULFILLED' } } },
        DROPPED_PAYABLE_JOINING,
        DROPPED_OUTSIDE_PERIOD_JOINING,
      ],
    });
  });

  it('a drop outside the period is a live Dropped joining with a drop day and no case but one a drop-day correction cancelled', () => {
    expect(DROPPED_OUTSIDE_PERIOD_JOINING).toEqual({
      droppedOn: { not: null },
      submission: {
        AND: [LIVE_SUBMISSION, { stage: 'DROPPED' }, EVER_JOINED_SUBMISSION],
      },
      replacementCases: {
        every: { status: 'CANCELLED', note: DROP_DAY_OUTSIDE_NOTE },
      },
    });
  });

  it('counts the days served from the joining day to the drop day, never below 0', () => {
    expect(dropDaysServed('2026-01-05', '2026-02-04')).toBe(30);
    expect(dropDaysServed('2026-01-05', '2026-01-05')).toBe(0);
    expect(dropDaysServed('2026-01-05', '2026-01-01')).toBe(0);
    // Across a month end and a leap day.
    expect(dropDaysServed('2028-02-28', '2028-03-01')).toBe(2);
  });

  it('keeps by each rule with the one pro-rata formula: Zero 0, Pro rata the share served, Full the whole', () => {
    expect(
      raisedDropAmountPaise('ZERO', 100_000, '2026-01-05', '2026-02-04', 90),
    ).toBe(0);
    expect(
      raisedDropAmountPaise(
        'PRO_RATA',
        100_000,
        '2026-01-05',
        '2026-02-04',
        90,
      ),
    ).toBe(droppedIncentiveKeptPaise('PRO_RATA', 100_000, 30, 90));
    expect(
      raisedDropAmountPaise(
        'PRO_RATA',
        100_000,
        '2026-01-05',
        '2026-02-04',
        90,
      ),
    ).toBe(33_333);
    expect(
      raisedDropAmountPaise('FULL', 100_000, '2026-01-05', '2026-02-04', 90),
    ).toBe(100_000);
  });

  it('keeps nothing at 0 days, the whole at the full period, and clamps a drop before joining to 0 days', () => {
    expect(
      raisedDropAmountPaise(
        'PRO_RATA',
        100_000,
        '2026-01-05',
        '2026-01-05',
        90,
      ),
    ).toBe(0);
    expect(
      raisedDropAmountPaise(
        'PRO_RATA',
        100_000,
        '2026-01-05',
        '2026-04-05',
        90,
      ),
    ).toBe(100_000);
    expect(
      raisedDropAmountPaise(
        'PRO_RATA',
        100_000,
        '2026-01-05',
        '2026-05-05',
        90,
      ),
    ).toBe(100_000);
    expect(
      raisedDropAmountPaise(
        'PRO_RATA',
        100_000,
        '2026-01-05',
        '2025-12-25',
        90,
      ),
    ).toBe(0);
  });

  it('rounds the part taken off half up in paise, and a 0 amount stays 0', () => {
    // 1 of 3 days served: 2/3 of 100 is 66.67, 67 off, 33 kept.
    expect(
      raisedDropAmountPaise('PRO_RATA', 100, '2026-01-05', '2026-01-06', 3),
    ).toBe(33);
    // 1 of 2 days on 1 paise: 0.5 off rounds up to 1, 0 kept.
    expect(
      raisedDropAmountPaise('PRO_RATA', 1, '2026-01-05', '2026-01-06', 2),
    ).toBe(0);
    expect(
      raisedDropAmountPaise('FULL', 0, '2026-01-05', '2026-01-06', 90),
    ).toBe(0);
  });
});

describe('droppedOutsidePeriod (T-2544)', () => {
  const dropped = (
    replacementCases: { status: string; note: string | null }[],
    stage: 'DROPPED' | 'JOINED' = 'DROPPED',
    droppedOn: Date | null = new Date('2026-02-04T00:00:00.000Z'),
  ) =>
    droppedOutsidePeriod({
      droppedOn,
      submission: { stage },
      replacementCases,
    });

  it('is a dropped joining with no case, or only ones a drop-day correction cancelled', () => {
    const corrected = { status: 'CANCELLED', note: DROP_DAY_OUTSIDE_NOTE };
    expect(dropped([])).toBe(true);
    expect(dropped([corrected])).toBe(true);
    expect(dropped([corrected, { status: 'OPEN', note: null }])).toBe(false);
    expect(dropped([{ status: 'CANCELLED', note: 'By hand' }])).toBe(false);
    expect(dropped([{ status: 'FULFILLED', note: null }])).toBe(false);
  });

  it('is never a Joined joining or one with no drop day', () => {
    expect(dropped([], 'JOINED')).toBe(false);
    expect(dropped([], 'DROPPED', null)).toBe(false);
  });
});
