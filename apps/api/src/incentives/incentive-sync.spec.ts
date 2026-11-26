import type { Prisma } from '../generated/prisma/client.js';
import {
  DROP_HOLD_REASON,
  DROP_RULE_LAPSE_REASON,
  LEFT_JOINED_REASON,
  applyDropIncentiveRule,
  droppedIncentiveNote,
  REPLACEMENT_SEAT_REASON,
  coveredByOriginal,
  coveredByOriginalTerm,
  lapseIncentives,
  lapseReplacementIncentives,
  releaseIncentiveHold,
} from './incentive-sync.js';

describe('incentive hold on a drop (T-1748, FLOW-048)', () => {
  const tx = {
    incentive: { findMany: vi.fn(), updateMany: vi.fn() },
    incentiveEvent: { create: vi.fn() },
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

  it('holds, not lapses, an approved incentive when the candidate is dropped, clearing the approval, with a HELD event', async () => {
    tx.incentive.findMany.mockResolvedValue([
      { id: 'i-1', status: 'APPROVED' },
    ]);
    await lapseIncentives(db, move('JOINED', 'DROPPED'));

    expect(
      JSON.stringify(tx.incentive.findMany.mock.calls[0][0].where),
    ).toContain('"heldAt":null');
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

  it('writes no event when the row changed meanwhile (a paid one stays paid)', async () => {
    tx.incentive.findMany.mockResolvedValue([
      { id: 'i-1', status: 'APPROVED' },
    ]);
    tx.incentive.updateMany.mockResolvedValue({ count: 0 });
    await lapseIncentives(db, move('JOINED', 'DROPPED'));
    expect(tx.incentiveEvent.create).not.toHaveBeenCalled();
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

  it('does nothing for any other move', async () => {
    await lapseIncentives(db, move('SELECTED', 'JOINED'));
    await lapseIncentives(db, move('OFFERED', 'DROPPED'));
    expect(tx.incentive.findMany).not.toHaveBeenCalled();
  });

  it('release lifts only holds with the drop reason and counts them; none held gives 0', async () => {
    expect(await releaseIncentiveHold(db, { joiningId: 'j-1' }, 'u-1')).toBe(0);
    tx.incentive.findMany.mockResolvedValue([{ id: 'i-1' }, { id: 'i-2' }]);
    tx.incentive.updateMany
      .mockResolvedValueOnce({ count: 1 })
      .mockResolvedValueOnce({ count: 0 });
    expect(await releaseIncentiveHold(db, { joiningId: 'j-1' }, 'u-1')).toBe(1);
    expect(tx.incentiveEvent.create).toHaveBeenCalledTimes(1);
  });

  it("lapses the replacement's own open incentives with the seat reason; a paid one is not matched", async () => {
    tx.incentive.findMany.mockResolvedValue([{ id: 'i-9', status: 'PENDING' }]);
    expect(await lapseReplacementIncentives(db, 'j-2', 'u-1')).toBe(1);
    expect(tx.incentive.findMany.mock.calls[0][0].where).toEqual({
      joiningId: 'j-2',
      status: { in: ['PENDING', 'APPROVED'] },
    });
    expect(tx.incentive.updateMany.mock.calls[0][0].data).toMatchObject({
      status: 'LAPSED',
      reason: REPLACEMENT_SEAT_REASON,
    });
  });

  it('the raise filter covers a replacement of a seat whose incentive stands, under the same rule', () => {
    const where = JSON.stringify(coveredByOriginal('r-1'));
    expect(where).toContain('"replacementFor"');
    expect(where).toContain('"status":"FULFILLED"');
    expect(where).toContain('"ruleId":"r-1"');
    expect(where).toContain('"PAID"');
  });

  it('the term raise filter covers a replacement of a seat whose incentive stands, whichever rule raised it (T-2317)', () => {
    const where = JSON.stringify(coveredByOriginalTerm());
    expect(where).toContain('"replacementFor"');
    expect(where).toContain('"status":"FULFILLED"');
    expect(where).not.toContain('ruleId');
    expect(where).toContain('"PAID"');
  });

  it('holds and releases a term row, which has no rule, the same way (T-2317)', async () => {
    tx.incentive.findMany.mockResolvedValue([
      { id: 'term-1', status: 'PENDING' },
    ]);
    await lapseIncentives(db, move('JOINED', 'DROPPED'));
    expect(
      JSON.stringify(tx.incentive.findMany.mock.calls[0][0].where),
    ).not.toContain('ruleId');
    expect(tx.incentive.updateMany.mock.calls[0][0].data).toMatchObject({
      status: 'PENDING',
      holdReason: DROP_HOLD_REASON,
    });
    vi.clearAllMocks();
    tx.incentive.findMany.mockResolvedValue([{ id: 'term-1' }]);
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
  });

  it('reads only the open incentives of the joining (a PAID one stays: recovery is outside the system)', async () => {
    tx.incentive.findMany.mockResolvedValue([]);
    await applyDropIncentiveRule(db, input('ZERO'));
    expect(tx.incentive.findMany.mock.calls[0][0].where).toEqual({
      joiningId: 'j-1',
      status: { in: ['PENDING', 'APPROVED'] },
    });
  });

  it('Zero lapses a held incentive with the reason, clearing the hold, and one LAPSED event', async () => {
    tx.incentive.findMany.mockResolvedValue([held()]);
    expect(await applyDropIncentiveRule(db, input('ZERO'))).toEqual({
      lapsed: 1,
      reduced: 0,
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
    });
    // 3,000 rupees, 30 of 90 days served: 1,000 kept.
    expect(tx.incentive.updateMany).toHaveBeenCalledWith({
      where: { id: 'i-1', status: 'PENDING', amountPaise: 300_000 },
      data: { amountPaise: 100_000, heldAt: null, holdReason: null },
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
    });
  });

  it('Pro rata on the joining day keeps nothing, so it lapses', async () => {
    tx.incentive.findMany.mockResolvedValue([held()]);
    expect(
      await applyDropIncentiveRule(
        db,
        input('PRO_RATA', { dropDay: '2026-11-01' }),
      ),
    ).toEqual({ lapsed: 1, reduced: 0 });
  });

  it('Pro rata on the last day of the period keeps all of it: nothing written', async () => {
    tx.incentive.findMany.mockResolvedValue([held()]);
    expect(
      await applyDropIncentiveRule(
        db,
        input('PRO_RATA', { dropDay: '2027-01-30' }),
      ),
    ).toEqual({ lapsed: 0, reduced: 0 });
    expect(tx.incentive.updateMany).not.toHaveBeenCalled();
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
    ).toEqual({ lapsed: 1, reduced: 0 });
  });

  it('Full leaves every incentive as the drop left it and reads nothing', async () => {
    expect(await applyDropIncentiveRule(db, input('FULL'))).toEqual({
      lapsed: 0,
      reduced: 0,
    });
    expect(tx.incentive.findMany).not.toHaveBeenCalled();
  });

  it('a row changed meanwhile (guarded update hits nothing) writes no event', async () => {
    tx.incentive.findMany.mockResolvedValue([held()]);
    tx.incentive.updateMany.mockResolvedValue({ count: 0 });
    expect(await applyDropIncentiveRule(db, input('PRO_RATA'))).toEqual({
      lapsed: 0,
      reduced: 0,
    });
    expect(tx.incentiveEvent.create).not.toHaveBeenCalled();
  });

  it('words the cut with both amounts, the day and the rule', () => {
    expect(droppedIncentiveNote('PRO_RATA', 300_000, 100_000, 30, 90)).toBe(
      "₹3,000 cut to ₹1,000: dropped on day 30 of the 90-day replacement period, client's drop payout rule pro rata by days served.",
    );
  });
});
