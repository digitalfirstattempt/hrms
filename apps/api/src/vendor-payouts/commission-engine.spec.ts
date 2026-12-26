import type { CommissionInput } from './commission-engine.js';
import type { Prisma } from '../generated/prisma/client.js';
import {
  anyOfSeatWhere,
  lineOfJoiningWhere,
} from '../common/seat-invoice-line.js';
import { BILLABLE_JOINING } from '../invoices/billable-page.js';
import {
  approvalOf,
  approvalWhere,
  clientOwesNothingWhere,
  DROP_RULE_KEPT_WHOLE_NOTE,
  eligibilityOf,
  eligibilityWhere,
  linePaid,
  paidLineWhere,
  SEAT_DECIDES_WHERE,
  replacementOverFromOf,
} from './commission-engine.js';

const ready: CommissionInput = {
  status: 'DUE',
  dueOn: '2026-12-03',
  replacementEndsOn: null,
  seatEligibleOn: null,
  clientPaidRequired: true,
  clientPaid: true,
  liabilityOpen: false,
};

describe('eligibilityOf payout conditions (T-1004)', () => {
  it('waits for the minimum days in seat', () => {
    const seat = { ...ready, seatEligibleOn: '2027-01-10' };
    expect(eligibilityOf(seat, '2027-01-09').eligibility).toBe('NOT_YET_DUE');
    expect(eligibilityOf(seat, '2027-01-10').eligibility).toBe('ELIGIBLE');
  });

  it('does not wait for the client invoice when the agreement says so', () => {
    const unpaid = { ...ready, clientPaid: false };
    expect(eligibilityOf(unpaid, '2027-01-10').eligibility).toBe('BLOCKED');
    expect(
      eligibilityOf({ ...unpaid, clientPaidRequired: false }, '2027-01-10')
        .eligibility,
    ).toBe('ELIGIBLE');
  });
});

describe('eligibilityOf', () => {
  it('is not yet due before the due day', () => {
    expect(eligibilityOf(ready, '2026-12-02')).toEqual({
      eligibility: 'NOT_YET_DUE',
      blockedBy: [],
    });
  });

  it('is eligible on the due day when the client has paid and nothing is open', () => {
    expect(eligibilityOf(ready, '2026-12-03').eligibility).toBe('ELIGIBLE');
    expect(eligibilityOf(ready, '2027-03-01').eligibility).toBe('ELIGIBLE');
  });

  it('is blocked, with the reason, when the client has not paid', () => {
    expect(
      eligibilityOf({ ...ready, clientPaid: false }, '2026-12-03'),
    ).toEqual({ eligibility: 'BLOCKED', blockedBy: ['CLIENT_NOT_PAID'] });
  });

  it('is blocked while a replacement liability is undecided, and names both reasons', () => {
    expect(
      eligibilityOf({ ...ready, liabilityOpen: true }, '2026-12-03'),
    ).toEqual({ eligibility: 'BLOCKED', blockedBy: ['LIABILITY_OPEN'] });
    expect(
      eligibilityOf(
        { ...ready, clientPaid: false, liabilityOpen: true },
        '2026-12-03',
      ).blockedBy,
    ).toEqual(['CLIENT_NOT_PAID', 'LIABILITY_OPEN']);
  });

  it('waits for the end of the replacement period even when the due day has passed', () => {
    const guarded = { ...ready, replacementEndsOn: '2027-02-01' };
    expect(eligibilityOf(guarded, '2027-01-31').eligibility).toBe(
      'NOT_YET_DUE',
    );
    // The end day is inside the period (T-2439, D-22439): due from the day after.
    expect(eligibilityOf(guarded, '2027-02-01').eligibility).toBe(
      'NOT_YET_DUE',
    );
    expect(eligibilityOf(guarded, '2027-02-02').eligibility).toBe('ELIGIBLE');
  });

  it('keeps the time rule ahead of the blockers', () => {
    expect(
      eligibilityOf(
        { ...ready, clientPaid: false, liabilityOpen: true },
        '2026-12-02',
      ),
    ).toEqual({ eligibility: 'NOT_YET_DUE', blockedBy: [] });
  });

  it('is settled once paid and cancelled once cancelled, whatever else is set', () => {
    const unpaid = { ...ready, clientPaid: false, liabilityOpen: true };
    expect(
      eligibilityOf({ ...unpaid, status: 'PAID' }, '2026-12-10').eligibility,
    ).toBe('SETTLED');
    expect(
      eligibilityOf({ ...unpaid, status: 'CANCELLED' }, '2026-12-10')
        .eligibility,
    ).toBe('CANCELLED');
  });
});

