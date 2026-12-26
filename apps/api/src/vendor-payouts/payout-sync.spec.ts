import { BadRequestException, ConflictException } from '@nestjs/common';
import type { Prisma } from '../generated/prisma/client.js';
import {
  DROP_HOLD_REASON,
  DROP_RULE_NOTE,
  SEAT_DROP_RULE_NOTE,
  DROP_RULE_REJECTED_NOTE,
  LEFT_JOINED_REASON,
  cancelReplacementPayout,
  giveSeatRest,
  DROP_DAY_CORRECTED_NOTE,
  DROP_HOLD_RELEASED_NOTE,
  holdDroppedPayout,
  rejectDropRuleLiabilities,
  releaseDropHold,
  SLAB_BELOW_TIER_REASON,
  SLAB_MONTH_REASON,
  REPLACEMENT_SEAT_REASON,
  moveDuePayout,
  originalPayoutStands,
  priceRevenuePayouts,
  REPRICE_NOTE,
  SLAB_TIER_REASON,
  reduceReplacementPayout,
  SEAT_NOTHING_LEFT_REASON,
  SEAT_SHARE_REASON,
  syncVendorPayout,
} from './payout-sync.js';
import { BILLABLE_JOINING } from '../invoices/billable-page.js';
import {
  notifyVendorJoined,
  notifyVendorPayoutChange,
} from './vendor-joined-notices.js';

// The vendor's notices have their own spec (vendor-joined-notices.spec.ts); here only that the writers call them (T-2341).
vi.mock('./vendor-joined-notices.js', () => ({
  notifyVendorJoined: vi.fn().mockResolvedValue(1),
  notifyVendorPayoutChange: vi.fn().mockResolvedValue(1),
}));
const told = vi.mocked(notifyVendorJoined);
const changed = vi.mocked(notifyVendorPayoutChange);

const joining = (over: { ctc?: number | null; vendor?: object | null }) => ({
  id: 'j-1',
  joiningDate: new Date('2026-11-03T00:00:00.000Z'),
  annualCtcPaise: over.ctc === undefined ? 60_000_000 : over.ctc,
  submission: {
    requirement: {
      replacementDays: null,
      client: { replacementDeadlineDays: null },
    },
    candidate: {
      name: 'Deepa',
      vendor:
        over.vendor === undefined
          ? {
              id: 'v-1',
              name: 'Deepa Staffing',
              payoutKind: 'PERCENT_OF_CTC',
              payoutBasisPoints: 833,
              payoutFlatPaise: null,
              payoutDays: 30,
              replacementDays: null,
              commercialAgreements: [],
            }
          : over.vendor,
    },
  },
});

