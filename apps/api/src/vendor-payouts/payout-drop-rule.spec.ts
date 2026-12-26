import { BadRequestException, ConflictException } from '@nestjs/common';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Prisma } from '../generated/prisma/client.js';
import { presetDropLiability } from './payout-drop-rule.js';
import {
  NothingOwedBack,
  recordLiability,
} from './payout-liability.service.js';
import { DROP_RULE_NOTE, SEAT_DROP_RULE_NOTE } from './payout-sync.js';

// The writer has its own spec (payout-liability.service.spec.ts); here only what the rule hands it (T-2367).
vi.mock('./payout-liability.service.js', async (original) => ({
  ...(await original<object>()),
  recordLiability: vi.fn().mockResolvedValue('l1'),
}));

const AGENCY = '00000000-0000-4000-8000-000000000001';
const day = (d: string) => new Date(`${d}T00:00:00.000Z`);
const MOVER = { id: 'mover', agencyId: AGENCY };

/** Joined 1 Nov 2026, dropped 20 Nov 2026 (day 19); the case's 90-day period ends on 30 Jan 2027. */
const PLACEMENT = {
  joiningId: 'j1',
  joiningDay: '2026-11-01',
  dropDay: '2026-11-20',
  replacementDays: 90,
};

function fakeTx(
  payout: {
    id: string;
    replacementEndsOn: Date | null;
    liabilities: { id: string }[];
  } | null = {
    id: 'p1',
    replacementEndsOn: day('2027-01-30'),
    liabilities: [],
  },
) {
  const raw = {
    vendorPayout: { findFirst: vi.fn().mockResolvedValue(payout) },
  };
  return { tx: raw as unknown as Prisma.TransactionClient, raw };
}

beforeEach(() => {
  vi.mocked(recordLiability).mockReset();
  vi.mocked(recordLiability).mockResolvedValue('l1');
});