describe('eligibilityWhere', () => {
  const fields = {} as Prisma.InvoiceFieldRefs;

  it('matches settled and cancelled by status', () => {
    expect(eligibilityWhere('SETTLED', '2026-12-03', fields, [])).toEqual({
      status: 'PAID',
    });
    expect(eligibilityWhere('CANCELLED', '2026-12-03', fields, [])).toEqual({
      status: 'CANCELLED',
    });
  });

  it('counts the replacement period over only after its end day (lt today, T-2439, D-22439)', () => {
    const day = new Date('2027-02-01T00:00:00.000Z');
    const period = {
      OR: [{ replacementEndsOn: null }, { replacementEndsOn: { lt: day } }],
    };
    const eligible = eligibilityWhere('ELIGIBLE', '2027-02-01', fields, []);
    expect(JSON.stringify(eligible)).toContain(JSON.stringify(period));
    expect(eligibilityWhere('NOT_YET_DUE', '2027-02-01', fields, [])).toEqual({
      status: 'DUE',
      NOT: {
        dueOn: { lte: day },
        AND: [
          period,
          { OR: [{ seatEligibleOn: null }, { seatEligibleOn: { lte: day } }] },
        ],
      },
    });
  });

  it('only ever selects DUE payouts for the three open states', () => {
    for (const state of ['ELIGIBLE', 'NOT_YET_DUE', 'BLOCKED'] as const) {
      expect(eligibilityWhere(state, '2026-12-03', fields, [])).toMatchObject({
        status: 'DUE',
      });
    }
  });
});

describe('a payout whose client owes nothing for the seat (T-2545, D-22545)', () => {
  const fields = {} as Prisma.InvoiceFieldRefs;
  const SETTLED = [
    { liabilities: { some: { status: 'APPROVED' } } },
    { events: { some: { note: DROP_RULE_KEPT_WHOLE_NOTE } } },
  ];

  it('needs a settled drop (an approved liability, or a rule that took nothing off, T-2546) and no billable joining anywhere on the seat', () => {
    expect(clientOwesNothingWhere(1)).toEqual({
      OR: SETTLED,
      joining: { NOT: anyOfSeatWhere(BILLABLE_JOINING, 1) },
    });
    expect(clientOwesNothingWhere(1, 2).joining).toEqual({
      NOT: anyOfSeatWhere(BILLABLE_JOINING, 1, 2),
    });
  });

  it('is released by id among the payouts whose seat decides, and the other terms stay', () => {
    const where = eligibilityWhere('ELIGIBLE', '2027-01-10', fields, ['p-1']);
    const [time, client, liability] = where.AND as [
      object,
      { OR: object[] },
      object,
    ];
    expect(client.OR).toEqual([
      { needsClientPaid: false },
      { id: { in: ['p-1'] } },
      {
        joining: lineOfJoiningWhere(paidLineWhere('2027-01-10', fields)),
        NOT: SEAT_DECIDES_WHERE,
      },
    ]);
    expect(time).toHaveProperty('dueOn');
    expect(liability).toEqual({
      NOT: { liabilities: { some: { status: 'PROPOSED' } } },
    });
    // BLOCKED is the same term turned round.
    const blocked = eligibilityWhere('BLOCKED', '2027-01-10', fields, ['p-1']);
    expect((blocked.AND as { OR?: object[] }[])[1].OR?.[0]).toEqual({
      NOT: client,
    });
  });

  it('leaves to the seat a replaced joining, a replacement, a settled drop and a credit note that can end its line', () => {
    expect(SEAT_DECIDES_WHERE).toEqual({
      status: 'DUE',
      needsClientPaid: true,
      OR: [
        { OR: SETTLED },
        { joining: { replacementCases: { some: { status: 'FULFILLED' } } } },
        { joining: { replacementFor: { status: 'FULFILLED' } } },
        {
          joining: lineOfJoiningWhere({
            archivedAt: null,
            invoice: {
              creditDebitNotes: {
                some: {
                  kind: 'CREDIT',
                  reason: { in: ['REPLACEMENT', 'CANCELLATION'] },
                },
              },
            },
          }),
        },
      ],
    });
  });

  it('still waits for the due day and an open liability on the row', () => {
    const waived = { ...ready, clientPaidRequired: false, clientPaid: false };
    expect(eligibilityOf(waived, '2026-12-02').eligibility).toBe('NOT_YET_DUE');
    expect(
      eligibilityOf({ ...waived, liabilityOpen: true }, '2026-12-03').blockedBy,
    ).toEqual(['LIABILITY_OPEN']);
    expect(eligibilityOf(waived, '2026-12-03').eligibility).toBe('ELIGIBLE');
  });
});