describe('syncVendorPayout', () => {
  const tx = {
    joining: { findFirst: vi.fn(), findUnique: vi.fn() },
    $queryRaw: vi.fn(),
    vendorCommercialAgreement: { findMany: vi.fn() },
    requirementPayoutTerm: { findUnique: vi.fn() },
    replacementCase: { findFirst: vi.fn() },
    vendorPayout: {
      count: vi.fn(),
      findFirst: vi.fn(),
      findMany: vi.fn(),
      create: vi.fn(),
      updateMany: vi.fn(),
    },
    vendorPayoutEvent: { create: vi.fn().mockResolvedValue({ id: 'e-1' }) },
    vendorPayoutLiability: {
      findMany: vi.fn().mockResolvedValue([]),
      updateMany: vi.fn().mockResolvedValue({ count: 0 }),
    },
  };
  const db = tx as unknown as Prisma.TransactionClient;
  const move = (from: string, to: string) =>
    ({ submissionId: 's-1', from, to, userId: 'u-1' }) as Parameters<
      typeof syncVendorPayout
    >[1];

  beforeEach(() => {
    vi.clearAllMocks();
    tx.vendorPayoutEvent.create.mockResolvedValue({ id: 'e-1' });
    // No job payout term unless a case sets one (T-2155).
    tx.requirementPayoutTerm.findUnique.mockResolvedValue(null);
    // No drop day on the joining unless a case sets one: the drop is today (India).
    tx.joining.findUnique.mockResolvedValue(null);
    // The joining is alone on its seat unless a case links it.
    tx.replacementCase.findFirst.mockResolvedValue(null);
    tx.vendorPayout.count.mockResolvedValue(0);
    tx.vendorPayout.findFirst.mockResolvedValue(null);
    tx.vendorPayout.findMany.mockResolvedValue([]);
    tx.vendorPayout.create.mockResolvedValue({ id: 'p-1' });
    tx.$queryRaw.mockResolvedValue([{ id: 'v-1' }]);
    tx.vendorCommercialAgreement.findMany.mockResolvedValue([]);
  });

  it('raises the payout of a vendor candidate who reaches Joined, with the snapshot and the due day', async () => {
    tx.joining.findFirst.mockResolvedValue(joining({}));
    await syncVendorPayout(db, move('SELECTED', 'JOINED'));

    const where = tx.joining.findFirst.mock.calls[0][0].where;
    expect(JSON.stringify(where)).toContain('"stage":"JOINED"');
    expect(JSON.stringify(where)).toContain('"submissionId":"s-1"');
    const data = tx.vendorPayout.create.mock.calls[0][0].data;
    expect(data).toMatchObject({
      vendorId: 'v-1',
      joiningId: 'j-1',
      kind: 'PERCENT_OF_CTC',
      basisPoints: 833,
      flatPaise: null,
      ctcPaise: 60_000_000,
      amountPaise: 4_998_000,
    });
    expect(data.dueOn).toEqual(new Date('2026-12-03T00:00:00.000Z'));
    expect(data.replacementEndsOn).toBeNull();
    expect(data.events.create).toEqual({
      kind: 'CREATED',
      fromStatus: null,
      toStatus: 'DUE',
      byId: 'u-1',
    });
    // The vendor is told once, in the same transaction, with its own amount and due day (T-2341, D-22341).
    expect(told).toHaveBeenCalledTimes(1);
    expect(told).toHaveBeenCalledWith(
      db,
      expect.objectContaining({
        vendorId: 'v-1',
        joiningId: 'j-1',
        candidateName: 'Deepa',
        joiningDay: '2026-11-03',
        payout: {
          id: 'p-1',
          amountPaise: 4_998_000,
          dueDay: '2026-12-03',
          waitsForClient: true,
        },
        priced: false,
      }),
    );
  });

  it('raises no payout for a joining already linked as the replacement of a placement whose payout stands (T-1747)', async () => {
    tx.joining.findFirst.mockResolvedValue(joining({}));
    tx.replacementCase.findFirst.mockResolvedValueOnce({
      originalJoiningId: 'j-0',
    });
    tx.vendorPayout.count.mockResolvedValue(1);
    await syncVendorPayout(db, move('SELECTED', 'JOINED'));
    // The same test as the link's `originalPayoutStands`: an approved liability took nothing back.
    expect(tx.vendorPayout.count).toHaveBeenCalledWith({
      where: {
        joiningId: { in: ['j-0'] },
        status: { not: 'CANCELLED' },
        liabilities: { none: { status: 'APPROVED' } },
      },
    });
    expect(tx.vendorPayout.create).not.toHaveBeenCalled();
  });

  it('raises a flat payout with no CTC', async () => {
    tx.joining.findFirst.mockResolvedValue(
      joining({
        ctc: null,
        vendor: {
          id: 'v-1',
          name: 'Deepa Staffing',
          payoutKind: 'FLAT',
          payoutBasisPoints: null,
          payoutFlatPaise: 500_000,
          payoutDays: 0,
          replacementDays: null,
          commercialAgreements: [],
        },
      }),
    );
    await syncVendorPayout(db, move('SELECTED', 'JOINED'));
    const data = tx.vendorPayout.create.mock.calls[0][0].data;
    expect(data).toMatchObject({
      kind: 'FLAT',
      flatPaise: 500_000,
      ctcPaise: null,
      amountPaise: 500_000,
    });
    expect(data.dueOn).toEqual(new Date('2026-11-03T00:00:00.000Z'));
  });

  it('raises the payout under the agreement version in force on the joining day, and records it', async () => {
    tx.joining.findFirst.mockResolvedValue(
      joining({
        vendor: {
          id: 'v-1',
          name: 'Deepa Staffing',
          payoutKind: 'PERCENT_OF_CTC',
          payoutBasisPoints: 833,
          payoutFlatPaise: null,
          payoutDays: 30,
          replacementDays: null,
        },
      }),
    );
    tx.vendorCommercialAgreement.findMany.mockResolvedValue([
      {
        id: 'a-1',
        version: 1,
        effectiveFrom: new Date('2026-01-01T00:00:00.000Z'),
        payoutKind: 'FLAT',
        payoutBasisPoints: null,
        payoutFlatPaise: 700_000,
        payoutDays: 5,
        replacementDays: 90,
        requireClientPaid: false,
        minSeatDays: 30,
      },
      {
        // Starts after the joining day: not used.
        id: 'a-2',
        version: 2,
        effectiveFrom: new Date('2027-01-01T00:00:00.000Z'),
        payoutKind: 'FLAT',
        payoutBasisPoints: null,
        payoutFlatPaise: 900_000,
        payoutDays: 0,
        replacementDays: null,
        requireClientPaid: true,
        minSeatDays: null,
      },
    ]);
    await syncVendorPayout(db, move('SELECTED', 'JOINED'));
    // The vendor row is locked before the versions are read.
    expect(tx.$queryRaw.mock.invocationCallOrder[0]).toBeLessThan(
      tx.vendorCommercialAgreement.findMany.mock.invocationCallOrder[0],
    );
    const data = tx.vendorPayout.create.mock.calls[0][0].data;
    expect(data).toMatchObject({
      agreementId: 'a-1',
      kind: 'FLAT',
      flatPaise: 700_000,
      amountPaise: 700_000,
      needsClientPaid: false,
    });
    expect(data.seatEligibleOn).toEqual(new Date('2026-12-03T00:00:00.000Z'));
    expect(data.dueOn).toEqual(new Date('2026-11-08T00:00:00.000Z'));
    // The stored period end: joined 3 Nov 2026 + 90 days (T-2439, replacementPeriodEnd).
    expect(data.replacementEndsOn).toEqual(
      new Date('2027-02-01T00:00:00.000Z'),
    );
    // The vendor is told the first day the payout can be paid: the day the period is over (T-2508).
    expect(told.mock.calls[0][1]).toMatchObject({
      payout: { dueDay: '2027-02-02' },
    });
  });

  it('refuses a percent payout with no CTC, naming the candidate and the vendor', async () => {
    tx.joining.findFirst.mockResolvedValue(joining({ ctc: null }));
    const call = syncVendorPayout(db, move('SELECTED', 'JOINED'));
    await expect(call).rejects.toThrow(BadRequestException);
    await expect(call).rejects.toThrow(
      "Enter Deepa's offered CTC on the joining first: Deepa Staffing is paid a percentage of CTC, so the payout cannot be worked out without it.",
    );
    expect(tx.vendorPayout.create).not.toHaveBeenCalled();
  });

  it.each([
    ['no joining row', null],
    ['no vendor sent the candidate', joining({ vendor: null })],
  ])('raises and tells nothing when there is %s', async (_name, found) => {
    tx.joining.findFirst.mockResolvedValue(found);
    await syncVendorPayout(db, move('SELECTED', 'JOINED'));
    expect(tx.vendorPayout.create).not.toHaveBeenCalled();
    expect(told).not.toHaveBeenCalled();
  });

  it('raises no payout for a vendor with no terms but still tells it the candidate joined (T-2341a)', async () => {
    tx.joining.findFirst.mockResolvedValue(
      joining({
        vendor: {
          id: 'v-1',
          name: 'Deepa Staffing',
          payoutKind: null,
          payoutBasisPoints: null,
          payoutFlatPaise: null,
          payoutDays: null,
          replacementDays: null,
          commercialAgreements: [],
        },
      }),
    );
    await syncVendorPayout(db, move('SELECTED', 'JOINED'));
    expect(tx.vendorPayout.create).not.toHaveBeenCalled();
    expect(told).toHaveBeenCalledTimes(1);
    expect(told.mock.calls[0][1]).toMatchObject({
      vendorId: 'v-1',
      joiningId: 'j-1',
      payout: null,
      priced: false,
      noTerms: true,
    });
  });

  it('keeps a live payout (a paid one stays when the candidate is moved back to Joined)', async () => {
    tx.joining.findFirst.mockResolvedValue(joining({}));
    tx.vendorPayout.findFirst.mockResolvedValue({ id: 'p-1' });
    await syncVendorPayout(db, move('SELECTED', 'JOINED'));
    expect(tx.vendorPayout.create).not.toHaveBeenCalled();
    expect(told).not.toHaveBeenCalled();
    expect(tx.vendorPayout.findFirst.mock.calls[0][0].where).toEqual({
      joiningId: 'j-1',
      status: { not: 'CANCELLED' },
    });
  });

  it('holds nothing on a drop itself: the hold follows the replacement case (the payout audit), only the flag is stamped', async () => {
    tx.joining.findUnique.mockResolvedValue({
      droppedOn: new Date('2026-11-20T00:00:00.000Z'),
    });
    tx.vendorPayout.updateMany.mockResolvedValue({ count: 0 });
    await syncVendorPayout(db, move('JOINED', 'DROPPED'));
    // The old guess from the payout's own stored period is gone: no hold read, no hold write, no HELD row.
    expect(tx.vendorPayout.findFirst).not.toHaveBeenCalled();
    expect(tx.vendorPayout.updateMany).toHaveBeenCalledTimes(1);
    expect(tx.vendorPayout.updateMany.mock.calls[0][0].data).toEqual({
      droppedInPeriodOn: new Date('2026-11-20T00:00:00.000Z'),
    });
    expect(tx.vendorPayoutEvent.create).not.toHaveBeenCalled();
    expect(changed).not.toHaveBeenCalled();
  });

  describe('the in-period flag on a drop', () => {
    afterEach(() => {
      vi.useRealTimers();
    });

    it('flags a paid payout on the backdated drop day too, stamping that day', async () => {
      vi.useFakeTimers({ toFake: ['Date'] });
      vi.setSystemTime(new Date('2026-12-13T06:00:00Z'));
      tx.joining.findUnique.mockResolvedValue({
        droppedOn: new Date('2026-12-01T00:00:00.000Z'),
      });
      await syncVendorPayout(db, move('JOINED', 'DROPPED'));
      const flag = tx.vendorPayout.updateMany.mock.calls.find(
        (c) => c[0].data.droppedInPeriodOn !== undefined,
      )?.[0];
      expect(flag).toEqual({
        where: {
          joining: { submissionId: 's-1' },
          status: { not: 'CANCELLED' },
          paidPaise: { gt: 0 },
          replacementEndsOn: { gte: new Date('2026-12-01T00:00:00.000Z') },
        },
        data: { droppedInPeriodOn: new Date('2026-12-01T00:00:00.000Z') },
      });
    });
  });

  it('lifts the drop hold when the candidate is moved back to Joined', async () => {
    tx.joining.findFirst.mockResolvedValue(null);
    tx.vendorPayout.findMany.mockResolvedValue([{ id: 'p-1' }]);
    tx.vendorPayout.updateMany.mockResolvedValue({ count: 1 });
    await syncVendorPayout(db, move('DROPPED', 'JOINED'));
    expect(tx.vendorPayoutEvent.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        payoutId: 'p-1',
        kind: 'RELEASED',
        note: DROP_HOLD_RELEASED_NOTE,
      }),
      select: { id: true },
    });
    // The vendor hears the hold is lifted, keyed on the event (the payout audit).
    expect(changed).toHaveBeenCalledWith(db, 'p-1', {
      kind: 'RELEASED',
      eventId: 'e-1',
    });
  });

  describe('the in-period drop flag at the end of the period (T-2439, D-22439)', () => {
    afterEach(() => {
      vi.useRealTimers();
    });

    const flagUpdate = () =>
      tx.vendorPayout.updateMany.mock.calls.find(
        (c) => c[0].data.droppedInPeriodOn !== undefined,
      )?.[0];

    it('flags a payout whose period ends today: the end day is inside (gte today)', async () => {
      vi.useFakeTimers({ toFake: ['Date'] });
      vi.setSystemTime(new Date('2027-02-01T06:00:00Z'));
      await syncVendorPayout(db, move('JOINED', 'DROPPED'));
      expect(flagUpdate()).toEqual({
        where: {
          joining: { submissionId: 's-1' },
          status: { not: 'CANCELLED' },
          paidPaise: { gt: 0 },
          replacementEndsOn: { gte: new Date('2027-02-01T00:00:00.000Z') },
        },
        data: { droppedInPeriodOn: new Date('2027-02-01T00:00:00.000Z') },
      });
    });

    /** Whether a stored `replacementEndsOn` matches the flag's `{ gte }` / `{ gt }` filter. */
    const flagMatches = (endsOn: string): boolean => {
      const filter = flagUpdate()?.where.replacementEndsOn as
        { gte?: Date; gt?: Date } | undefined;
      const stored = new Date(`${endsOn}T00:00:00.000Z`).getTime();
      if (filter?.gte) return stored >= filter.gte.getTime();
      if (filter?.gt) return stored > filter.gt.getTime();
      throw new Error('no replacementEndsOn filter on the flag update');
    };

    it('a drop the day before the end, on the end day and the day after: flagged, flagged, not flagged', async () => {
      vi.useFakeTimers({ toFake: ['Date'] });
      // The period ends 1 Feb 2027. Each drop day is checked against that stored end.
      const cases: [string, boolean][] = [
        ['2027-01-31T06:00:00Z', true],
        ['2027-02-01T06:00:00Z', true],
        ['2027-02-02T06:00:00Z', false],
      ];
      for (const [now, flagged] of cases) {
        tx.vendorPayout.updateMany.mockClear();
        vi.setSystemTime(new Date(now));
        await syncVendorPayout(db, move('JOINED', 'DROPPED'));
        expect(flagMatches('2027-02-01'), now).toBe(flagged);
      }
    });

    it('stamps the India day: 18:30 UTC the day before the end is already the end day in India', async () => {
      vi.useFakeTimers({ toFake: ['Date'] });
      vi.setSystemTime(new Date('2027-01-31T18:30:00Z'));
      await syncVendorPayout(db, move('JOINED', 'DROPPED'));
      const flag = flagUpdate();
      expect(flag?.where.replacementEndsOn).toEqual({
        gte: new Date('2027-02-01T00:00:00.000Z'),
      });
      expect(flag?.data.droppedInPeriodOn).toEqual(
        new Date('2027-02-01T00:00:00.000Z'),
      );
    });

    it('18:00 UTC the day before the end is still that day in India', async () => {
      vi.useFakeTimers({ toFake: ['Date'] });
      vi.setSystemTime(new Date('2027-01-31T18:00:00Z'));
      await syncVendorPayout(db, move('JOINED', 'DROPPED'));
      expect(flagUpdate()?.data.droppedInPeriodOn).toEqual(
        new Date('2027-01-31T00:00:00.000Z'),
      );
    });
  });

  it('leaves a paid or part-paid payout alone on a drop: no hold, no cancel, no audit row', async () => {
    // The hold read only matches a DUE payout with nothing paid, so a paid or part-paid one is not found.
    tx.vendorPayout.findFirst.mockResolvedValue(null);
    await syncVendorPayout(db, move('JOINED', 'DROPPED'));
    const writes = tx.vendorPayout.updateMany.mock.calls.map((c) => c[0].data);
    expect(writes.some((d) => 'heldAt' in d || d.status === 'CANCELLED')).toBe(
      false,
    );
    expect(tx.vendorPayoutEvent.create).not.toHaveBeenCalled();
  });

  it('cancels the payout still due when the candidate leaves Joined for another stage, with the reason and an audit row', async () => {
    tx.vendorPayout.findFirst.mockResolvedValue({ id: 'p-1' });
    tx.vendorPayout.updateMany.mockResolvedValue({ count: 1 });
    await syncVendorPayout(db, move('JOINED', 'SELECTED'));
    expect(tx.vendorPayout.findFirst.mock.calls[0][0].where).toEqual({
      joining: { submissionId: 's-1' },
      status: 'DUE',
      paidPaise: 0,
    });
    expect(tx.vendorPayout.updateMany).toHaveBeenCalledWith({
      where: { id: 'p-1', status: 'DUE', paidPaise: 0 },
      data: { status: 'CANCELLED', cancelledReason: LEFT_JOINED_REASON },
    });
    expect(tx.vendorPayoutEvent.create).toHaveBeenCalledWith({
      data: {
        payoutId: 'p-1',
        kind: 'CANCELLED',
        fromStatus: 'DUE',
        toStatus: 'CANCELLED',
        note: LEFT_JOINED_REASON,
        byId: 'u-1',
      },
    });
  });

  it('leaves a paid payout alone and does nothing when none is due', async () => {
    tx.vendorPayout.findFirst.mockResolvedValue(null);
    await syncVendorPayout(db, move('JOINED', 'SELECTED'));
    expect(tx.vendorPayout.updateMany).not.toHaveBeenCalled();
    expect(tx.vendorPayoutEvent.create).not.toHaveBeenCalled();
  });

  it('is a 409 when the payout was paid between the read and the cancel', async () => {
    tx.vendorPayout.findFirst.mockResolvedValue({ id: 'p-1' });
    tx.vendorPayout.updateMany.mockResolvedValue({ count: 0 });
    await expect(
      syncVendorPayout(db, move('JOINED', 'SELECTED')),
    ).rejects.toThrow(ConflictException);
    expect(tx.vendorPayoutEvent.create).not.toHaveBeenCalled();
  });

  it('does nothing for any other move', async () => {
    await syncVendorPayout(db, move('INTERESTED', 'SELECTED'));
    await syncVendorPayout(db, move('SELECTED', 'INTERVIEW_SCHEDULED'));
    expect(tx.joining.findFirst).not.toHaveBeenCalled();
    expect(tx.vendorPayout.findFirst).not.toHaveBeenCalled();
  });
});