describe('presetDropLiability (T-2367)', () => {
  it('Zero proposes the whole payout back (FULL), by the mover, marked as the rule', async () => {
    const { tx, raw } = fakeTx();
    expect(
      await presetDropLiability(tx, {
        rule: 'ZERO',
        placement: PLACEMENT,
        recordedBy: MOVER,
      }),
    ).toEqual({ status: 'PROPOSED', liabilityId: 'l1' });
    // The joining's live payout, whatever period it stored; a cancelled one carries no liability.
    expect(raw.vendorPayout.findFirst.mock.calls[0]?.[0].where).toEqual({
      joiningId: 'j1',
      status: { not: 'CANCELLED' },
    });
    expect(
      raw.vendorPayout.findFirst.mock.calls[0]?.[0].select.liabilities,
    ).toEqual({
      where: { status: { not: 'REJECTED' } },
      select: { id: true },
    });
    expect(recordLiability).toHaveBeenCalledWith(tx, {
      payoutId: 'p1',
      reason: 'DROPOUT',
      rule: 'FULL',
      droppedOn: '2026-11-20',
      daysServed: 19,
      periodDays: 90,
      note: DROP_RULE_NOTE,
      recordedBy: MOVER,
    });
  });

  it("Pro rata proposes the share not served over the case's period", async () => {
    const { tx } = fakeTx();
    await presetDropLiability(tx, {
      rule: 'PRO_RATA',
      placement: PLACEMENT,
      recordedBy: MOVER,
    });
    expect(vi.mocked(recordLiability).mock.calls[0]?.[1]).toMatchObject({
      rule: 'PRO_RATA',
      daysServed: 19,
      periodDays: 90,
    });
  });

  it('Full proposes nothing and reads nothing', async () => {
    const { tx, raw } = fakeTx();
    expect(
      await presetDropLiability(tx, {
        rule: 'FULL',
        placement: PLACEMENT,
        recordedBy: MOVER,
      }),
    ).toEqual({ status: 'NONE' });
    expect(raw.vendorPayout.findFirst).not.toHaveBeenCalled();
    expect(recordLiability).not.toHaveBeenCalled();
  });

  it('a drop on the joining day is day 0 of the period', async () => {
    const { tx } = fakeTx();
    await presetDropLiability(tx, {
      rule: 'PRO_RATA',
      placement: { ...PLACEMENT, dropDay: '2026-11-01' },
      recordedBy: MOVER,
    });
    expect(vi.mocked(recordLiability).mock.calls[0]?.[1].daysServed).toBe(0);
  });

  it("a drop the day after the period's end, or later, owes nothing (T-2439, D-22439)", async () => {
    for (const dropDay of ['2027-01-31', '2027-02-10']) {
      const { tx } = fakeTx();
      expect(
        await presetDropLiability(tx, {
          rule: 'ZERO',
          placement: { ...PLACEMENT, dropDay },
          recordedBy: MOVER,
        }),
      ).toEqual({ status: 'NONE' });
    }
    expect(recordLiability).not.toHaveBeenCalled();
  });

  it('a drop on the end day is inside the period and applies the rule (T-2439, D-22439)', async () => {
    const { tx } = fakeTx();
    expect(
      await presetDropLiability(tx, {
        rule: 'ZERO',
        placement: { ...PLACEMENT, dropDay: '2027-01-30' },
        recordedBy: MOVER,
      }),
    ).toEqual({ status: 'PROPOSED', liabilityId: 'l1' });
    expect(vi.mocked(recordLiability).mock.calls[0]?.[1]).toMatchObject({
      droppedOn: '2027-01-30',
      daysServed: 90,
      periodDays: 90,
    });
  });

  it('a drop the day before the end applies the rule', async () => {
    const { tx } = fakeTx();
    await presetDropLiability(tx, {
      rule: 'ZERO',
      placement: { ...PLACEMENT, dropDay: '2027-01-29' },
      recordedBy: MOVER,
    });
    expect(vi.mocked(recordLiability).mock.calls[0]?.[1].daysServed).toBe(89);
  });

  it('a drop the day before joining owes nothing', async () => {
    const { tx } = fakeTx();
    expect(
      await presetDropLiability(tx, {
        rule: 'ZERO',
        placement: { ...PLACEMENT, dropDay: '2026-10-31' },
        recordedBy: MOVER,
      }),
    ).toEqual({ status: 'NONE' });
    expect(recordLiability).not.toHaveBeenCalled();
  });

  it("uses the case's period, not a shorter or missing stored one, so the case and the liability agree (the payout audit)", async () => {
    // The payout stored 10 days (ends 11 Nov) or none; the case opened on the job's 90 days.
    for (const replacementEndsOn of [day('2026-11-11'), null]) {
      vi.mocked(recordLiability).mockClear();
      const { tx } = fakeTx({ id: 'p1', replacementEndsOn, liabilities: [] });
      expect(
        await presetDropLiability(tx, {
          rule: 'PRO_RATA',
          placement: PLACEMENT,
          recordedBy: MOVER,
        }),
      ).toEqual({ status: 'PROPOSED', liabilityId: 'l1' });
      expect(vi.mocked(recordLiability).mock.calls[0]?.[1]).toMatchObject({
        daysServed: 19,
        periodDays: 90,
      });
    }
  });

  it('no vendor payout, or a live liability already: nothing', async () => {
    const cases = [
      null,
      {
        id: 'p1',
        replacementEndsOn: day('2027-01-30'),
        liabilities: [{ id: 'manual' }],
      },
    ];
    for (const payout of cases) {
      const { tx } = fakeTx(payout);
      expect(
        await presetDropLiability(tx, {
          rule: 'ZERO',
          placement: PLACEMENT,
          recordedBy: MOVER,
        }),
      ).toEqual({ status: 'NONE' });
    }
    expect(recordLiability).not.toHaveBeenCalled();
  });

  it('a refused write is SKIPPED, never a failed drop: nothing left (400), cancelled meanwhile (409), a liability written meanwhile (unique)', async () => {
    const errors = [
      new BadRequestException('Nothing is left on this payout.'),
      new ConflictException('changed'),
      new Prisma.PrismaClientKnownRequestError('Unique', {
        code: 'P2002',
        clientVersion: '7.10.0',
      }),
    ];
    for (const error of errors) {
      vi.mocked(recordLiability).mockRejectedValueOnce(error);
      const { tx } = fakeTx();
      expect(
        await presetDropLiability(tx, {
          rule: 'PRO_RATA',
          placement: PLACEMENT,
          recordedBy: MOVER,
        }),
      ).toEqual({ status: 'SKIPPED' });
    }
  });

  it('a rule that takes nothing off is KEPT_WHOLE, not a refusal (T-2546)', async () => {
    vi.mocked(recordLiability).mockRejectedValueOnce(new NothingOwedBack());
    expect(
      await presetDropLiability(fakeTx().tx, {
        rule: 'PRO_RATA',
        placement: { ...PLACEMENT, dropDay: '2027-01-30' },
        recordedBy: MOVER,
      }),
    ).toEqual({ status: 'KEPT_WHOLE' });
  });

  it('goes on the payout of an earlier joining of the seat, with the days of the one who dropped (T-2546)', async () => {
    const { tx, raw } = fakeTx();
    await presetDropLiability(tx, {
      rule: 'PRO_RATA',
      placement: PLACEMENT,
      recordedBy: MOVER,
      seatJoiningId: 'j0',
    });
    expect(raw.vendorPayout.findFirst.mock.calls[0]?.[0].where).toEqual({
      joiningId: 'j0',
      status: { not: 'CANCELLED' },
    });
    expect(vi.mocked(recordLiability).mock.calls[0]?.[1]).toMatchObject({
      droppedOn: '2026-11-20',
      daysServed: 19,
      periodDays: 90,
      note: SEAT_DROP_RULE_NOTE,
    });
  });

  it('any other error fails the drop', async () => {
    vi.mocked(recordLiability).mockRejectedValueOnce(new Error('disk full'));
    const { tx } = fakeTx();
    await expect(
      presetDropLiability(tx, {
        rule: 'ZERO',
        placement: PLACEMENT,
        recordedBy: MOVER,
      }),
    ).rejects.toThrow('disk full');
  });
});
