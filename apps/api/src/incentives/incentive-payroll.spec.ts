import {
  ConflictException,
  Logger,
  UnprocessableEntityException,
} from '@nestjs/common';
import {
  PAYABLE_INCENTIVES_MAX,
  PAYSLIP_VOIDED_NOTE,
  payableIncentives,
  payIncentivesOnPayslip,
  releaseIncentivesOfPayslip,
} from './incentive-payroll.js';
import { COUNTED_JOINING, INCENTIVE_CHANGED } from './incentive-sync.js';
import type { Prisma } from '../generated/prisma/client.js';

const BEFORE = new Date('2026-11-01T00:00:00.000Z');

function makeDb() {
  return {
    incentive: { findMany: vi.fn(), updateMany: vi.fn() },
    incentiveEvent: { createMany: vi.fn() },
  };
}

describe('payableIncentives', () => {
  it('returns an empty map and reads nothing for no people', async () => {
    const db = makeDb();
    const out = await payableIncentives(db as never, [], BEFORE);
    expect(out.size).toBe(0);
    expect(db.incentive.findMany).not.toHaveBeenCalled();
  });

  it('reads approved, unheld, counted incentives approved before the cutoff', async () => {
    const db = makeDb();
    db.incentive.findMany.mockResolvedValue([]);
    await payableIncentives(db as never, ['u1', 'u2'], BEFORE);
    expect(db.incentive.findMany).toHaveBeenCalledWith({
      where: {
        status: 'APPROVED',
        heldAt: null,
        recipientId: { in: ['u1', 'u2'] },
        approvedAt: { lt: BEFORE },
        OR: [{ joiningId: null }, { joining: COUNTED_JOINING }],
      },
      select: { id: true, recipientId: true, amountPaise: true },
      orderBy: { id: 'asc' },
      take: PAYABLE_INCENTIVES_MAX + 1,
    });
  });

  it('groups ids and sums paise per person', async () => {
    const db = makeDb();
    db.incentive.findMany.mockResolvedValue([
      { id: 'a', recipientId: 'u1', amountPaise: 100_050 },
      { id: 'b', recipientId: 'u2', amountPaise: 5 },
      { id: 'c', recipientId: 'u1', amountPaise: 0 },
    ]);
    const out = await payableIncentives(db as never, ['u1', 'u2'], BEFORE);
    expect(out.get('u1')).toEqual({ ids: ['a', 'c'], totalPaise: 100_050 });
    expect(out.get('u2')).toEqual({ ids: ['b'], totalPaise: 5 });
    expect(out.has('u3')).toBe(false);
  });

  const rows = (n: number) =>
    Array.from({ length: n }, (_, i) => ({
      id: String(i),
      recipientId: 'u1',
      amountPaise: 1,
    }));

  it('lets exactly the cap through', async () => {
    const db = makeDb();
    db.incentive.findMany.mockResolvedValue(rows(PAYABLE_INCENTIVES_MAX));
    const out = await payableIncentives(db as never, ['u1'], BEFORE);
    expect(out.get('u1')?.totalPaise).toBe(PAYABLE_INCENTIVES_MAX);
  });

  it('refuses one more than the cap with a 422', async () => {
    const db = makeDb();
    db.incentive.findMany.mockResolvedValue(rows(PAYABLE_INCENTIVES_MAX + 1));
    const warn = vi
      .spyOn(Logger.prototype, 'warn')
      .mockImplementation(() => undefined);
    const err = await payableIncentives(db as never, ['u1'], BEFORE).catch(
      (e: unknown) => e,
    );
    expect(warn).toHaveBeenCalledWith(
      expect.stringContaining(String(PAYABLE_INCENTIVES_MAX)),
    );
    warn.mockRestore();
    expect(err).toBeInstanceOf(UnprocessableEntityException);
    expect((err as UnprocessableEntityException).getStatus()).toBe(422);
  });
});

describe('payIncentivesOnPayslip', () => {
  it('marks them paid by id and writes one PAID event each', async () => {
    const db = makeDb();
    db.incentive.updateMany.mockResolvedValue({ count: 2 });
    await payIncentivesOnPayslip(
      db as unknown as Prisma.TransactionClient,
      'slip',
      ['a', 'b'],
      'actor',
    );
    expect(db.incentive.updateMany).toHaveBeenCalledWith({
      where: { id: { in: ['a', 'b'] }, status: 'APPROVED' },
      data: { status: 'PAID', paidVia: 'PAYSLIP', payslipId: 'slip' },
    });
    const { data } = db.incentiveEvent.createMany.mock.calls[0][0];
    expect(data).toHaveLength(2);
    expect(data[0]).toMatchObject({
      incentiveId: 'a',
      kind: 'PAID',
      fromStatus: 'APPROVED',
      toStatus: 'PAID',
      byId: 'actor',
    });
  });

  it('fails with 409 and writes no events when one changed meanwhile', async () => {
    const db = makeDb();
    db.incentive.updateMany.mockResolvedValue({ count: 1 });
    await expect(
      payIncentivesOnPayslip(
        db as unknown as Prisma.TransactionClient,
        'slip',
        ['a', 'b'],
        'actor',
      ),
    ).rejects.toThrow(new ConflictException(INCENTIVE_CHANGED));
    expect(db.incentiveEvent.createMany).not.toHaveBeenCalled();
  });
});

describe('releaseIncentivesOfPayslip', () => {
  it('does nothing when the payslip paid no incentive', async () => {
    const db = makeDb();
    db.incentive.findMany.mockResolvedValue([]);
    await releaseIncentivesOfPayslip(
      db as unknown as Prisma.TransactionClient,
      'slip',
      'actor',
    );
    expect(db.incentive.findMany).toHaveBeenCalledWith({
      where: { payslipId: 'slip', status: 'PAID' },
      select: { id: true },
    });
    expect(db.incentive.updateMany).not.toHaveBeenCalled();
    expect(db.incentiveEvent.createMany).not.toHaveBeenCalled();
  });

  it('puts paid incentives back to approved with one REVERSED event each', async () => {
    const db = makeDb();
    db.incentive.findMany.mockResolvedValue([{ id: 'a' }, { id: 'b' }]);
    await releaseIncentivesOfPayslip(
      db as unknown as Prisma.TransactionClient,
      'slip',
      'actor',
    );
    expect(db.incentive.updateMany).toHaveBeenCalledWith({
      where: { payslipId: 'slip', status: 'PAID' },
      data: { status: 'APPROVED', paidVia: null, payslipId: null },
    });
    expect(db.incentiveEvent.createMany).toHaveBeenCalledWith({
      data: [
        {
          incentiveId: 'a',
          kind: 'REVERSED',
          fromStatus: 'PAID',
          toStatus: 'APPROVED',
          note: PAYSLIP_VOIDED_NOTE,
          byId: 'actor',
        },
        {
          incentiveId: 'b',
          kind: 'REVERSED',
          fromStatus: 'PAID',
          toStatus: 'APPROVED',
          note: PAYSLIP_VOIDED_NOTE,
          byId: 'actor',
        },
      ],
    });
  });
});