describe('moveDuePayout', () => {
  const tx = {
    vendorPayout: {
      findFirst: vi.fn(),
      findMany: vi.fn(),
      update: vi.fn(),
      updateMany: vi.fn(),
    },
    vendorPayoutEvent: { create: vi.fn().mockResolvedValue({ id: 'e-1' }) },
  };
  const db = tx as unknown as Prisma.TransactionClient;
  const move = {
    joiningId: 'j-1',
    from: '2026-11-03',
    to: '2026-11-10',
    userId: 'u-1',
  };
  const dueOn = new Date('2026-12-03T00:00:00.000Z');

  beforeEach(() => {
    vi.resetAllMocks();
    tx.vendorPayoutEvent.create.mockResolvedValue({ id: 'e-1' });
    tx.vendorPayout.findMany.mockResolvedValue([]);
  });

  it('moves the replacement end of a paid payout with the joining, keeping its period length', async () => {
    tx.vendorPayout.findFirst.mockResolvedValue(null);
    tx.vendorPayout.findMany.mockResolvedValue([
      { id: 'p-9', replacementEndsOn: new Date('2027-02-01T00:00:00.000Z') },
    ]);
    await moveDuePayout(db, move);
    expect(tx.vendorPayout.update).toHaveBeenCalledWith({
      where: { id: 'p-9' },
      data: { replacementEndsOn: new Date('2027-02-08T00:00:00.000Z') },
    });
  });

  it('does nothing when the joining has no payout still due', async () => {
    tx.vendorPayout.findFirst.mockResolvedValue(null);
    await moveDuePayout(db, move);
    expect(tx.vendorPayout.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({ where: { joiningId: 'j-1', status: 'DUE' } }),
    );
    expect(tx.vendorPayout.updateMany).not.toHaveBeenCalled();
  });

  it('moves the due day by as many days as the joining moved, and logs both days', async () => {
    tx.vendorPayout.findFirst.mockResolvedValue({
      id: 'p-1',
      dueOn,
      replacementEndsOn: new Date('2027-02-01T00:00:00.000Z'),
      seatEligibleOn: new Date('2027-01-01T00:00:00.000Z'),
    });
    tx.vendorPayout.updateMany.mockResolvedValue({ count: 1 });
    await moveDuePayout(db, move);
    expect(tx.vendorPayout.updateMany).toHaveBeenCalledWith({
      where: { id: 'p-1', status: 'DUE', dueOn },
      data: {
        dueOn: new Date('2026-12-10T00:00:00.000Z'),
        replacementEndsOn: new Date('2027-02-08T00:00:00.000Z'),
        seatEligibleOn: new Date('2027-01-08T00:00:00.000Z'),
      },
    });
    expect(tx.vendorPayoutEvent.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          kind: 'DUE_MOVED',
          fromStatus: 'DUE',
          toStatus: 'DUE',
          note: 'The joining date moved, so the due day moved from 3 Dec 2026 to 10 Dec 2026.',
        }),
      }),
    );
  });

  it('is a 409 with no audit row when the payout was paid or moved meanwhile', async () => {
    tx.vendorPayout.findFirst.mockResolvedValue({
      id: 'p-1',
      dueOn,
      replacementEndsOn: null,
    });
    tx.vendorPayout.updateMany.mockResolvedValue({ count: 0 });
    await expect(moveDuePayout(db, move)).rejects.toThrow(ConflictException);
    expect(tx.vendorPayoutEvent.create).not.toHaveBeenCalled();
  });
});

describe('releaseDropHold', () => {
  const tx = {
    joining: { findUnique: vi.fn() },
    replacementCase: { findFirst: vi.fn() },
    vendorPayout: { findMany: vi.fn(), updateMany: vi.fn() },
    vendorPayoutEvent: { create: vi.fn().mockResolvedValue({ id: 'e-1' }) },
    vendorPayoutLiability: { findMany: vi.fn(), updateMany: vi.fn() },
  };
  const db = tx as unknown as Prisma.TransactionClient;

  beforeEach(() => {
    vi.resetAllMocks();
    tx.vendorPayoutEvent.create.mockResolvedValue({ id: 'e-1' });
    tx.vendorPayout.findMany.mockResolvedValue([]);
    tx.vendorPayoutLiability.findMany.mockResolvedValue([]);
    tx.vendorPayoutLiability.updateMany.mockResolvedValue({ count: 0 });
  });

  it("rejects the drop rule's waiting liability on the restored payout, with its own event (T-2367)", async () => {
    tx.vendorPayout.findMany.mockResolvedValue([{ id: 'p-1' }]);
    tx.vendorPayout.updateMany.mockResolvedValue({ count: 1 });
    tx.vendorPayoutLiability.findMany.mockResolvedValue([
      { id: 'l-1', payout: { id: 'p-1', status: 'DUE' } },
    ]);
    tx.vendorPayoutLiability.updateMany.mockResolvedValue({ count: 1 });
    await releaseDropHold(db, { joiningId: 'j-1' }, 'u-1');
    // Only a PROPOSED row the rule wrote, on any payout of the joining: a manual liability or an approved one stands.
    expect(tx.vendorPayoutLiability.findMany.mock.calls[0][0]).toEqual({
      where: {
        status: 'PROPOSED',
        note: { in: [DROP_RULE_NOTE, SEAT_DROP_RULE_NOTE] },
        payout: { joining: { id: 'j-1' } },
      },
      select: { id: true, payout: { select: { id: true, status: true } } },
    });
    const call = tx.vendorPayoutLiability.updateMany.mock.calls[0][0];
    expect(call.where).toEqual({ id: 'l-1', status: 'PROPOSED' });
    expect(call.data).toMatchObject({
      status: 'REJECTED',
      decidedById: 'u-1',
      decisionNote: DROP_RULE_REJECTED_NOTE,
    });
    expect(call.data.decidedAt).toBeInstanceOf(Date);
    expect(tx.vendorPayoutEvent.create).toHaveBeenCalledTimes(2);
    expect(tx.vendorPayoutEvent.create.mock.calls[1][0].data).toEqual({
      payoutId: 'p-1',
      kind: 'LIABILITY_REJECTED',
      fromStatus: 'DUE',
      toStatus: 'DUE',
      note: DROP_RULE_REJECTED_NOTE,
      byId: 'u-1',
    });
  });

  it('rejects the waiting liability on a payout already PAID at the drop, which had no hold to lift (T-2367)', async () => {
    tx.vendorPayoutLiability.findMany.mockResolvedValue([
      { id: 'l-1', payout: { id: 'p-1', status: 'PAID' } },
    ]);
    tx.vendorPayoutLiability.updateMany.mockResolvedValue({ count: 1 });
    // No hold lifted, so the replacement's own payout is not cancelled; the liability still goes.
    expect(await releaseDropHold(db, { submissionId: 's-1' }, 'u-1')).toBe(0);
    expect(tx.vendorPayout.updateMany).not.toHaveBeenCalled();
    expect(
      tx.vendorPayoutLiability.findMany.mock.calls[0][0].where.payout,
    ).toEqual({ joining: { submissionId: 's-1' } });
    expect(tx.vendorPayoutLiability.updateMany).toHaveBeenCalledTimes(1);
    expect(tx.vendorPayoutEvent.create).toHaveBeenCalledTimes(1);
    expect(tx.vendorPayoutEvent.create.mock.calls[0][0].data).toEqual({
      payoutId: 'p-1',
      kind: 'LIABILITY_REJECTED',
      fromStatus: 'PAID',
      toStatus: 'PAID',
      note: DROP_RULE_REJECTED_NOTE,
      byId: 'u-1',
    });
  });

  it('a liability decided meanwhile writes no event; the next one is still rejected', async () => {
    tx.vendorPayoutLiability.findMany.mockResolvedValue([
      { id: 'l-1', payout: { id: 'p-1', status: 'CANCELLED' } },
      { id: 'l-2', payout: { id: 'p-2', status: 'DUE' } },
    ]);
    tx.vendorPayoutLiability.updateMany
      .mockResolvedValueOnce({ count: 0 })
      .mockResolvedValueOnce({ count: 1 });
    await releaseDropHold(db, { joiningId: 'j-1' }, 'u-1');
    expect(tx.vendorPayoutLiability.updateMany).toHaveBeenCalledTimes(2);
    expect(tx.vendorPayoutEvent.create).toHaveBeenCalledTimes(1);
    expect(tx.vendorPayoutEvent.create.mock.calls[0][0].data.payoutId).toBe(
      'p-2',
    );
  });

  it('rejects nothing when no drop-rule liability waits', async () => {
    tx.vendorPayout.findMany.mockResolvedValue([{ id: 'p-1' }]);
    tx.vendorPayout.updateMany.mockResolvedValue({ count: 1 });
    await releaseDropHold(db, { joiningId: 'j-1' }, 'u-1');
    expect(tx.vendorPayoutLiability.updateMany).not.toHaveBeenCalled();
    expect(tx.vendorPayoutEvent.create).toHaveBeenCalledTimes(1);
  });

  it('releases only a hold carrying the drop reason, on the original payout', async () => {
    tx.vendorPayout.findMany.mockResolvedValue([{ id: 'p-1' }]);
    tx.vendorPayout.updateMany.mockResolvedValue({ count: 1 });
    expect(await releaseDropHold(db, { joiningId: 'j-1' }, 'u-1')).toBe(1);
    expect(tx.vendorPayout.findMany.mock.calls[0][0].where).toEqual({
      joining: { id: 'j-1' },
      status: 'DUE',
      heldAt: { not: null },
      holdReason: DROP_HOLD_REASON,
    });
    expect(tx.vendorPayout.updateMany).toHaveBeenCalledWith({
      where: { id: 'p-1', status: 'DUE', holdReason: DROP_HOLD_REASON },
      data: { heldAt: null, heldById: null, holdReason: null },
    });
    expect(tx.vendorPayoutEvent.create).toHaveBeenCalledTimes(1);
  });

  it('lifts only the hold: the approval stays cleared, so approval and client receipt are needed again before payment', async () => {
    tx.vendorPayout.findMany.mockResolvedValue([{ id: 'p-1' }]);
    tx.vendorPayout.updateMany.mockResolvedValue({ count: 1 });
    await releaseDropHold(db, { joiningId: 'j-1' }, 'u-1');
    const data = tx.vendorPayout.updateMany.mock.calls[0][0].data;
    expect(Object.keys(data).sort()).toEqual([
      'heldAt',
      'heldById',
      'holdReason',
    ]);
    expect(data).not.toHaveProperty('approvedAt');
    expect(data).not.toHaveProperty('status');
  });

  it('does nothing when the payout has no drop hold (a manager hold stays)', async () => {
    tx.vendorPayout.findMany.mockResolvedValue([]);
    await releaseDropHold(db, { joiningId: 'j-1' }, 'u-1');
    expect(tx.vendorPayout.updateMany).not.toHaveBeenCalled();
    expect(tx.vendorPayoutEvent.create).not.toHaveBeenCalled();
  });

  it('writes no audit row when the hold was lifted in the meantime', async () => {
    tx.vendorPayout.findMany.mockResolvedValue([{ id: 'p-1' }]);
    tx.vendorPayout.updateMany.mockResolvedValue({ count: 0 });
    await releaseDropHold(db, { joiningId: 'j-1' }, 'u-1');
    expect(tx.vendorPayoutEvent.create).not.toHaveBeenCalled();
  });
});

