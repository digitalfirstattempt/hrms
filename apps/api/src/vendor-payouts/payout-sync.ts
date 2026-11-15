import { BadRequestException, ConflictException } from '@nestjs/common';
import type { Stage } from '@fa/shared';
import { JOINED_JOINING } from '../common/joined-joining.js';
import {
  addDays,
  daysBetween,
  fromDbDate,
  indiaDay,
  sentenceDay,
  toDbDate,
} from '../common/date-only.js';
import type { Prisma } from '../generated/prisma/client.js';
import {
  effectiveTerms,
  LIVE_AGREEMENTS_SELECT,
} from '../vendors/commercial-terms.js';
import { payoutAmountPaise, payoutDueOn } from './payout-amount.js';

/** Why a payout is cancelled when its candidate is moved out of Joined (kept on the row and in the audit log). */
export const LEFT_JOINED_REASON = 'The candidate was moved out of Joined.';

/** Why a payout is held when its candidate is dropped (T-1720, FLOW-048); the replacement joining or a return to Joined lifts it. */
export const DROP_HOLD_REASON =
  'The candidate was dropped. The payout is held until a replacement joins.';

/** Why the own payout of a replacement is cancelled when the dropped placement's held payout is restored (T-1747, FLOW-048). */
export const REPLACEMENT_SEAT_REASON =
  'This joining replaces a dropped candidate whose held payout was restored, so the seat is paid once, on the original payout.';

export const PAYOUT_CHANGED =
  'This vendor payout was just changed by someone else. Refresh and try again.';

type StageMove = {
  submissionId: string;
  from: Stage;
  to: Stage;
  /** The person who moved the candidate; the audit row's `byId`. */
  userId: string;
};

/**
 * The vendor payout side of a stage move (T-702, D-100), called by `SubmissionsService.move` in the
 * move's own transaction, after the move itself succeeded. Moving a vendor's candidate to Joined
 * raises its payout; moving it out of Joined cancels the payout that is still due. A refusal throws,
 * so the move rolls back with it. Any other move, and any candidate no vendor sent, does nothing.
 */
export async function syncVendorPayout(
  tx: Prisma.TransactionClient,
  move: StageMove,
): Promise<void> {
  if (move.to === 'JOINED' && move.from !== 'JOINED') {
    await raisePayout(tx, move);
  } else if (move.from === 'JOINED' && move.to !== 'JOINED') {
    if (move.to === 'DROPPED') {
      await holdDuePayout(tx, move);
      await flagDropInPeriod(tx, move);
    } else {
      await cancelDuePayout(tx, move);
    }
  }
  if (move.to === 'JOINED' && move.from === 'DROPPED') {
    // Back at Joined: the earlier drop no longer stands (T-1081, D-926), nor the hold it put on the payout (T-1720).
    await releaseDropHold(tx, { submissionId: move.submissionId }, move.userId);
    await tx.vendorPayout.updateMany({
      where: {
        joining: { submissionId: move.submissionId },
        droppedInPeriodOn: { not: null },
      },
      data: { droppedInPeriodOn: null },
    });
  }
}

/**
 * Stamps the payout of a candidate moved to Dropped inside its replacement period (T-1081, D-926): the day is today's India
 * day, which must fall before the stored period end. A payout the move cancelled, one the move held (nothing paid), one with
 * no period and one dropped after the period are not stamped. The stamp with no liability on the payout is the "Liability to record" flag.
 */
async function flagDropInPeriod(
  tx: Prisma.TransactionClient,
  move: StageMove,
  now: Date = new Date(),
): Promise<void> {
  const today = indiaDay(now);
  await tx.vendorPayout.updateMany({
    where: {
      joining: { submissionId: move.submissionId },
      status: { not: 'CANCELLED' },
      // Only money already paid out can be owed back; an unpaid payout is held by the drop (T-1720), not flagged.
      paidPaise: { gt: 0 },
      replacementEndsOn: { gt: toDbDate(today) },
    },
    data: { droppedInPeriodOn: toDbDate(today) },
  });
}

/**
 * Raises the payout of a vendor's candidate who reached Joined with a joining row: copies the
 * vendor's terms and the joining's CTC onto a `vendor_payouts` row, works out the amount and the
 * due day, and writes the CREATED audit row. Nothing is raised when no vendor sent the candidate,
 * the vendor has no terms, or a live payout already exists for the joining (a paid one stays when
 * a candidate is moved back to Joined). A percent payout with no CTC is a 400 naming the candidate.
 */