describe('linePaid', () => {
  const invoice = {
    status: 'ISSUED',
    totalPaise: 100,
    settledPaise: 100,
    offsetPaise: 0,
  };
  it.each([
    [{}, true],
    [{ settledPaise: 99 }, false],
    [{ offsetPaise: 99 }, true],
    [{ offsetPaise: 100 }, false],
    [{ status: 'VOID' }, false],
  ])('%j gives %s', (over, paid) => {
    expect(linePaid({ invoice: { ...invoice, ...over } })).toBe(paid);
  });
});

describe('approvalOf', () => {
  const open = {
    status: 'DUE',
    eligible: false,
    approved: false,
    held: false,
  } as const;

  it('is pending until the commission is eligible, then eligible', () => {
    expect(approvalOf(open, '2026-12-02')).toBe('PENDING');
    expect(approvalOf({ ...open, eligible: true }, '2026-12-03')).toBe(
      'ELIGIBLE',
    );
  });

  it('is approved once approved, held once held', () => {
    expect(approvalOf({ ...open, approved: true }, '2026-12-03')).toBe(
      'APPROVED',
    );
    expect(approvalOf({ ...open, held: true }, '2026-12-03')).toBe('HELD');
    expect(approvalOf({ ...open, held: true }, '2026-11-01')).toBe('HELD');
  });

  it('is paid or cancelled by status whatever else is set', () => {
    expect(
      approvalOf({ ...open, status: 'PAID', approved: true }, '2026-12-03'),
    ).toBe('PAID');
    expect(
      approvalOf({ ...open, status: 'CANCELLED', held: true }, '2026-12-03'),
    ).toBe('CANCELLED');
  });
});

describe('approvalWhere', () => {
  const fields = {} as Prisma.InvoiceFieldRefs;

  it('splits the open DUE payouts by the commission eligibility', () => {
    const eligible = eligibilityWhere('ELIGIBLE', '2026-12-03', fields, []);
    expect(approvalWhere('PENDING', '2026-12-03', fields, [])).toEqual({
      status: 'DUE',
      approvedAt: null,
      heldAt: null,
      NOT: eligible,
    });
    expect(approvalWhere('ELIGIBLE', '2026-12-03', fields, [])).toEqual({
      status: 'DUE',
      approvedAt: null,
      heldAt: null,
      ...eligible,
    });
  });

  it('matches approved, held, paid and cancelled', () => {
    expect(approvalWhere('APPROVED', '2026-12-03', fields, [])).toEqual({
      status: 'DUE',
      approvedAt: { not: null },
    });
    expect(approvalWhere('HELD', '2026-12-03', fields, [])).toEqual({
      status: 'DUE',
      heldAt: { not: null },
    });
    expect(approvalWhere('PAID', '2026-12-03', fields, [])).toEqual({
      status: 'PAID',
    });
    expect(approvalWhere('CANCELLED', '2026-12-03', fields, [])).toEqual({
      status: 'CANCELLED',
    });
  });
});

describe('replacementOverFromOf (T-2439, D-22439)', () => {
  it('is null when no replacement period is agreed', () => {
    expect(replacementOverFromOf(null)).toBeNull();
  });

  it('is the day after the end day, across a month and a year end', () => {
    expect(replacementOverFromOf('2027-02-01')).toBe('2027-02-02');
    expect(replacementOverFromOf('2027-01-31')).toBe('2027-02-01');
    expect(replacementOverFromOf('2026-12-31')).toBe('2027-01-01');
  });

  it('is the first day eligibilityOf stops holding the payout back: day before, end day, day after', () => {
    const guarded = { ...ready, replacementEndsOn: '2027-02-01' };
    const from = replacementOverFromOf(guarded.replacementEndsOn);
    expect(from).toBe('2027-02-02');
    expect(eligibilityOf(guarded, '2027-01-31').eligibility).toBe(
      'NOT_YET_DUE',
    );
    expect(eligibilityOf(guarded, '2027-02-01').eligibility).toBe(
      'NOT_YET_DUE',
    );
    expect(eligibilityOf(guarded, from as string).eligibility).toBe('ELIGIBLE');
  });
});