describe('originalPayoutStands (T-1747)', () => {
  const tx = {
    replacementCase: { findFirst: vi.fn() },
    vendorPayout: { count: vi.fn(), findMany: vi.fn() },
  };
  const db = tx as unknown as Prisma.TransactionClient;
  /** One live payout of the seat, ₹30,000 unless said. */
  const live = (over: object = {}) => ({
    amountPaise: 3_000_000,
    adjustmentPaise: 0,
    liabilities: [],
    adjustments: [],
    ...over,
  });

  beforeEach(() => {
    tx.vendorPayout.findMany.mockReset().mockResolvedValue([live()]);
    tx.replacementCase.findFirst.mockReset().mockResolvedValue(null);
  });

  it('asks the whole chain: A replaced by C, C by D, and A still has the payout of the seat (T-2545)', async () => {
    tx.replacementCase.findFirst.mockResolvedValueOnce({
      originalJoiningId: 'j-a',
    });
    tx.vendorPayout.count.mockResolvedValue(1);
    expect(await originalPayoutStands(db, 'j-c')).toBe(true);
    expect(tx.vendorPayout.count.mock.lastCall?.[0].where.joiningId).toEqual({
      in: ['j-c', 'j-a'],
    });
  });

  it('counts a payout of the original joining not cancelled and with no approved liability', async () => {
    tx.vendorPayout.count.mockResolvedValue(1);
    expect(await originalPayoutStands(db, 'j-1')).toBe(true);
    expect(tx.vendorPayout.count).toHaveBeenCalledWith({
      where: {
        joiningId: { in: ['j-1'] },
        status: { not: 'CANCELLED' },
        liabilities: { none: { status: 'APPROVED' } },
      },
    });
  });

  it('is false when none stands: cancelled, taken back by an approved liability, or never raised', async () => {
    tx.vendorPayout.count.mockResolvedValue(0);
    expect(await originalPayoutStands(db, 'j-1')).toBe(false);
  });

  it('is false while the seat pays less than one full amount: ₹10,000 paid to C stands, and a liability left A ₹5,000 (T-2545b)', async () => {
    tx.vendorPayout.count.mockResolvedValue(1);
    const settled = (keeps: number) =>
      live({
        adjustmentPaise: keeps - 3_000_000,
        liabilities: [{ amountPaise: 3_000_000 - keeps }],
        adjustments: [{ amountPaise: keeps - 3_000_000, reason: 'Held back.' }],
      });
    const partPaid = live({
      adjustmentPaise: -2_000_000,
      adjustments: [{ amountPaise: -2_000_000, reason: SEAT_SHARE_REASON }],
    });
    tx.vendorPayout.findMany.mockResolvedValue([settled(500_000), partPaid]);
    expect(await originalPayoutStands(db, 'j-1')).toBe(false);
    tx.vendorPayout.findMany.mockResolvedValue([settled(1_999_999), partPaid]);
    expect(await originalPayoutStands(db, 'j-1')).toBe(false);
    tx.vendorPayout.findMany.mockResolvedValue([settled(2_000_000), partPaid]);
    expect(await originalPayoutStands(db, 'j-1')).toBe(true);
  });
});

describe('cancelReplacementPayout (T-1747, FLOW-048)', () => {
  const tx = {
    vendorPayout: {
      findMany: vi.fn(),
      findFirst: vi.fn(),
      updateMany: vi.fn(),
    },
    vendorPayoutEvent: { create: vi.fn().mockResolvedValue({ id: 'e-1' }) },
  };
  const db = tx as unknown as Prisma.TransactionClient;

  beforeEach(() => {
    vi.resetAllMocks();
    tx.vendorPayoutEvent.create.mockResolvedValue({ id: 'e-1' });
  });

  it("cancels the replacement's own unpaid payout with the seat reason and an audit row", async () => {
    tx.vendorPayout.findMany.mockResolvedValue([{ id: 'p-2' }]);
    tx.vendorPayout.updateMany.mockResolvedValue({ count: 1 });
    expect(await cancelReplacementPayout(db, 'j-2', 'u-1')).toBe(1);
    expect(tx.vendorPayout.findMany.mock.calls[0][0].where).toEqual({
      joiningId: 'j-2',
      status: 'DUE',
      paidPaise: 0,
    });
    expect(tx.vendorPayout.updateMany.mock.calls[0][0].data).toEqual({
      status: 'CANCELLED',
      cancelledReason: REPLACEMENT_SEAT_REASON,
    });
    expect(tx.vendorPayoutEvent.create.mock.calls[0][0].data).toMatchObject({
      payoutId: 'p-2',
      kind: 'CANCELLED',
      note: REPLACEMENT_SEAT_REASON,
    });
  });

  it('leaves a payout paid in full (not matched) and writes nothing', async () => {
    tx.vendorPayout.findMany.mockResolvedValue([]);
    expect(await cancelReplacementPayout(db, 'j-2', 'u-1')).toBe(0);
    expect(tx.vendorPayoutEvent.create).not.toHaveBeenCalled();
  });

  it('writes no audit row when the payout was paid between the read and the cancel', async () => {
    tx.vendorPayout.findMany.mockResolvedValue([{ id: 'p-2' }]);
    tx.vendorPayout.updateMany.mockResolvedValue({ count: 0 });
    expect(await cancelReplacementPayout(db, 'j-2', 'u-1')).toBe(0);
    expect(tx.vendorPayoutEvent.create).not.toHaveBeenCalled();
  });
});