async function raisePayout(
  tx: Prisma.TransactionClient,
  move: StageMove,
): Promise<void> {
  const joining = await tx.joining.findFirst({
    where: { AND: [{ submissionId: move.submissionId }, JOINED_JOINING] },
    select: {
      id: true,
      joiningDate: true,
      annualCtcPaise: true,
      submission: {
        select: {
          candidate: {
            select: {
              name: true,
              vendor: {
                select: {
                  id: true,
                  name: true,
                  payoutKind: true,
                  payoutBasisPoints: true,
                  payoutFlatPaise: true,
                  payoutDays: true,
                  replacementDays: true,
                },
              },
            },
          },
        },
      },
    },
  });
  const candidate = joining?.submission.candidate;
  const vendor = candidate?.vendor;
  if (!joining || !candidate || !vendor) return;
  // Lock the vendor row, then read the live versions, so a void (which locks the same row and counts payouts) cannot
  // land between choosing a version and inserting the payout under it (T-847, D-331).
  await tx.$queryRaw`SELECT "id" FROM "vendors" WHERE "id" = ${vendor.id} FOR UPDATE`;
  const versions = await tx.vendorCommercialAgreement.findMany({
    where: { vendorId: vendor.id, ...LIVE_AGREEMENTS_SELECT.where },
    select: LIVE_AGREEMENTS_SELECT.select,
  });
  // The terms in force on the joining day: a commercial agreement version, else the vendor's standard terms (T-847, D-330).
  const terms = effectiveTerms(
    vendor,
    versions,
    fromDbDate(joining.joiningDate),
  );
  if (terms.payoutKind === null) return;
  const {
    payoutKind: kind,
    payoutBasisPoints,
    payoutFlatPaise,
    payoutDays,
  } = terms;
  if (payoutDays === null) {
    // CHECK vendors_payout_terms and vendor_commercial_agreements_terms keep the columns together.
    throw new Error(`Vendor ${vendor.id} has a payout kind and no days.`);
  }
  const live = await tx.vendorPayout.findFirst({
    where: { joiningId: joining.id, status: { not: 'CANCELLED' } },
    select: { id: true },
  });
  if (live) return;
  // A joining already linked as the replacement of a dropped placement whose payout stands raises none (T-1747).
  const covered = await tx.vendorPayout.findFirst({
    where: {
      status: { not: 'CANCELLED' },
      joining: {
        replacementCases: {
          some: { replacementJoiningId: joining.id, status: 'FULFILLED' },
        },
      },
    },
    select: { id: true },
  });
  if (covered) return;
  const amountPaise = payoutAmountPaise(
    { kind, basisPoints: payoutBasisPoints, flatPaise: payoutFlatPaise },
    joining.annualCtcPaise,
  );
  if (amountPaise === null) {
    throw new BadRequestException(
      `Enter ${candidate.name}'s offered CTC on the joining first: ${vendor.name} is paid a percentage of CTC, so the payout cannot be worked out without it.`,
    );
  }
  await tx.vendorPayout.create({
    data: {
      vendorId: vendor.id,
      joiningId: joining.id,
      agreementId: terms.agreementId,
      kind,
      basisPoints: payoutBasisPoints,
      flatPaise: payoutFlatPaise,
      ctcPaise: joining.annualCtcPaise,
      amountPaise,
      dueOn: new Date(
        `${payoutDueOn(fromDbDate(joining.joiningDate), payoutDays)}T00:00:00.000Z`,
      ),
      // The period the terms in force guard the placement for (T-995, D-390); none agreed means none.
      replacementEndsOn:
        terms.replacementDays === null
          ? null
          : toDbDate(
              addDays(fromDbDate(joining.joiningDate), terms.replacementDays),
            ),
      // The conditions of the terms in force (T-1004, D-970), copied so a later version never moves them.
      needsClientPaid: terms.requireClientPaid,
      seatEligibleOn:
        terms.minSeatDays === null
          ? null
          : toDbDate(
              addDays(fromDbDate(joining.joiningDate), terms.minSeatDays),
            ),
      events: {
        create: {
          kind: 'CREATED',
          fromStatus: null,
          toStatus: 'DUE',
          byId: move.userId,
        },
      },
    },
    select: { id: true },
  });
}

