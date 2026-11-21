import type { Prisma } from '../generated/prisma/client.js';
import {
  DROP_HOLD_REASON,
  LEFT_JOINED_REASON,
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