describe('syncVendorPayout with a job payout term (T-2155, D-22155)', () => {
  const tx = {
    joining: {
      findFirst: vi.fn(),
      findUnique: vi.fn(),
      findMany: vi.fn(),
      count: vi.fn(),
    },
    invoiceLine: { findFirst: vi.fn(), findMany: vi.fn() },
    $queryRaw: vi.fn(),
    vendorCommercialAgreement: { findMany: vi.fn() },
    requirementPayoutTerm: { findUnique: vi.fn() },
    replacementCase: {
      findFirst: vi.fn().mockResolvedValue(null),
      // Nobody on a new invoice was replaced unless a case says so (`repriceReplacements`).
      findMany: vi.fn().mockResolvedValue([]),
    },
    vendorPayout: {
      count: vi.fn(),
      findMany: vi.fn(),
      findFirst: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
      updateMany: vi.fn(),
    },
    vendorPayoutAdjustment: { aggregate: vi.fn(), create: vi.fn() },
    vendorPayoutLiability: {
      findFirst: vi.fn(),
      findMany: vi.fn().mockResolvedValue([]),
    },
    vendorPayoutEvent: { create: vi.fn().mockResolvedValue({ id: 'e-1' }) },
  };
  const db = tx as unknown as Prisma.TransactionClient;
  const toJoined = {
    submissionId: 's-1',
    from: 'SELECTED',
    to: 'JOINED',
    userId: 'u-1',
  } as Parameters<typeof syncVendorPayout>[1];
  const row = (vendor: object) => ({
    ...joining({ vendor }),
    submissionId: 's-1',
    submission: {
      ...joining({ vendor }).submission,
      requirementId: 'r-1',
      requirement: {
        replacementDays: null,
        client: { replacementDeadlineDays: null },
      },
    },
  });
  const noTerms = {
    id: 'v-1',
    name: 'Deepa Staffing',
    payoutKind: null,
    payoutBasisPoints: null,
    payoutFlatPaise: null,
    payoutDays: null,
    replacementDays: null,
  };
  const term = (over: object) => ({
    kind: 'FLAT_PER_JOINING',
    amountPaise: null,
    basisPoints: null,
    slabs: null,
    ...over,
  });

  beforeEach(() => {
    vi.clearAllMocks();
    tx.vendorPayoutEvent.create.mockResolvedValue({ id: 'e-1' });
    tx.vendorPayout.findFirst.mockResolvedValue(null);
    tx.vendorPayout.create.mockResolvedValue({ id: 'p-1' });
    tx.$queryRaw.mockResolvedValue([{ id: 'v-1' }]);
    tx.vendorCommercialAgreement.findMany.mockResolvedValue([]);
    tx.invoiceLine.findFirst.mockResolvedValue(null);
    tx.joining.findMany.mockResolvedValue([]);
    tx.vendorPayoutAdjustment.aggregate.mockResolvedValue({
      _sum: { amountPaise: null },
    });
    tx.vendorPayoutLiability.findFirst.mockResolvedValue(null);
    tx.replacementCase.findMany.mockResolvedValue([]);
    // No hold or stamp of an earlier drop to lift at Joined (T-2546).
    tx.vendorPayout.findMany.mockResolvedValue([]);
    tx.vendorPayoutLiability.findMany.mockResolvedValue([]);
  });

  it('a flat term prices the payout over the vendor percent, and says so on the CREATED row', async () => {
    tx.joining.findFirst.mockResolvedValue(
      row(joining({}).submission.candidate.vendor as object),
    );
    tx.requirementPayoutTerm.findUnique.mockResolvedValue(
      term({ amountPaise: 1_200_000 }),
    );
    await syncVendorPayout(db, toJoined);
    const data = tx.vendorPayout.create.mock.calls[0][0].data;
    expect(data).toMatchObject({
      kind: 'FLAT',
      flatPaise: 1_200_000,
      basisPoints: null,
      amountPaise: 1_200_000,
      jdTermKind: 'FLAT_PER_JOINING',
    });
    // The vendor's 30 payout days still set the due day.
    expect(data.dueOn.toISOString().slice(0, 10)).toBe('2026-12-03');
    expect(data.events.create.note).toMatch(/job's payout term/);
  });

  it('a term raises a payout for a vendor with no terms of its own, due on the joining day', async () => {
    tx.joining.findFirst.mockResolvedValue(row(noTerms));
    tx.requirementPayoutTerm.findUnique.mockResolvedValue(
      term({ amountPaise: 500_000 }),
    );
    await syncVendorPayout(db, toJoined);
    const data = tx.vendorPayout.create.mock.calls[0][0].data;
    expect(data.amountPaise).toBe(500_000);
    expect(data.dueOn.toISOString().slice(0, 10)).toBe('2026-11-03');
    expect(data.replacementEndsOn).toBeNull();
  });

  it('a closure slab pays the tier the month reaches, and nothing below the first tier', async () => {
    tx.joining.findFirst.mockResolvedValue(row(noTerms));
    tx.requirementPayoutTerm.findUnique.mockResolvedValue(
      term({
        kind: 'CLOSURE_SLAB',
        slabs: [
          { fromJoinings: 2, amountPaise: 100_000 },
          { fromJoinings: 3, amountPaise: 300_000 },
        ],
      }),
    );
    tx.joining.count.mockResolvedValue(3);
    await syncVendorPayout(db, toJoined);
    expect(tx.vendorPayout.create.mock.calls[0][0].data.amountPaise).toBe(
      300_000,
    );

    vi.clearAllMocks();
    tx.joining.count.mockResolvedValue(1);
    await syncVendorPayout(db, toJoined);
    expect(tx.vendorPayout.create).not.toHaveBeenCalled();
  });

  it('a joining that reaches a slab tier pays every joining of the month at it: the one below the first tier is raised, a lower one topped up', async () => {
    const slab = term({
      kind: 'CLOSURE_SLAB',
      slabs: [
        { fromJoinings: 2, amountPaise: 100_000 },
        { fromJoinings: 3, amountPaise: 300_000 },
      ],
    });
    tx.requirementPayoutTerm.findUnique.mockResolvedValue(slab);
    // Second joining of the month (fromJoinings 2): the first had no row; two joinings pay Rs 2,000 together.
    tx.joining.findFirst
      .mockResolvedValueOnce(row(noTerms))
      .mockResolvedValueOnce({ ...row(noTerms), id: 'j-0' });
    tx.joining.count.mockResolvedValue(2);
    tx.joining.findMany.mockResolvedValue([{ id: 'j-0' }]);
    await syncVendorPayout(db, toJoined);
    expect(tx.vendorPayout.create).toHaveBeenCalledTimes(2);
    expect(
      tx.vendorPayout.create.mock.calls.map((c) => [
        c[0].data.joiningId,
        c[0].data.amountPaise,
      ]),
    ).toEqual([
      ['j-1', 100_000],
      ['j-0', 100_000],
    ]);
    // The settle's own raise does not settle the month again.
    expect(tx.joining.findMany).toHaveBeenCalledTimes(1);

    // Third joining (tier 3): the two earlier rows, still due, are topped up to Rs 3,000 each.
    vi.clearAllMocks();
    tx.joining.findFirst.mockResolvedValue(row(noTerms));
    tx.joining.count.mockResolvedValue(3);
    tx.joining.findMany.mockResolvedValue([{ id: 'j-0' }, { id: 'j-2' }]);
    tx.vendorPayout.findFirst
      .mockResolvedValueOnce(null) // this joining's own live check
      .mockResolvedValueOnce({
        id: 'p-0',
        status: 'DUE',
        jdTermKind: 'CLOSURE_SLAB',
      })
      .mockResolvedValueOnce({
        id: 'p-2',
        status: 'PAID',
        jdTermKind: 'CLOSURE_SLAB',
      });
    tx.$queryRaw.mockResolvedValueOnce([{ id: 'v-1' }]).mockResolvedValueOnce([
      {
        status: 'DUE',
        amountPaise: 100_000,
        adjustmentPaise: -5_000,
        approvedAt: new Date(),
      },
    ]);
    await syncVendorPayout(db, toJoined);
    expect(tx.vendorPayout.create.mock.calls[0][0].data.amountPaise).toBe(
      300_000,
    );
    expect(tx.vendorPayoutAdjustment.create).toHaveBeenCalledTimes(1);
    expect(tx.vendorPayoutAdjustment.create.mock.calls[0][0].data).toEqual({
      payoutId: 'p-0',
      amountPaise: 200_000,
      reason: SLAB_TIER_REASON,
      byId: 'u-1',
    });
    // A manager's own adjustment stays on top of the new rate; the approval is taken back.
    expect(tx.vendorPayout.update.mock.calls[0][0].data).toEqual({
      adjustmentPaise: 195_000,
      approvedAt: null,
      approvedById: null,
    });
    expect(
      tx.vendorPayoutEvent.create.mock.calls.map((c) => c[0].data.kind),
    ).toEqual(['APPROVAL_REVOKED', 'ADJUSTED']);
    // The vendor hears the top-up of the DUE row (owed Rs 950 to Rs 2,950), never the PAID one's.
    expect(changed).toHaveBeenCalledTimes(1);
    expect(changed).toHaveBeenCalledWith(db, 'p-0', {
      kind: 'SLAB_TIER',
      eventId: 'e-1',
      fromPaise: 95_000,
      toPaise: 295_000,
    });
  });

  it('the rest of a seat is priced at the slab tier the month had with a replacement who has dropped since (T-2545b)', async () => {
    tx.joining.findFirst.mockResolvedValue(row(noTerms));
    tx.requirementPayoutTerm.findUnique.mockResolvedValue(
      term({
        kind: 'CLOSURE_SLAB',
        slabs: [{ fromJoinings: 2, amountPaise: 500_000 }],
      }),
    );
    // One other joining is at Joined: with the one who dropped the month reached the tier of two.
    tx.joining.count.mockResolvedValue(1);
    await giveSeatRest(db, 'j-1', 'u-1', { dropped: true });
    expect(tx.vendorPayout.create.mock.calls[0][0].data.amountPaise).toBe(
      500_000,
    );
    expect(tx.joining.findMany).not.toHaveBeenCalled();
    tx.vendorPayout.create.mockClear();
    await giveSeatRest(db, 'j-1', 'u-1');
    expect(tx.vendorPayout.create).not.toHaveBeenCalled();
  });

  it('a percent of revenue waits for the invoice, then takes its share of the line', async () => {
    tx.joining.findFirst.mockResolvedValue(row(noTerms));
    tx.requirementPayoutTerm.findUnique.mockResolvedValue(
      term({ kind: 'PERCENT_OF_REVENUE', basisPoints: 1_000 }),
    );
    await syncVendorPayout(db, toJoined);
    expect(tx.vendorPayout.create).not.toHaveBeenCalled();
    // Not invoiced: the vendor hears it joined, with no amount yet (T-2341).
    expect(told).toHaveBeenCalledTimes(1);
    expect(told.mock.calls[0][1]).toMatchObject({
      payout: null,
      priced: false,
    });

    tx.invoiceLine.findFirst.mockResolvedValue({ feePaise: 4_000_000 });
    await syncVendorPayout(db, toJoined);
    expect(tx.vendorPayout.create.mock.calls[0][0].data).toMatchObject({
      kind: 'FLAT',
      amountPaise: 400_000,
      jdTermKind: 'PERCENT_OF_REVENUE',
    });
    expect(told.mock.calls[1][1]).toMatchObject({
      payout: { id: 'p-1', amountPaise: 400_000 },
      priced: false,
    });
  });

  it("the invoice raise prices only the candidate's own vendor's percent term, never another vendor's or the vendor terms", async () => {
    tx.invoiceLine.findMany.mockResolvedValue([
      { joiningId: 'j-1', submissionId: null, feePaise: 4_000_000 },
    ]);
    const placed = {
      id: 'j-1',
      submission: { requirementId: 'r-1', candidate: { vendorId: 'v-2' } },
    };
    // Vendor B has no term on the job (vendor A's percent term is not B's): nothing is raised, not even from B's own terms.
    tx.joining.findFirst.mockResolvedValueOnce(placed);
    tx.requirementPayoutTerm.findUnique.mockResolvedValue(null);
    await priceRevenuePayouts(db, 'inv-1', 'u-1');
    expect(tx.requirementPayoutTerm.findUnique).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          requirementId_vendorId: { requirementId: 'r-1', vendorId: 'v-2' },
        },
      }),
    );
    expect(tx.vendorPayout.create).not.toHaveBeenCalled();

    // B's own percent term: priced on the line.
    tx.joining.findFirst
      .mockResolvedValueOnce(placed)
      .mockResolvedValueOnce(row(noTerms));
    tx.requirementPayoutTerm.findUnique.mockResolvedValue(
      term({ kind: 'PERCENT_OF_REVENUE', basisPoints: 1_000 }),
    );
    await priceRevenuePayouts(db, 'inv-1', 'u-1');
    expect(tx.vendorPayout.create.mock.calls[0][0].data.amountPaise).toBe(
      400_000,
    );
    // The invoice raise sends the second, priced notice (T-2341).
    expect(told).toHaveBeenCalledTimes(1);
    expect(told.mock.calls[0][1]).toMatchObject({
      vendorId: 'v-1',
      payout: { id: 'p-1', amountPaise: 400_000 },
      priced: true,
    });
  });

  describe('an invoice raised after the drop (T-2545, D-22545)', () => {
    const placed = {
      id: 'j-1',
      submission: { requirementId: 'r-1', candidate: { vendorId: 'v-1' } },
    };
    const invoiced = () => {
      tx.invoiceLine.findMany.mockResolvedValue([
        { joiningId: 'j-1', submissionId: null, feePaise: 4_000_000 },
      ]);
      tx.requirementPayoutTerm.findUnique.mockResolvedValue(
        term({ kind: 'PERCENT_OF_REVENUE', basisPoints: 1_000 }),
      );
    };

    it('prices a joining whose client fee is owed, also after a billable drop, and proposes no liability', async () => {
      invoiced();
      tx.joining.findFirst
        .mockResolvedValueOnce(placed)
        .mockResolvedValueOnce(row(noTerms));
      await priceRevenuePayouts(db, 'inv-1', 'u-1');
      expect(tx.joining.findFirst.mock.calls[0][0].where).toEqual({
        AND: [{ id: 'j-1' }, BILLABLE_JOINING],
      });
      expect(tx.vendorPayout.create).toHaveBeenCalledTimes(1);
      expect(tx.vendorPayout.create.mock.calls[0][0].data.amountPaise).toBe(
        400_000,
      );
      expect(tx.vendorPayoutAdjustment.create).not.toHaveBeenCalled();
    });

    it('prices nothing for a drop the client does not pay for', async () => {
      invoiced();
      tx.joining.findFirst.mockReset().mockResolvedValue(null);
      await priceRevenuePayouts(db, 'inv-1', 'u-1');
      expect(tx.vendorPayout.create).not.toHaveBeenCalled();
    });

    it('raises none when whoever took the seat later has its payout', async () => {
      invoiced();
      tx.joining.findFirst
        .mockResolvedValueOnce(placed)
        .mockResolvedValueOnce(row(noTerms));
      tx.replacementCase.findFirst
        .mockResolvedValueOnce(null) // it replaced nobody
        .mockResolvedValueOnce({ replacementJoiningId: 'j-c' })
        .mockResolvedValueOnce({ replacementJoiningId: 'j-d' });
      tx.vendorPayout.count.mockResolvedValueOnce(1);
      await priceRevenuePayouts(db, 'inv-1', 'u-1');
      expect(tx.vendorPayout.count.mock.lastCall?.[0].where.joiningId).toEqual({
        in: ['j-c', 'j-d'],
      });
      expect(tx.vendorPayout.create).not.toHaveBeenCalled();
    });
  });

  describe("a replacement raised after the first candidate's Pro rata cut (T-2545, D-22545)", () => {
    const raise = async (price: number, settled: object[]) => {
      tx.joining.findFirst.mockResolvedValue(row(noTerms));
      tx.requirementPayoutTerm.findUnique.mockResolvedValue(
        term({ amountPaise: price }),
      );
      tx.replacementCase.findFirst.mockResolvedValueOnce({
        originalJoiningId: 'j-a',
      });
      tx.vendorPayout.findMany.mockResolvedValueOnce(settled);
      tx.$queryRaw.mockResolvedValue([
        {
          status: 'DUE',
          amountPaise: price,
          adjustmentPaise: 0,
          paidPaise: 0,
          approvedAt: null,
        },
      ]);
      await syncVendorPayout(db, toJoined);
    };
    // ₹30,000 with ₹20,000 taken back by the approved liability: ₹10,000 kept.
    const kept = {
      code: 7,
      amountPaise: 3_000_000,
      adjustmentPaise: -2_000_000,
      liabilities: [{ amountPaise: 2_000_000 }],
      adjustments: [{ amountPaise: -2_000_000 }],
    };

    it('raises the full price with the kept part taken off, and tells the vendor what it is paid', async () => {
      await raise(3_000_000, [kept]);
      expect(tx.vendorPayout.create.mock.calls[0][0].data.amountPaise).toBe(
        3_000_000,
      );
      expect(tx.vendorPayoutAdjustment.create.mock.calls[0][0].data).toEqual({
        payoutId: 'p-1',
        amountPaise: -1_000_000,
        reason: SEAT_SHARE_REASON,
        byId: 'u-1',
      });
      expect(told).toHaveBeenCalledTimes(1);
      expect(told.mock.calls[0][1]).toMatchObject({
        payout: { amountPaise: 2_000_000 },
      });
      expect(changed).not.toHaveBeenCalled();
    });

    it('raises nothing when the first candidate keeps as much or more', async () => {
      await raise(1_000_000, [kept]);
      expect(tx.vendorPayout.create).not.toHaveBeenCalled();
    });

    it('raises the full amount after a Zero liability', async () => {
      await raise(3_000_000, [
        {
          ...kept,
          liabilities: [{ amountPaise: 3_000_000 }],
        },
      ]);
      expect(tx.vendorPayout.create).toHaveBeenCalledTimes(1);
      expect(tx.vendorPayoutAdjustment.create).not.toHaveBeenCalled();
    });
  });

  describe('a re-raise after a void reprices an unpaid percent-of-revenue payout (T-2221, D-22221)', () => {
    const placed = {
      id: 'j-1',
      submission: { requirementId: 'r-1', candidate: { vendorId: 'v-1' } },
    };
    const locked = (over: object = {}) => ({
      status: 'DUE',
      amountPaise: 400_000,
      adjustmentPaise: 0,
      paidPaise: 0,
      approvedAt: null,
      ...over,
    });
    const reraise = async (payout: object) => {
      tx.invoiceLine.findMany.mockResolvedValue([
        { joiningId: 'j-1', submissionId: null, feePaise: 5_000_000 },
      ]);
      tx.joining.findFirst
        .mockResolvedValueOnce(placed)
        .mockResolvedValueOnce(row(noTerms));
      tx.requirementPayoutTerm.findUnique.mockResolvedValue(
        term({ kind: 'PERCENT_OF_REVENUE', basisPoints: 1_000 }),
      );
      tx.vendorPayout.findFirst.mockResolvedValueOnce({
        id: 'p-1',
        jdTermKind: 'PERCENT_OF_REVENUE',
      });
      tx.$queryRaw
        .mockResolvedValueOnce([{ id: 'v-1' }])
        .mockResolvedValueOnce([payout]);
      await priceRevenuePayouts(db, 'inv-2', 'u-1');
    };

    it('moves the amount to the new line and logs from and to', async () => {
      await reraise(locked({ adjustmentPaise: -10_000 }));
      expect(tx.vendorPayout.create).not.toHaveBeenCalled();
      expect(tx.vendorPayout.update.mock.calls[0][0]).toMatchObject({
        where: { id: 'p-1' },
        data: { amountPaise: 500_000, flatPaise: 500_000 },
      });
      expect(tx.vendorPayoutEvent.create.mock.calls[0][0].data).toMatchObject({
        payoutId: 'p-1',
        kind: 'REPRICED',
        fromStatus: 'DUE',
        toStatus: 'DUE',
        fromAmountPaise: 400_000,
        toAmountPaise: 500_000,
        byId: 'u-1',
      });
      expect(tx.vendorPayoutEvent.create.mock.calls[0][0].data.note).toContain(
        REPRICE_NOTE,
      );
      // The vendor hears its own owed amount before and after, adjustments in, keyed on the REPRICED event.
      expect(changed).toHaveBeenCalledWith(db, 'p-1', {
        kind: 'REPRICED',
        eventId: 'e-1',
        fromPaise: 390_000,
        toPaise: 490_000,
      });
    });

    it("keeps the seat's share on top of the new price, and cancels when the price is no more than it (T-2545)", async () => {
      await reraise(locked({ adjustmentPaise: -200_000 }));
      expect(tx.vendorPayout.update.mock.calls[0][0].data).toEqual({
        amountPaise: 500_000,
        flatPaise: 500_000,
      });
      expect(changed.mock.lastCall?.[2]).toMatchObject({ toPaise: 300_000 });

      vi.clearAllMocks();
      tx.vendorPayoutAdjustment.aggregate.mockResolvedValue({
        _sum: { amountPaise: -500_000 },
      });
      tx.vendorPayout.updateMany.mockResolvedValue({ count: 1 });
      await reraise(
        locked({ amountPaise: 600_000, adjustmentPaise: -500_000 }),
      );
      expect(tx.vendorPayout.update).not.toHaveBeenCalled();
      expect(tx.vendorPayout.updateMany).toHaveBeenCalledWith({
        where: { id: 'p-1', status: 'DUE', paidPaise: 0 },
        data: {
          status: 'CANCELLED',
          cancelledReason: SEAT_NOTHING_LEFT_REASON,
        },
      });
    });

    it.each([
      ['paid', { status: 'PAID', paidPaise: 400_000 }],
      ['part-paid', { paidPaise: 100_000 }],
      ['approved for payment', { approvedAt: new Date() }],
      ['cancelled', { status: 'CANCELLED' }],
      ['already at the new price', { amountPaise: 500_000 }],
    ])('leaves a %s payout as it is', async (_label, over) => {
      await reraise(locked(over));
      expect(tx.vendorPayout.update).not.toHaveBeenCalled();
      expect(tx.vendorPayoutEvent.create).not.toHaveBeenCalled();
    });

    it('leaves a payout with a live replacement liability as it is', async () => {
      tx.vendorPayoutLiability.findFirst.mockResolvedValue({ id: 'l-1' });
      await reraise(locked());
      expect(tx.vendorPayout.update).not.toHaveBeenCalled();
    });

    it('never reprices a payout the vendor terms or another job term priced', async () => {
      tx.invoiceLine.findMany.mockResolvedValue([
        { joiningId: 'j-1', submissionId: null, feePaise: 5_000_000 },
      ]);
      tx.joining.findFirst
        .mockResolvedValueOnce(placed)
        .mockResolvedValueOnce(row(noTerms));
      tx.requirementPayoutTerm.findUnique.mockResolvedValue(
        term({ kind: 'PERCENT_OF_REVENUE', basisPoints: 1_000 }),
      );
      tx.vendorPayout.findFirst.mockResolvedValueOnce({
        id: 'p-1',
        jdTermKind: null,
      });
      await priceRevenuePayouts(db, 'inv-2', 'u-1');
      expect(tx.vendorPayout.update).not.toHaveBeenCalled();
      expect(tx.vendorPayoutEvent.create).not.toHaveBeenCalled();
    });
  });
});