/**
 * Holds the payout of a dropped candidate's joining instead of cancelling it (T-1720, Excel FLOW-048): a `DUE` payout with
 * nothing paid gets a hold (the T-850 hold, so it cannot be approved or paid) and one HELD audit row. A payout already on
 * hold keeps its own hold and reason. A paid or part-paid payout is left as it is, like a cancel (D-100, D-255).
 */
async function holdDuePayout(
  tx: Prisma.TransactionClient,
  move: StageMove,
): Promise<void> {
  const payout = await tx.vendorPayout.findFirst({
    where: {
      joining: { submissionId: move.submissionId },
      status: 'DUE',
      paidPaise: 0,
      heldAt: null,
    },
    select: { id: true },
  });
  if (!payout) return;
  const { count } = await tx.vendorPayout.updateMany({
    where: { id: payout.id, status: 'DUE', paidPaise: 0, heldAt: null },
    data: {
      approvedAt: null,
      approvedById: null,
      heldAt: new Date(),
      heldById: move.userId,
      holdReason: DROP_HOLD_REASON,
    },
  });
  if (count === 0) throw new ConflictException(PAYOUT_CHANGED);
  await tx.vendorPayoutEvent.create({
    data: {
      payoutId: payout.id,
      kind: 'HELD',
      fromStatus: 'DUE',
      toStatus: 'DUE',
      note: DROP_HOLD_REASON,
      byId: move.userId,
    },
  });
}

/**
 * Lifts the hold a drop put on the payout (T-1720): the replacement joining was linked, or the candidate is back at Joined.
 * The row is the original one, so it is paid under the terms it was raised on. Only a hold with the drop's reason is lifted;
 * a manager's own hold stays. `where` names the payout's joining by id or by submission.
 */
export async function releaseDropHold(
  tx: Prisma.TransactionClient,
  where: { joiningId: string } | { submissionId: string },
  userId: string,
): Promise<number> {
  const joining =
    'joiningId' in where
      ? { id: where.joiningId }
      : { submissionId: where.submissionId };
  const held = await tx.vendorPayout.findMany({
    where: {
      joining,
      status: 'DUE',
      heldAt: { not: null },
      holdReason: DROP_HOLD_REASON,
    },
    select: { id: true },
  });
  let lifted = 0;
  for (const { id } of held) {
    const { count } = await tx.vendorPayout.updateMany({
      where: { id, status: 'DUE', holdReason: DROP_HOLD_REASON },
      data: { heldAt: null, heldById: null, holdReason: null },
    });
    if (count === 0) continue;
    lifted += 1;
    await tx.vendorPayoutEvent.create({
      data: {
        payoutId: id,
        kind: 'RELEASED',
        fromStatus: 'DUE',
        toStatus: 'DUE',
        note: 'A replacement joined, or the candidate is back at Joined, so the hold is lifted.',
        byId: userId,
      },
    });
  }
  return lifted;
}

/**
 * Cancels the own payout of a replacement joining that takes a seat whose held payout was just restored (T-1747, Excel
 * FLOW-048: the replacement join "restores eligibility under original terms", so the seat is paid once, on the original
 * row). A payout with anything paid stays, like every cancel (D-100). Returns how many were cancelled.
 */
export async function cancelReplacementPayout(
  tx: Prisma.TransactionClient,
  replacementJoiningId: string,
  userId: string,
): Promise<number> {
  const own = await tx.vendorPayout.findMany({
    where: { joiningId: replacementJoiningId, status: 'DUE', paidPaise: 0 },
    select: { id: true },
  });
  let cancelled = 0;
  for (const { id } of own) {
    const { count } = await tx.vendorPayout.updateMany({
      where: { id, status: 'DUE', paidPaise: 0 },
      data: { status: 'CANCELLED', cancelledReason: REPLACEMENT_SEAT_REASON },
    });
    if (count === 0) continue;
    cancelled += 1;
    await tx.vendorPayoutEvent.create({
      data: {
        payoutId: id,
        kind: 'CANCELLED',
        fromStatus: 'DUE',
        toStatus: 'CANCELLED',
        note: REPLACEMENT_SEAT_REASON,
        byId: userId,
      },
    });
  }
  return cancelled;
}

/**
 * Cancels the payout of this submission's joining that is still `DUE`, with the reason and one
 * CANCELLED audit row. A paid payout stays paid and so does one with a part payment (recovery happens
 * outside the system, D-100, D-255). The guarded update (`status DUE`, nothing paid) makes a payout that was paid in the meantime a 409, never a
 * cancelled payout that carries a payment.
 */
async function cancelDuePayout(
  tx: Prisma.TransactionClient,
  move: StageMove,
): Promise<void> {
  const payout = await tx.vendorPayout.findFirst({
    where: {
      joining: { submissionId: move.submissionId },
      status: 'DUE',
      paidPaise: 0,
    },
    select: { id: true },
  });
  if (!payout) return;
  const { count } = await tx.vendorPayout.updateMany({
    where: { id: payout.id, status: 'DUE', paidPaise: 0 },
    data: { status: 'CANCELLED', cancelledReason: LEFT_JOINED_REASON },
  });
  if (count === 0) throw new ConflictException(PAYOUT_CHANGED);
  await tx.vendorPayoutEvent.create({
    data: {
      payoutId: payout.id,
      kind: 'CANCELLED',
      fromStatus: 'DUE',
      toStatus: 'CANCELLED',
      note: LEFT_JOINED_REASON,
      byId: move.userId,
    },
  });
}

type JoiningMove = {
  joiningId: string;
  /** The joining date before and after the move, `YYYY-MM-DD`. */
  from: string;
  to: string;
  /** The person who moved the joining date; the audit row's `byId`. */
  userId: string;
};

/**
 * The vendor payout side of a moved joining date (T-764, D-100), called by `JoiningsService.update`
 * in the move's own transaction. The payout of this joining that is still `DUE` keeps the days it
 * was raised under: `dueOn` was set once to joining date + the vendor's `payoutDays`, so it moves by
 * exactly as many days as the joining did (no snapshot of the days is needed). One DUE_MOVED event
 * keeps the old and new due day. A paid or cancelled payout does not move. The guarded update
 * (`status DUE` and the due day read) makes a payout paid or moved in the meantime a 409, which
 * rolls the joining move back with it.
 */
export async function moveDuePayout(
  tx: Prisma.TransactionClient,
  move: JoiningMove,
): Promise<void> {
  // A payout past DUE keeps its due day, but its replacement period is still counted from the joining date, so the stored end
  // moves with the joining (T-1211): the liability's period length and pro-rata amount never change with an edit.
  const settled = await tx.vendorPayout.findMany({
    where: {
      joiningId: move.joiningId,
      status: { notIn: ['DUE', 'CANCELLED'] },
      replacementEndsOn: { not: null },
    },
    select: { id: true, replacementEndsOn: true },
  });
  for (const row of settled) {
    await tx.vendorPayout.update({
      where: { id: row.id },
      data: {
        replacementEndsOn: toDbDate(
          addDays(
            fromDbDate(row.replacementEndsOn as Date),
            daysBetween(move.from, move.to),
          ),
        ),
      },
    });
  }
  const payout = await tx.vendorPayout.findFirst({
    where: { joiningId: move.joiningId, status: 'DUE' },
    select: {
      id: true,
      dueOn: true,
      replacementEndsOn: true,
      seatEligibleOn: true,
    },
  });
  if (!payout) return;
  const fromDue = fromDbDate(payout.dueOn);
  const toDue = addDays(fromDue, daysBetween(move.from, move.to));
  const { count } = await tx.vendorPayout.updateMany({
    where: { id: payout.id, status: 'DUE', dueOn: payout.dueOn },
    data: {
      dueOn: toDbDate(toDue),
      // The replacement period is counted from the joining date, so it moves by the same days (T-995, D-390).
      replacementEndsOn: payout.replacementEndsOn
        ? toDbDate(
            addDays(
              fromDbDate(payout.replacementEndsOn),
              daysBetween(move.from, move.to),
            ),
          )
        : null,
      // Days in seat count from the joining date too (T-1004, D-970).
      seatEligibleOn: payout.seatEligibleOn
        ? toDbDate(
            addDays(
              fromDbDate(payout.seatEligibleOn),
              daysBetween(move.from, move.to),
            ),
          )
        : null,
    },
  });
  if (count === 0) throw new ConflictException(PAYOUT_CHANGED);
  await tx.vendorPayoutEvent.create({
    data: {
      payoutId: payout.id,
      kind: 'DUE_MOVED',
      fromStatus: 'DUE',
      toStatus: 'DUE',
      note: `The joining date moved, so the due day moved from ${sentenceDay(fromDue)} to ${sentenceDay(toDue)}.`,
      byId: move.userId,
    },
    select: { id: true },
  });
}