describe('reduceReplacementPayout (T-2545, D-22545): one seat pays one full amount', () => {
  const tx = {
    $queryRaw: vi.fn(),
    joining: { findFirst: vi.fn() },
    replacementCase: { findFirst: vi.fn() },
    vendorPayout: {
      findFirst: vi.fn(),
      findMany: vi.fn(),
      update: vi.fn(),
      updateMany: vi.fn(),
    },
    vendorPayoutAdjustment: { aggregate: vi.fn(), create: vi.fn() },
    vendorPayoutPayment: { findFirst: vi.fn(), aggregate: vi.fn() },
    vendorPayoutEvent: { create: vi.fn() },
  };
  const db = tx as unknown as Prisma.TransactionClient;
  /** A settled payout of ₹30,000 whose approved liability took back `taken`, held back unless it was already paid. */
  const settled = (code: number, taken: number, worth = 3_000_000) => ({
    code,
    amountPaise: worth,
    adjustmentPaise: -taken,
    liabilities: [{ amountPaise: taken }],
    adjustments: [{ amountPaise: -taken }],
  });
  const own = (over: object = {}) => ({
    status: 'DUE',
    amountPaise: 3_000_000,
    adjustmentPaise: 0,
    paidPaise: 0,
    approvedAt: null,
    ...over,
  });
  const run = async (earlier: object[], locked: object = own()) => {
    tx.vendorPayout.findMany.mockResolvedValue(earlier);
    tx.$queryRaw.mockResolvedValueOnce([]).mockResolvedValueOnce([locked]);
    await reduceReplacementPayout(db, 'j-c', 'u-1');
  };
  const events = () =>
    tx.vendorPayoutEvent.create.mock.calls.map((c) => c[0].data);

  beforeEach(() => {
    vi.resetAllMocks();
    tx.replacementCase.findFirst
      .mockResolvedValueOnce({ originalJoiningId: 'j-a' })
      .mockResolvedValue(null);
    tx.vendorPayout.findFirst.mockResolvedValue({ id: 'p-c', liabilities: [] });
    tx.vendorPayout.updateMany.mockResolvedValue({ count: 1 });
    tx.vendorPayoutEvent.create.mockResolvedValue({ id: 'e-1' });
    tx.vendorPayoutAdjustment.aggregate.mockResolvedValue({
      _sum: { amountPaise: null },
    });
  });

  it('₹10,000 kept leaves ₹20,000: a negative adjustment, an event that names the payout, and the vendor notice', async () => {
    await run([settled(7, 2_000_000)]);
    expect(tx.vendorPayoutAdjustment.create.mock.calls[0][0].data).toEqual({
      payoutId: 'p-c',
      amountPaise: -1_000_000,
      reason: SEAT_SHARE_REASON,
      byId: 'u-1',
    });
    expect(tx.vendorPayout.update.mock.calls[0][0].data).toEqual({
      adjustmentPaise: -1_000_000,
      approvedAt: null,
      approvedById: null,
    });
    expect(events()).toHaveLength(1);
    expect(events()[0]).toMatchObject({ kind: 'ADJUSTED', toStatus: 'DUE' });
    expect(events()[0].note).toBe(
      `-₹10,000: ${SEAT_SHARE_REASON} Kept on VPY-0007: ₹10,000.`,
    );
    expect(changed).toHaveBeenCalledWith(db, 'p-c', {
      kind: 'SEAT_SHARE',
      eventId: 'e-1',
      fromPaise: 3_000_000,
      toPaise: 2_000_000,
    });
    // Every payout of the seat that is not cancelled is read (T-2545b), whichever vendor they belong to, and they are locked first.
    expect(tx.vendorPayout.findMany.mock.calls[0][0].where).toEqual({
      joiningId: { in: ['j-a'] },
      status: { not: 'CANCELLED' },
    });
    expect(tx.$queryRaw.mock.invocationCallOrder[0]).toBeLessThan(
      tx.vendorPayout.findMany.mock.invocationCallOrder[0],
    );
  });

  it('adds up what everyone earlier keeps', async () => {
    await run([settled(7, 2_000_000), settled(8, 1_500_000, 2_000_000)]);
    expect(
      tx.vendorPayoutAdjustment.create.mock.calls[0][0].data.amountPaise,
    ).toBe(-1_500_000);
    expect(events()[0].note).toContain('VPY-0007, VPY-0008');
  });

  it('counts paid money to be clawed back as not kept', async () => {
    // Paid in full, ₹20,000 to recover: no adjustment on the row, ₹10,000 kept all the same.
    await run([
      { ...settled(7, 2_000_000), adjustmentPaise: 0, adjustments: [] },
    ]);
    expect(
      tx.vendorPayoutAdjustment.create.mock.calls[0][0].data.amountPaise,
    ).toBe(-1_000_000);
  });

  it('takes nothing after a Zero liability, or when nothing was ever raised or the replacement has no payout', async () => {
    await run([settled(7, 3_000_000)]);
    await run([]);
    tx.vendorPayout.findFirst.mockResolvedValue(null);
    tx.replacementCase.findFirst.mockResolvedValueOnce({
      originalJoiningId: 'j-a',
    });
    await run([settled(7, 2_000_000)]);
    expect(tx.vendorPayoutAdjustment.create).not.toHaveBeenCalled();
    expect(tx.vendorPayoutEvent.create).not.toHaveBeenCalled();
  });

  it('changes nothing the second time, or on a cancelled payout', async () => {
    tx.vendorPayoutAdjustment.aggregate.mockResolvedValue({
      _sum: { amountPaise: -1_000_000 },
    });
    await run([settled(7, 2_000_000)], own({ adjustmentPaise: -1_000_000 }));
    expect(tx.vendorPayoutAdjustment.create).not.toHaveBeenCalled();
    tx.replacementCase.findFirst.mockResolvedValueOnce({
      originalJoiningId: 'j-a',
    });
    await run([settled(7, 2_000_000)], own({ status: 'CANCELLED' }));
    expect(tx.vendorPayoutEvent.create).not.toHaveBeenCalled();
  });

  it('cancels an unpaid payout that is no more than what is kept, never below zero', async () => {
    await run([settled(7, 2_000_000)], own({ amountPaise: 900_000 }));
    expect(tx.vendorPayoutAdjustment.create).not.toHaveBeenCalled();
    expect(tx.vendorPayout.updateMany.mock.calls[0][0].data).toEqual({
      status: 'CANCELLED',
      cancelledReason: SEAT_NOTHING_LEFT_REASON,
    });
    expect(changed.mock.lastCall?.[2]).toEqual({
      kind: 'CANCELLED_REPLACEMENT',
      eventId: 'e-1',
    });
  });

  it('ends an approval', async () => {
    await run([settled(7, 2_000_000)], own({ approvedAt: new Date() }));
    expect(events().map((e) => e.kind)).toEqual([
      'APPROVAL_REVOKED',
      'ADJUSTED',
    ]);
  });

  it('goes no lower than what is paid: the payout is paid in full, and the event says what could not be taken', async () => {
    const payment = {
      paidOn: new Date('2026-12-01T00:00:00Z'),
      method: 'UPI',
      reference: null,
      vendorInvoiceNo: null,
      paidById: 'u-9',
    };
    tx.vendorPayoutPayment.findFirst.mockResolvedValue(payment);
    tx.vendorPayoutPayment.aggregate.mockResolvedValue({
      _sum: { tdsPaise: 5 },
    });
    await run([settled(7, 2_000_000)], own({ paidPaise: 2_500_000 }));
    expect(tx.vendorPayout.update.mock.calls[0][0].data).toEqual({
      adjustmentPaise: -500_000,
      approvedAt: null,
      approvedById: null,
      status: 'PAID',
      ...payment,
      tdsPaise: 5,
    });
    expect(events().map((e) => [e.kind, e.toStatus])).toEqual([
      ['ADJUSTED', 'PAID'],
      ['PAID', 'PAID'],
    ]);
    expect(events()[0].note).toContain('₹5,000 could not be taken off');
  });

  it('leaves a payout already paid in full, with a note only', async () => {
    await run(
      [settled(7, 2_000_000)],
      own({ status: 'PAID', paidPaise: 3_000_000 }),
    );
    expect(tx.vendorPayout.update).not.toHaveBeenCalled();
    expect(events()[0].note).toContain('No change');
    expect(changed).not.toHaveBeenCalled();
  });
});

describe('syncVendorPayout with a vendor payout kind and no days (invariant guard)', () => {
  it('is a plain Error naming the vendor, writing no payout and sending no notice', async () => {
    const tx = {
      joining: {
        // Nobody back from an earlier drop.
        findUnique: vi.fn().mockResolvedValue(null),
        findFirst: vi.fn().mockResolvedValue(
          joining({
            vendor: {
              id: 'v-9',
              name: 'Deepa Staffing',
              payoutKind: 'FLAT',
              payoutBasisPoints: null,
              payoutFlatPaise: 500_000,
              payoutDays: null,
              replacementDays: null,
              commercialAgreements: [],
            },
          }),
        ),
      },
      $queryRaw: vi.fn().mockResolvedValue([{ id: 'v-9' }]),
      vendorCommercialAgreement: { findMany: vi.fn().mockResolvedValue([]) },
      requirementPayoutTerm: { findUnique: vi.fn().mockResolvedValue(null) },
      vendorPayout: { findFirst: vi.fn(), create: vi.fn() },
    };
    told.mockClear();
    const error: unknown = await syncVendorPayout(
      tx as unknown as Prisma.TransactionClient,
      { submissionId: 's-1', from: 'SELECTED', to: 'JOINED', userId: 'u-1' },
    ).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(Error);
    expect((error as Error).message).toBe(
      'Vendor v-9 has a payout kind and no days.',
    );
    expect(tx.vendorPayout.create).not.toHaveBeenCalled();
    expect(told).not.toHaveBeenCalled();
  });
});

describe('holdDroppedPayout (the hold follows the replacement case, the payout audit)', () => {
  const tx = {
    vendorPayout: { findFirst: vi.fn(), updateMany: vi.fn() },
    vendorPayoutEvent: { create: vi.fn().mockResolvedValue({ id: 'e-1' }) },
  };
  const db = tx as unknown as Prisma.TransactionClient;

  beforeEach(() => {
    vi.clearAllMocks();
    tx.vendorPayoutEvent.create.mockResolvedValue({ id: 'e-1' });
    tx.vendorPayout.findFirst.mockResolvedValue({ id: 'p-1' });
    tx.vendorPayout.updateMany.mockResolvedValue({ count: 1 });
    tx.vendorPayoutEvent.create.mockResolvedValue({ id: 'e-1' });
  });

  it('holds the unpaid, unheld DUE payout of the joining, clears its approval, writes HELD and tells the vendor', async () => {
    expect(await holdDroppedPayout(db, 'j-1', 'u-1')).toBe('p-1');
    // No period test of its own: the caller holds only when a case is open, whatever the payout stored.
    expect(tx.vendorPayout.findFirst.mock.calls[0][0].where).toEqual({
      joiningId: 'j-1',
      status: 'DUE',
      paidPaise: 0,
      heldAt: null,
      liabilities: { none: { status: 'APPROVED' } },
    });
    const hold = tx.vendorPayout.updateMany.mock.calls[0][0];
    expect(hold.where).toEqual({
      id: 'p-1',
      status: 'DUE',
      paidPaise: 0,
      heldAt: null,
    });
    expect(hold.data).toMatchObject({
      approvedAt: null,
      approvedById: null,
      heldById: 'u-1',
      holdReason: DROP_HOLD_REASON,
    });
    expect(hold.data.status).toBeUndefined();
    expect(tx.vendorPayoutEvent.create).toHaveBeenCalledWith({
      data: {
        payoutId: 'p-1',
        kind: 'HELD',
        fromStatus: 'DUE',
        toStatus: 'DUE',
        note: DROP_HOLD_REASON,
        byId: 'u-1',
      },
      select: { id: true },
    });
    expect(changed).toHaveBeenCalledWith(db, 'p-1', {
      kind: 'HELD',
      eventId: 'e-1',
    });
  });

  it('writes the hold but not the vendor notice when told not to (the Full rule lifts it at once)', async () => {
    await holdDroppedPayout(db, 'j-1', 'u-1', { tellVendor: false });
    expect(tx.vendorPayoutEvent.create).toHaveBeenCalledTimes(1);
    expect(changed).not.toHaveBeenCalled();
  });

  it('holds nothing when no unpaid, unheld DUE payout exists (paid, part paid, held or cancelled)', async () => {
    tx.vendorPayout.findFirst.mockResolvedValue(null);
    expect(await holdDroppedPayout(db, 'j-1', 'u-1')).toBeNull();
    expect(tx.vendorPayout.updateMany).not.toHaveBeenCalled();
    expect(changed).not.toHaveBeenCalled();
  });

  it('is a 409 with no event when the payout changed between the read and the hold', async () => {
    tx.vendorPayout.updateMany.mockResolvedValue({ count: 0 });
    await expect(holdDroppedPayout(db, 'j-1', 'u-1')).rejects.toThrow(
      ConflictException,
    );
    expect(tx.vendorPayoutEvent.create).not.toHaveBeenCalled();
    expect(changed).not.toHaveBeenCalled();
  });
});

describe('rejectDropRuleLiabilities on a drop-day correction', () => {
  it("rejects the rule's waiting liability with the given note and counts it", async () => {
    const tx = {
      vendorPayoutLiability: {
        findMany: vi
          .fn()
          .mockResolvedValue([
            { id: 'l-1', payout: { id: 'p-1', status: 'DUE' } },
          ]),
        updateMany: vi.fn().mockResolvedValue({ count: 1 }),
      },
      vendorPayoutEvent: { create: vi.fn().mockResolvedValue({}) },
    };
    const n = await rejectDropRuleLiabilities(
      tx as unknown as Prisma.TransactionClient,
      { id: 'j-1' },
      'u-1',
      DROP_DAY_CORRECTED_NOTE,
    );
    expect(n).toBe(1);
    expect(tx.vendorPayoutLiability.findMany.mock.calls[0][0].where).toEqual({
      status: 'PROPOSED',
      note: { in: [DROP_RULE_NOTE, SEAT_DROP_RULE_NOTE] },
      payout: { joining: { id: 'j-1' } },
    });
    expect(
      tx.vendorPayoutLiability.updateMany.mock.calls[0][0].data.decisionNote,
    ).toBe(DROP_DAY_CORRECTED_NOTE);
    expect(tx.vendorPayoutEvent.create.mock.calls[0][0].data.note).toBe(
      DROP_DAY_CORRECTED_NOTE,
    );
  });
});

describe('moveDuePayout: a closure-slab joining moved into another month (the payout audit)', () => {
  const tx = {
    $queryRaw: vi.fn(),
    joining: { findFirst: vi.fn(), count: vi.fn(), findMany: vi.fn() },
    requirementPayoutTerm: { findUnique: vi.fn() },
    vendorPayout: {
      findFirst: vi.fn(),
      findMany: vi.fn(),
      update: vi.fn(),
      updateMany: vi.fn(),
    },
    vendorPayoutAdjustment: { aggregate: vi.fn(), create: vi.fn() },
    vendorPayoutLiability: { findFirst: vi.fn() },
    vendorPayoutEvent: { create: vi.fn() },
  };
  const db = tx as unknown as Prisma.TransactionClient;
  // Rs 1,000 a joining from 1, Rs 3,000 a joining from 2.
  const slab = {
    kind: 'CLOSURE_SLAB',
    amountPaise: null,
    basisPoints: null,
    slabs: [
      { fromJoinings: 1, amountPaise: 100_000 },
      { fromJoinings: 2, amountPaise: 300_000 },
    ],
  };
  const move = (to: string) => ({
    joiningId: 'j-1',
    from: '2026-11-28',
    to,
    userId: 'u-1',
  });
  const joined = {
    submission: { requirementId: 'r-1', candidate: { vendorId: 'v-1' } },
  };
  const sql = () =>
    tx.$queryRaw.mock.calls.map((c) => (c[0] as string[]).join('?'));
  const locked = (over: object = {}) => [
    {
      status: 'DUE',
      amountPaise: 300_000,
      adjustmentPaise: 0,
      paidPaise: 0,
      approvedAt: null,
      ...over,
    },
  ];

  beforeEach(() => {
    vi.resetAllMocks();
    tx.vendorPayoutEvent.create.mockResolvedValue({ id: 'e-1' });
    tx.joining.findFirst.mockResolvedValue(joined);
    tx.joining.findMany.mockResolvedValue([]);
    tx.requirementPayoutTerm.findUnique.mockResolvedValue(slab);
    tx.vendorPayout.findMany.mockResolvedValue([]);
    tx.vendorPayoutAdjustment.aggregate.mockResolvedValue({
      _sum: { amountPaise: null },
    });
    tx.vendorPayoutLiability.findFirst.mockResolvedValue(null);
    // No DUE row for the due-day move; the slab's own live row next.
    tx.vendorPayout.findFirst
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({
        id: 'p-1',
        status: 'DUE',
        jdTermKind: 'CLOSURE_SLAB',
      });
  });

  it('reads nothing of the slab for a move inside the same month', async () => {
    tx.vendorPayout.findFirst.mockReset().mockResolvedValue(null);
    await moveDuePayout(db, move('2026-11-02'));
    expect(tx.joining.findFirst).not.toHaveBeenCalled();
    expect(tx.$queryRaw).not.toHaveBeenCalled();
  });

  it('leaves a joining that does not count (not Joined, or no vendor) and a job with no slab term alone', async () => {
    tx.vendorPayout.findFirst.mockReset().mockResolvedValue(null);
    tx.joining.findFirst.mockResolvedValue(null);
    await moveDuePayout(db, move('2026-12-02'));
    expect(
      JSON.stringify(tx.joining.findFirst.mock.calls[0][0].where),
    ).toContain('"stage":"JOINED"');
    expect(tx.$queryRaw).not.toHaveBeenCalled();

    vi.clearAllMocks();
    tx.joining.findFirst.mockResolvedValue(joined);
    tx.requirementPayoutTerm.findUnique.mockResolvedValue({
      ...slab,
      kind: 'FLAT_PER_JOINING',
      amountPaise: 100_000,
    });
    await moveDuePayout(db, move('2026-12-02'));
    expect(tx.$queryRaw).not.toHaveBeenCalled();
  });

  it('raises the moved row to the new month tier, under the vendor lock taken before any payout row', async () => {
    tx.joining.count.mockResolvedValueOnce(2).mockResolvedValueOnce(1);
    tx.$queryRaw
      .mockResolvedValueOnce([{ id: 'v-1' }])
      .mockResolvedValueOnce(locked({ amountPaise: 100_000 }));
    await moveDuePayout(db, move('2026-12-02'));
    expect(sql()[0]).toContain('"vendors"');
    expect(sql()[1]).toContain('"vendor_payouts"');
    // The month count is on the new month, then the old one.
    expect(JSON.stringify(tx.joining.count.mock.calls[0][0].where)).toContain(
      '2026-12-01',
    );
    expect(JSON.stringify(tx.joining.count.mock.calls[1][0].where)).toContain(
      '2026-11-01',
    );
    expect(tx.vendorPayoutAdjustment.create.mock.calls[0][0].data).toEqual({
      payoutId: 'p-1',
      amountPaise: 200_000,
      reason: SLAB_MONTH_REASON,
      byId: 'u-1',
    });
    expect(changed).toHaveBeenCalledWith(db, 'p-1', {
      kind: 'SLAB_MONTH',
      eventId: 'e-1',
      fromPaise: 100_000,
      toPaise: 300_000,
    });
  });

  it('lowers the moved row, with nothing paid, to a lower month tier with a negative adjustment', async () => {
    tx.joining.count.mockResolvedValueOnce(1).mockResolvedValueOnce(1);
    tx.$queryRaw
      .mockResolvedValueOnce([{ id: 'v-1' }])
      .mockResolvedValueOnce(locked({ approvedAt: new Date() }));
    await moveDuePayout(db, move('2026-12-02'));
    expect(
      tx.vendorPayoutAdjustment.create.mock.calls[0][0].data.amountPaise,
    ).toBe(-200_000);
    expect(tx.vendorPayout.update.mock.calls[0][0].data).toEqual({
      adjustmentPaise: -200_000,
      approvedAt: null,
      approvedById: null,
    });
    expect(
      tx.vendorPayoutEvent.create.mock.calls.map((c) => c[0].data.kind),
    ).toEqual(['APPROVAL_REVOKED', 'ADJUSTED']);
    expect(tx.vendorPayoutEvent.create.mock.calls[1][0].data.note).toMatch(
      /^-₹2,000/,
    );
  });

  it.each([
    ['part paid', { paidPaise: 1 }],
    ['paid', { status: 'PAID' }],
  ])('never lowers a %s row', async (_label, over) => {
    tx.joining.count.mockResolvedValueOnce(1).mockResolvedValueOnce(1);
    tx.$queryRaw
      .mockResolvedValueOnce([{ id: 'v-1' }])
      .mockResolvedValueOnce(locked(over));
    await moveDuePayout(db, move('2026-12-02'));
    expect(tx.vendorPayoutAdjustment.create).not.toHaveBeenCalled();
    expect(changed).not.toHaveBeenCalled();
  });

  it("keeps the seat's share when lowered, and cancels when the lower tier is no more than it (T-2545)", async () => {
    const lower = async (share: number) => {
      tx.vendorPayout.findFirst
        .mockReset()
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce({
          id: 'p-1',
          status: 'DUE',
          jdTermKind: 'CLOSURE_SLAB',
        });
      tx.vendorPayoutAdjustment.aggregate
        .mockReset()
        .mockResolvedValueOnce({ _sum: { amountPaise: null } })
        .mockResolvedValue({ _sum: { amountPaise: share } });
      tx.joining.count.mockResolvedValue(1);
      tx.$queryRaw
        .mockReset()
        .mockResolvedValueOnce([{ id: 'v-1' }])
        .mockResolvedValueOnce(locked({ adjustmentPaise: share }));
      tx.vendorPayout.updateMany.mockResolvedValue({ count: 1 });
      await moveDuePayout(db, move('2026-12-02'));
    };
    await lower(-40_000);
    expect(tx.vendorPayout.update.mock.calls[0][0].data.adjustmentPaise).toBe(
      -240_000,
    );
    tx.vendorPayout.update.mockClear();
    await lower(-100_000);
    expect(tx.vendorPayout.update).not.toHaveBeenCalled();
    expect(tx.vendorPayout.updateMany.mock.calls[0][0].data).toEqual({
      status: 'CANCELLED',
      cancelledReason: SEAT_NOTHING_LEFT_REASON,
    });
  });

  it('never lowers a row with a live liability', async () => {
    tx.vendorPayoutLiability.findFirst.mockResolvedValue({ id: 'l-1' });
    tx.joining.count.mockResolvedValueOnce(1).mockResolvedValueOnce(1);
    tx.$queryRaw
      .mockResolvedValueOnce([{ id: 'v-1' }])
      .mockResolvedValueOnce(locked());
    await moveDuePayout(db, move('2026-12-02'));
    expect(tx.vendorPayoutAdjustment.create).not.toHaveBeenCalled();
  });

  describe('a new month below the first tier pays nothing for the count (the raise rule)', () => {
    beforeEach(() => {
      tx.requirementPayoutTerm.findUnique.mockResolvedValue({
        ...slab,
        slabs: [{ fromJoinings: 2, amountPaise: 300_000 }],
      });
      tx.joining.count.mockResolvedValueOnce(1).mockResolvedValueOnce(1);
      tx.$queryRaw.mockResolvedValueOnce([{ id: 'v-1' }]);
    });

    it('cancels the unpaid DUE row with the reason, a CANCELLED event and the vendor notice; no adjustment', async () => {
      tx.vendorPayout.updateMany.mockResolvedValue({ count: 1 });
      await moveDuePayout(db, move('2026-12-02'));
      expect(tx.vendorPayout.updateMany).toHaveBeenCalledWith({
        where: { id: 'p-1', status: 'DUE', paidPaise: 0 },
        data: { status: 'CANCELLED', cancelledReason: SLAB_BELOW_TIER_REASON },
      });
      expect(tx.vendorPayoutEvent.create).toHaveBeenCalledWith({
        data: {
          payoutId: 'p-1',
          kind: 'CANCELLED',
          fromStatus: 'DUE',
          toStatus: 'CANCELLED',
          note: SLAB_BELOW_TIER_REASON,
          byId: 'u-1',
        },
        select: { id: true },
      });
      expect(changed).toHaveBeenCalledWith(db, 'p-1', {
        kind: 'CANCELLED_SLAB',
        eventId: 'e-1',
      });
      expect(tx.vendorPayoutAdjustment.create).not.toHaveBeenCalled();
    });

    it('never touches a paid or part-paid row: the guarded cancel matches nothing, no event, no notice', async () => {
      tx.vendorPayout.updateMany.mockResolvedValue({ count: 0 });
      await moveDuePayout(db, move('2026-12-02'));
      expect(tx.vendorPayoutEvent.create).not.toHaveBeenCalled();
      expect(changed).not.toHaveBeenCalled();
    });

    it('leaves a row with a live liability as it is', async () => {
      tx.vendorPayoutLiability.findFirst.mockResolvedValue({ id: 'l-1' });
      await moveDuePayout(db, move('2026-12-02'));
      expect(tx.vendorPayout.updateMany).not.toHaveBeenCalled();
    });
  });

  it("tops up the new month's other DUE rows and never lowers the old month's (the rate only goes up within a month)", async () => {
    // New month reaches 2 (Rs 3,000); the old month falls to 1 (Rs 1,000).
    tx.joining.count.mockResolvedValueOnce(2).mockResolvedValueOnce(1);
    tx.joining.findMany
      .mockResolvedValueOnce([{ id: 'j-new' }])
      .mockResolvedValueOnce([{ id: 'j-old' }]);
    tx.vendorPayout.findFirst
      .mockResolvedValueOnce({
        id: 'p-new',
        status: 'DUE',
        jdTermKind: 'CLOSURE_SLAB',
      })
      .mockResolvedValueOnce({
        id: 'p-old',
        status: 'DUE',
        jdTermKind: 'CLOSURE_SLAB',
      });
    tx.$queryRaw
      .mockResolvedValueOnce([{ id: 'v-1' }])
      .mockResolvedValueOnce(locked()) // the moved row: already at Rs 3,000
      .mockResolvedValueOnce(locked({ amountPaise: 100_000 })) // the new month's other row
      .mockResolvedValueOnce(locked()); // the old month's row, at Rs 3,000: kept
    await moveDuePayout(db, move('2026-12-02'));
    expect(
      tx.vendorPayoutAdjustment.create.mock.calls.map((c) => [
        c[0].data.payoutId,
        c[0].data.amountPaise,
        c[0].data.reason,
      ]),
    ).toEqual([['p-new', 200_000, SLAB_TIER_REASON]]);
  });
});

describe('vendor notices of a released hold and a replacement cancel (the payout audit)', () => {
  it('releaseDropHold with a note and tellVendor false writes that note and no vendor notice', async () => {
    const tx = {
      replacementCase: { findFirst: vi.fn().mockResolvedValue(null) },
      vendorPayout: {
        findMany: vi.fn().mockResolvedValue([{ id: 'p-1' }]),
        updateMany: vi.fn().mockResolvedValue({ count: 1 }),
      },
      vendorPayoutEvent: { create: vi.fn().mockResolvedValue({ id: 'e-1' }) },
      vendorPayoutLiability: {
        findMany: vi.fn().mockResolvedValue([]),
        updateMany: vi.fn(),
      },
    };
    changed.mockClear();
    const n = await releaseDropHold(
      tx as unknown as Prisma.TransactionClient,
      { joiningId: 'j-1' },
      'u-1',
      { note: 'Full.', tellVendor: false },
    );
    expect(n).toBe(1);
    expect(tx.vendorPayoutEvent.create.mock.calls[0][0].data.note).toBe(
      'Full.',
    );
    expect(changed).not.toHaveBeenCalled();
  });

  it("cancelReplacementPayout corrects the vendor's joined notice, keyed on the CANCELLED event", async () => {
    const tx = {
      vendorPayout: {
        findMany: vi.fn().mockResolvedValue([{ id: 'p-r' }]),
        findFirst: vi.fn().mockResolvedValue(null),
        updateMany: vi.fn().mockResolvedValue({ count: 1 }),
      },
      vendorPayoutEvent: { create: vi.fn().mockResolvedValue({ id: 'e-9' }) },
    };
    const db = tx as unknown as Prisma.TransactionClient;
    changed.mockClear();
    await cancelReplacementPayout(db, 'j-r', 'u-1');
    expect(changed).toHaveBeenCalledWith(db, 'p-r', {
      kind: 'CANCELLED_REPLACEMENT',
      eventId: 'e-9',
    });
  });
});
