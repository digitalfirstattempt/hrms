import { BadRequestException, ConflictException } from '@nestjs/common';
import {
  liabilityAmountPaise,
  MAX_PAYOUT_PAISE,
  type PayoutTermKind,
  type Stage,
  type VendorLiabilityRule,
  type VendorPayoutKind,
  type VendorPayoutStatus,
} from '@fa/shared';
import { JOINED_JOINING } from '../common/joined-joining.js';
import { owedSeatLine, seatLines } from '../common/seat-invoice-line.js';
import { earlierSeatJoinings, walkSeat } from '../common/seat-chain.js';
import {
  addDays,
  daysBetween,
  fromDbDate,
  indiaDay,
  sentenceDay,
  toDbDate,
} from '../common/date-only.js';
import {
  replacementOpenWhere,
  replacementPeriodEnd,
} from '../common/replacement-period.js';
import type { Prisma } from '../generated/prisma/client.js';
import { BILLABLE_JOINING } from '../invoices/billable-page.js';
import { DROP_DAY_OUTSIDE_NOTE } from '../incentives/incentive-sync.js';
import { formatRupees } from '../payments/rupees.js';
import {
  effectiveTerms,
  LIVE_AGREEMENTS_SELECT,
} from '../vendors/commercial-terms.js';
import {
  DROP_RULE_KEPT_WHOLE_NOTE,
  KEPT_WHOLE_EVENTS,
} from './commission-engine.js';
import { payoutAmountPaise, payoutDueOn } from './payout-amount.js';
import { payoutOwnDay } from './payout-earnings.js';
import { openClawbackPaise } from './payout-clawback-offset.js';
import { vendorPayoutCode } from './payout-liability.js';
import { creditedSeatLines } from './payout-seat-facts.js';
import { paidInFullData } from './payout-settled.js';
import {
  jdTermAmountPaise,
  jdTermFor,
  replacementDaysFor,
  slabJoiningsInMonth,
  slabMonthWhere,
} from './jd-payout-term.js';
import {
  notifyVendorJoined,
  notifyVendorPayoutChange,
} from './vendor-joined-notices.js';

/** Why a payout is cancelled when its candidate is moved out of Joined (kept on the row and in the audit log). */
export const LEFT_JOINED_REASON = 'The candidate was moved out of Joined.';

/** Why a payout is held when its candidate is dropped (T-1720, FLOW-048); the replacement joining or a return to Joined lifts it. */
export const DROP_HOLD_REASON =
  'The candidate was dropped. The payout is held until a replacement joins.';

/**
 * The note of a liability the client's drop payout rule proposed at the drop (T-2367, D-22367). It marks the row as the
 * rule's: a replacement joining (or a return to Joined) before approval rejects it, and its approval lifts the drop hold.
 */
export const DROP_RULE_NOTE =
  "Proposed by the client's drop payout rule when the candidate dropped inside the replacement period.";

/**
 * The same, on the payout of an earlier candidate of the seat (T-2546, D-22546): the seat's money stands there, and the
 * candidate who replaced them dropped. The liability's days are those of the one who dropped.
 */
export const SEAT_DROP_RULE_NOTE =
  "Proposed by the client's drop payout rule when the replacement for this candidate dropped inside their own replacement period. The days are the replacement's.";

/** The notes that mark a liability as the drop rule's. */
export const DROP_RULE_NOTES = [DROP_RULE_NOTE, SEAT_DROP_RULE_NOTE] as const;

/** Why a waiting drop-rule liability is rejected when the drop hold is lifted (T-2367, D-22367). */
export const DROP_RULE_REJECTED_NOTE =
  'A replacement joined, or the candidate is back at Joined, so the payout is restored and the drop rule does not apply.';

/** Why an approved liability of an earlier drop ends when the person is back at Joined (T-2545b, D-22551). */
export const DROP_UNDONE_NOTE =
  'The candidate is back at Joined, so nothing is owed back for the earlier drop and this liability no longer applies.';

/**
 * Why a payout goes up again then (the vendor reads it, so it names nobody). Such an adjustment only takes back what a
 * liability wrote, so like the liability's own it is left out of what the payout is worth (`seatMoney`, `recordLiability`).
 */
export const DROP_UNDONE_REASON =
  'The candidate for this position is back, so what was taken back for the earlier drop is paid again.';

/** Why the own payout of a replacement is cancelled when the dropped placement's payout stands (T-1747, FLOW-048). */
export const REPLACEMENT_SEAT_REASON =
  'This joining replaces a dropped candidate whose payout stands, so the seat is paid once, on the original payout.';

/** What an approved liability writes on the payout it holds back (T-851). */
export const HELD_BACK_REASON = 'Replacement liability';

/** Why the payout is cancelled when an approved liability leaves nothing of it. */
export const HELD_BACK_WHOLE_REASON = `${HELD_BACK_REASON}: nothing is left to pay.`;

/**
 * Why a replacement's payout is less than its terms (T-2545, D-22545): an earlier candidate of the seat keeps part of its
 * own payout after an approved Pro rata liability, and one seat pays one full amount. The vendor reads it on its statement,
 * and the two candidates may be from two vendors, so it names nobody.
 */
export const SEAT_SHARE_REASON =
  'An earlier candidate of this position keeps part of the payout, so this payout is the rest of one full amount.';

/** Why a replacement gets no payout at all when what the earlier candidate keeps is the full amount or more (T-2545). */
export const SEAT_NOTHING_LEFT_REASON =
  'An earlier candidate of this position keeps the full amount, so nothing is left to pay for this joining.';

/**
 * Why an earlier candidate's payout is less than it was when its replacement is linked (T-2545): the replacement's own
 * payout was already paid, and one seat pays one full amount. The vendor reads it, so it names nobody.
 */
export const SEAT_PAID_REASON =
  'A replacement for this position was already paid, so this payout is the rest of one full amount.';

/** Why an earlier candidate's unpaid payout is cancelled when the paid replacement leaves nothing of it (T-2545). */
export const SEAT_PAID_OUT_REASON =
  'A replacement for this position was already paid, so nothing is left to pay for this joining.';

/** The adjustments that bring a payout down to its part of the seat's one full amount (T-2545). */
const SEAT_REASONS = [SEAT_SHARE_REASON, SEAT_PAID_REASON];

/** Why a closure-slab payout of the job is topped up when a later joining of its month reaches a higher tier (T-2155, D-22155). */
export const SLAB_TIER_REASON =
  "This month's joinings on the job reached a higher closure slab tier, so every joining of the month is paid at it.";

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
    // What an approved liability of their earlier drop took is given back first, so the payout that pays the seat stands again.
    await undoSettledDrops(
      tx,
      { submissionId: move.submissionId },
      move.userId,
      { byHand: true },
    );
    await raisePayout(tx, move);
  } else if (move.from === 'JOINED' && move.to !== 'JOINED') {
    if (move.to === 'DROPPED') {
      // The hold is not decided here: it follows the replacement case (`onDropAfterJoining` calls `holdDroppedPayout`
      // only when a case is open for the drop), so a hold always has a case that can lift it.
      const dropDay = await dropDayOf(tx, move.submissionId);
      await flagDropInPeriod(tx, move.submissionId, dropDay);
    } else {
      await cancelDuePayout(tx, move);
    }
  }
  if (move.to === 'JOINED' && move.from !== 'JOINED') {
    // At Joined, straight from Dropped or back through the earlier stages (T-2546, T-2547): an earlier drop no longer
    // stands (T-1081, D-926), nor the hold it put on the payout (T-1720). A first joining has neither.
    await releaseDropHold(tx, { submissionId: move.submissionId }, move.userId);
    await tx.vendorPayout.updateMany({
      where: {
        joining: { submissionId: move.submissionId },
        droppedInPeriodOn: { not: null },
      },
      data: { droppedInPeriodOn: null },
    });
    await returnSeatShare(tx, { submissionId: move.submissionId }, move.userId);
  }
}

/**
 * The drop day of a move to Dropped: the joining's `droppedOn`, which `moveStage` has just written in the same
 * transaction (the day the mover gave, so a backdated drop keeps its own day), else today's India day.
 */
async function dropDayOf(
  tx: Prisma.TransactionClient,
  submissionId: string,
  now: Date = new Date(),
): Promise<string> {
  const joining = await tx.joining.findUnique({
    where: { submissionId },
    select: { droppedOn: true },
  });
  return joining?.droppedOn ? fromDbDate(joining.droppedOn) : indiaDay(now);
}

/**
 * Stamps the payout of a candidate moved to Dropped inside its replacement period (T-1081, D-926): the day is the move's
 * drop day (`dropDayOf`), which must fall inside the stored period (on or before its end day, `replacementOpenWhere`,
 * T-2439, D-22439). A payout the move cancelled, one the move held (nothing paid), one with no period and one dropped
 * after the period are not stamped. The stamp with no liability on the payout is the "Liability to record" flag.
 */
async function flagDropInPeriod(
  tx: Prisma.TransactionClient,
  submissionId: string,
  dropDay: string,
): Promise<void> {
  await tx.vendorPayout.updateMany({
    where: {
      joining: { submissionId },
      status: { not: 'CANCELLED' },
      // Only money already paid out can be owed back; an unpaid payout is held by the drop (T-1720), not flagged.
      paidPaise: { gt: 0 },
      replacementEndsOn: replacementOpenWhere(toDbDate(dropDay)),
    },
    data: { droppedInPeriodOn: toDbDate(dropDay) },
  });
}

/**
 * Recomputes the "Liability to record" stamp of a joining's payouts after its drop day was corrected, or its joining date
 * (so its stored period) moved (the payout audit): every stamp is cleared, then a payout not cancelled with money paid
 * whose stored period holds the new drop day (`replacementOpenWhere`, the end day inside) is stamped with that day, the
 * same test `flagDropInPeriod` applies at the move.
 */
export async function reflagDropInPeriod(
  tx: Prisma.TransactionClient,
  joiningId: string,
  dropDay: string,
): Promise<void> {
  await tx.vendorPayout.updateMany({
    where: { joiningId, droppedInPeriodOn: { not: null } },
    data: { droppedInPeriodOn: null },
  });
  await tx.vendorPayout.updateMany({
    where: {
      joiningId,
      status: { not: 'CANCELLED' },
      paidPaise: { gt: 0 },
      replacementEndsOn: replacementOpenWhere(toDbDate(dropDay)),
    },
    data: { droppedInPeriodOn: toDbDate(dropDay) },
  });
}

/**
 * Raises the payout of a vendor's candidate who reached Joined with a joining row: copies the
 * vendor's terms and the joining's CTC onto a `vendor_payouts` row, works out the amount and the
 * due day, and writes the CREATED audit row. Nothing is raised when no vendor sent the candidate,
 * the vendor has no terms, or a live payout already exists for the joining (a paid one stays when
 * a candidate is moved back to Joined). A percent payout with no CTC is a 400 naming the candidate.
 * The job's own payout term for the vendor (T-1733) prices the row instead when one is set (T-2155, D-22155).
 */
async function raisePayout(
  tx: Prisma.TransactionClient,
  move: StageMove,
): Promise<void> {
  await raiseForJoining(
    tx,
    { AND: [{ submissionId: move.submissionId }, JOINED_JOINING] },
    move.userId,
  );
}

/** The fee of the live invoice line that bills a placement: its joining line, else its selection line (T-513). */
async function revenueLineOf(
  tx: Prisma.TransactionClient,
  joining: { id: string; submissionId: string },
): Promise<number | null> {
  const line = await tx.invoiceLine.findFirst({
    where: {
      archivedAt: null,
      invoice: { status: 'ISSUED' },
      OR: [{ joiningId: joining.id }, { submissionId: joining.submissionId }],
    },
    select: { feePaise: true },
    orderBy: { createdAt: 'desc' },
  });
  return line?.feePaise ?? null;
}

/** The issued invoice line that bills a placement, with what `owedSeatLine` and `creditedSeatLines` ask of it. */
const SEAT_REVENUE_LINE = {
  where: { archivedAt: null, invoice: { status: 'ISSUED' } },
  select: {
    id: true,
    feePaise: true,
    invoice: { select: { totalPaise: true, offsetPaise: true } },
  },
  orderBy: { createdAt: 'desc' },
  take: 1,
} as const satisfies Prisma.Joining$invoiceLinesArgs;

/**
 * The fee the client owes, or paid, for the seat on the line of a candidate this joining replaced (T-2545, D-22545): what a
 * replacement the client is not billed for again is priced on. Null when nobody before it is billed, or that fee was
 * credited: then the replacement is billed itself.
 */
async function earlierRevenueOf(
  tx: Prisma.TransactionClient,
  joiningId: string,
): Promise<number | null> {
  const joining = await tx.joining.findUnique({
    where: { id: joiningId },
    select: {
      invoiceLines: SEAT_REVENUE_LINE,
      submission: { select: { invoiceLines: SEAT_REVENUE_LINE } },
      replacementFor: seatLines(SEAT_REVENUE_LINE).replacementFor,
    },
  });
  if (!joining) return null;
  const credited = await creditedSeatLines(tx, [joining]);
  return owedSeatLine(joining, credited)?.feePaise ?? null;
}

/** The CREATED event's note on a row the job's term priced (T-2155). */
const JD_TERM_NOTE: Record<PayoutTermKind, string> = {
  FLAT_PER_JOINING:
    "Priced by the job's payout term: a flat amount per joining.",
  CLOSURE_SLAB:
    "Priced by the job's payout term: the closure slab tier this month's joinings reach.",
  PERCENT_OF_REVENUE:
    "Priced by the job's payout term: a percent of the fee invoiced for this placement, released as the client pays.",
};

/**
 * Locks a vendor row before any of its payouts: a second raise and a void of its terms (`FOR UPDATE`) wait for it. `NO KEY`,
 * so the foreign key check of a vendor notice does not: paying, reversing and settling lock the payout and then write one,
 * and would deadlock with a raise that waits for that payout (`lockSeatPayouts`, T-2545).
 */
async function lockVendor(
  tx: Prisma.TransactionClient,
  vendorId: string,
): Promise<void> {
  await tx.$queryRaw`SELECT "id" FROM "vendors" WHERE "id" = ${vendorId} FOR NO KEY UPDATE`;
}

/** Locks the vendors of these joinings, in id order (T-2545, T-2545e). */
async function lockVendorsOf(
  tx: Prisma.TransactionClient,
  joiningIds: readonly string[],
): Promise<void> {
  const vendorIds = new Set<string>();
  for (const id of joiningIds) {
    const joining = await tx.joining.findUnique({
      where: { id },
      select: {
        submission: { select: { candidate: { select: { vendorId: true } } } },
      },
    });
    const vendorId = joining?.submission.candidate.vendorId;
    if (vendorId) vendorIds.add(vendorId);
  }
  for (const vendorId of [...vendorIds].sort()) await lockVendor(tx, vendorId);
}

/**
 * Locks the vendor of a joining about to be linked as a replacement (T-2545), and of anyone who took the seat after it
 * (T-2545e), before the link touches the first candidate's payout: the order a raise takes, which the link may have to do
 * itself (`reduceReplacementPayout`).
 */
export async function lockReplacementVendor(
  tx: Prisma.TransactionClient,
  joiningId: string,
): Promise<void> {
  await lockVendorsOf(tx, [
    joiningId,
    ...(await laterSeatJoinings(tx, joiningId)),
  ]);
}

/**
 * Locks the submission of a joining, as a stage move does first, and gives its stage; null when it is archived. Prisma
 * can't express the lock.
 */
async function lockStageOf(
  tx: Prisma.TransactionClient,
  joiningId: string,
): Promise<Stage | null> {
  const [locked] = await tx.$queryRaw<{ stage: Stage }[]>`
    SELECT s."stage"::text AS "stage" FROM "submissions" s
    JOIN "joinings" j ON j."submissionId" = s."id"
    WHERE j."id" = ${joiningId} AND s."archivedAt" IS NULL
    FOR NO KEY UPDATE OF s`;
  return locked?.stage ?? null;
}

/**
 * Locks the submission of whoever is in the seat already when a joining is linked before them (T-2545e: C to D was linked
 * first, then A to C), so they cannot leave while the link settles their payout. Before the case row, like the lock on the
 * replacement's own submission. Nothing when nobody took the seat after it.
 */
export async function lockLaterSeat(
  tx: Prisma.TransactionClient,
  joiningId: string,
): Promise<void> {
  const latest = (await laterSeatJoinings(tx, joiningId)).at(-1);
  if (latest) await lockStageOf(tx, latest);
}

/**
 * The one writer of a new payout (T-702, D-100; T-2155): `raisePayout` on a move to Joined, and `priceRevenuePayouts` when
 * the invoice a percent-of-revenue job term needs is raised. `revenuePaise` is that invoice line's fee, set only by the
 * invoice raise, which prices nothing but a percent-of-revenue job term; without it a percent-of-revenue term looks the
 * line up, its own or, for a linked replacement, the one the seat is billed on (`earlierRevenueOf`, T-2545), and raises
 * nothing while there is none yet. `linked` is set when the joining was just linked as a replacement
 * (`reduceReplacementPayout`): it too prices only a percent-of-revenue term, and only a joining with no line of its own (the
 * invoice raise priced that one). `rest` is set when an earlier candidate of the seat now keeps less (`giveSeatRest`,
 * T-2545b): any terms price it, and the vendor, told long ago of the joining, hears the amount as a priced payout. A closure-slab row then settles the month (`settleSlabMonth`)
 * unless `settleMonth` is false (the settle's own raises).
 */
async function raiseForJoining(
  tx: Prisma.TransactionClient,
  where: Prisma.JoiningWhereInput,
  userId: string,
  opts: {
    revenuePaise?: number | null;
    settleMonth?: boolean;
    linked?: boolean;
    rest?: { dropped: boolean };
  } = {},
): Promise<void> {
  const revenuePaise = opts.revenuePaise ?? null;
  // Priced after the joined notice was sent: at the invoice, or at the link (T-2545).
  const pricedLater = revenuePaise !== null || opts.linked === true;
  const toldBefore = pricedLater || opts.rest !== undefined;
  const joining = await tx.joining.findFirst({
    where,
    select: {
      id: true,
      submissionId: true,
      joiningDate: true,
      annualCtcPaise: true,
      submission: {
        select: {
          requirementId: true,
          requirement: {
            select: {
              id: true,
              title: true,
              publishedToVendors: true,
              replacementDays: true,
              client: { select: { replacementDeadlineDays: true } },
            },
          },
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
  await lockVendor(tx, vendor.id);
  const versions = await tx.vendorCommercialAgreement.findMany({
    where: { vendorId: vendor.id, ...LIVE_AGREEMENTS_SELECT.where },
    select: LIVE_AGREEMENTS_SELECT.select,
  });
  const joiningDay = fromDbDate(joining.joiningDate);
  // The vendor's joined notice (T-2341, D-22341), written in this transaction; `payout` null = not priced yet, or no
  // terms at all (`noTerms`, T-2341a).
  const tellVendor = (
    payout: Parameters<typeof notifyVendorJoined>[1]['payout'],
    noTerms = false,
  ) =>
    notifyVendorJoined(tx, {
      vendorId: vendor.id,
      joiningId: joining.id,
      candidateName: candidate.name,
      joiningDay,
      requirement: joining.submission.requirement,
      payout,
      priced: toldBefore,
      noTerms,
    });
  // The terms in force on the joining day: a commercial agreement version, else the vendor's standard terms (T-847, D-330).
  const terms = effectiveTerms(vendor, versions, joiningDay);
  // The job's own term for this vendor, when one is set (T-1733): it decides the amount (T-2155, D-22155).
  const jdTerm = await jdTermFor(
    tx,
    joining.submission.requirementId,
    vendor.id,
  );
  if (!jdTerm && terms.payoutKind === null) {
    // No terms, no payout; the vendor still hears its candidate joined, at Joined only, never on an invoice raise (T-2341a).
    if (!toldBefore) await tellVendor(null, true);
    return;
  }
  // The invoice raise and the link price only a percent-of-revenue job term; every other payout was priced, or refused, at
  // Joined.
  if (pricedLater && jdTerm?.kind !== 'PERCENT_OF_REVENUE') return;
  if (terms.payoutKind !== null && terms.payoutDays === null) {
    // CHECK vendors_payout_terms and vendor_commercial_agreements_terms keep the columns together.
    throw new Error(`Vendor ${vendor.id} has a payout kind and no days.`);
  }
  const live = await tx.vendorPayout.findFirst({
    where: { joiningId: joining.id, status: { not: 'CANCELLED' } },
    select: { id: true, jdTermKind: true },
  });
  if (live) {
    // A new invoice line for a placement whose percent-of-revenue payout stands (its first invoice was voided): the
    // payout follows the new line while nothing of it is paid or approved (T-2221, D-22221).
    if (
      revenuePaise !== null &&
      jdTerm?.kind === 'PERCENT_OF_REVENUE' &&
      live.jdTermKind === 'PERCENT_OF_REVENUE'
    ) {
      await repriceRevenuePayout(
        tx,
        live.id,
        jdTermAmountPaise(jdTerm, { joiningsInMonth: 1, revenuePaise }),
        userId,
      );
    }
    return;
  }
  // One seat, one standing payout (T-1747; the whole chain, T-2545): none is raised while anyone else of the seat has one,
  // before this joining, or after it when a dropped candidate is priced late (its client invoice came after the drop).
  // Only whoever is in the seat now is raised what a standing payout leaves of the full amount (T-2545b).
  const earlier = await earlierSeatJoinings(tx, joining.id);
  const later = await laterSeatJoinings(tx, joining.id);
  const seat = [...earlier, ...later];
  const filled =
    later.length > 0
      ? await seatPayoutStands(tx, seat)
      : await seatIsFull(tx, seat);
  if (filled) return;
  const kept = await keptOnSeat(tx, seat);
  let rate: {
    kind: VendorPayoutKind;
    basisPoints: number | null;
    flatPaise: number | null;
    amountPaise: number;
  };
  if (jdTerm) {
    let revenue = revenuePaise;
    if (jdTerm.kind === 'PERCENT_OF_REVENUE' && revenue === null) {
      revenue = await revenueLineOf(tx, joining);
      if (revenue !== null && opts.linked) return;
      // A replacement the client is not billed for again is priced on the line the seat is billed on (T-2545).
      if (revenue === null && seat.length > 0) {
        revenue = await earlierRevenueOf(tx, joining.id);
      }
      // Not invoiced yet: the invoice raise prices it (`priceRevenuePayouts`); the vendor hears the amount then.
      if (revenue === null) {
        if (!toldBefore) await tellVendor(null);
        return;
      }
    }
    // The count is of joinings at Joined; one who has dropped is priced as if the rest had come before the drop.
    const joiningsInMonth =
      jdTerm.kind === 'CLOSURE_SLAB'
        ? (await slabJoiningsInMonth(
            tx,
            joining.submission.requirementId,
            vendor.id,
            joiningDay,
          )) + (opts.rest?.dropped ? 1 : 0)
        : 1;
    const amount = jdTermAmountPaise(jdTerm, {
      joiningsInMonth,
      revenuePaise: revenue ?? 0,
    });
    // Below a slab's first tier, or no revenue: nothing is owed, so no row (D-22155).
    if (amount < 1) return;
    rate = {
      kind: 'FLAT',
      basisPoints: null,
      flatPaise: amount,
      amountPaise: amount,
    };
  } else {
    const kind = terms.payoutKind as VendorPayoutKind;
    const amountPaise = payoutAmountPaise(
      {
        kind,
        basisPoints: terms.payoutBasisPoints,
        flatPaise: terms.payoutFlatPaise,
      },
      joining.annualCtcPaise,
    );
    if (amountPaise === null) {
      throw new BadRequestException(
        `Enter ${candidate.name}'s offered CTC on the joining first: ${vendor.name} is paid a percentage of CTC, so the payout cannot be worked out without it.`,
      );
    }
    rate = {
      kind,
      basisPoints: terms.payoutBasisPoints,
      flatPaise: terms.payoutFlatPaise,
      amountPaise,
    };
  }
  // The earlier candidate keeps the full amount already: nothing is owed for this joining, so no row (T-2545).
  if (rate.amountPaise <= kept.paise) return;
  // A job term with no vendor terms: due on the joining day, no seat minimum, and the job's (else the client's) replacement days if any (T-2308, T-2345);
  // the client's receipts still cap what is paid (T-1711, D-22155).
  const vendorTerms = terms.payoutKind !== null;
  const replacementDays = replacementDaysFor(
    joining.submission.requirement.replacementDays,
    joining.submission.requirement.client.replacementDeadlineDays,
    vendorTerms ? terms.replacementDays : null,
  );
  const dueDay = payoutDueOn(
    joiningDay,
    vendorTerms ? (terms.payoutDays ?? 0) : 0,
  );
  const needsClientPaid = vendorTerms ? terms.requireClientPaid : true;
  const replacementEndsOn =
    replacementDays === null
      ? null
      : replacementPeriodEnd(joiningDay, replacementDays);
  const seatEligibleOn =
    !vendorTerms || terms.minSeatDays === null
      ? null
      : addDays(joiningDay, terms.minSeatDays);
  const created = await tx.vendorPayout.create({
    data: {
      vendorId: vendor.id,
      joiningId: joining.id,
      agreementId: terms.agreementId,
      ...rate,
      jdTermKind: jdTerm?.kind ?? null,
      ctcPaise: joining.annualCtcPaise,
      dueOn: new Date(`${dueDay}T00:00:00.000Z`),
      // The period the terms in force guard the placement for (T-995, D-390); none agreed means none.
      // The job's own replacement days win, else the client's, else the vendor's or agreement's (T-2308, T-2345, D-22345).
      // Stored at raise and never recomputed when the job's or client's days change later.
      replacementEndsOn: replacementEndsOn && toDbDate(replacementEndsOn),
      // The conditions of the terms in force (T-1004, D-970), copied so a later version never moves them.
      needsClientPaid,
      seatEligibleOn: seatEligibleOn && toDbDate(seatEligibleOn),
      events: {
        create: {
          kind: 'CREATED',
          fromStatus: null,
          toStatus: 'DUE',
          ...(jdTerm ? { note: JD_TERM_NOTE[jdTerm.kind] } : {}),
          byId: userId,
        },
      },
    },
    select: { id: true },
  });
  if (kept.paise > 0) {
    await reduceForSeat(tx, created.id, kept, userId, { tellVendor: false });
  }
  await tellVendor({
    id: created.id,
    amountPaise: rate.amountPaise - kept.paise,
    // The day the Payouts page will show, never one inside the replacement period (T-2508).
    dueDay: payoutOwnDay({
      dueOn: dueDay,
      seatEligibleOn,
      replacementEndsOn,
    }),
    // An invoiced placement releases by the client's receipts whatever the terms say (`addPayout`).
    waitsForClient:
      needsClientPaid ||
      pricedLater ||
      (opts.rest !== undefined && jdTerm?.kind === 'PERCENT_OF_REVENUE'),
  });
  if (jdTerm?.kind === 'CLOSURE_SLAB' && opts.settleMonth !== false) {
    await settleSlabMonth(
      tx,
      {
        joiningId: joining.id,
        requirementId: joining.submission.requirementId,
        vendorId: vendor.id,
        joiningDay,
        ratePaise: rate.amountPaise,
      },
      userId,
    );
  }
}

/**
 * Pays every joining of the month at the closure slab tier the month now reaches (T-2155, D-22155; `payoutAmountPaise`
 * in `@fa/shared`: the tier's rate for every joining), under the vendor row lock `raiseForJoining` took. A joining of the
 * month with no live payout (it was below the first tier) gets its payout raised now; a job-slab payout still `DUE` that
 * owes less than the rate gets a positive adjustment for the difference, with the ADJUSTED audit row, and loses its
 * approval like any adjustment (T-850). A paid payout is not topped up. The rate only goes up here: a joining leaving
 * Joined does not lower the others.
 */
async function settleSlabMonth(
  tx: Prisma.TransactionClient,
  month: {
    joiningId: string;
    requirementId: string;
    vendorId: string;
    joiningDay: string;
    ratePaise: number;
  },
  userId: string,
): Promise<void> {
  const others = await tx.joining.findMany({
    where: {
      AND: [
        { id: { not: month.joiningId } },
        slabMonthWhere(month.requirementId, month.vendorId, month.joiningDay),
      ],
    },
    select: { id: true },
    orderBy: { id: 'asc' },
    // One vendor's joinings on one job in one month: far fewer than this.
    take: 1000,
  });
  for (const { id } of others) {
    const live = await tx.vendorPayout.findFirst({
      where: { joiningId: id, status: { not: 'CANCELLED' } },
      select: { id: true, status: true, jdTermKind: true },
    });
    if (!live) {
      await raiseForJoining(tx, { id }, userId, { settleMonth: false });
    } else if (live.status === 'DUE' && live.jdTermKind === 'CLOSURE_SLAB') {
      await setSlabPrice(tx, live.id, month.ratePaise, userId);
    }
  }
}

/** Why a closure-slab payout is repriced when its joining date moves into another month (the payout audit). */
export const SLAB_MONTH_REASON =
  "The joining date moved to another month, so the payout follows that month's closure slab tier.";

/** The adjustment reasons that make up a slab row's price beyond its amount (a manager's own adjustments stay apart). */
const SLAB_PRICE_REASONS = [SLAB_TIER_REASON, SLAB_MONTH_REASON];

/**
 * Sets one `DUE` job-slab payout to `ratePaise` with an adjustment (`settleSlabMonth`, `moveDuePayout`), under the
 * `lockPayout` lock. The price so far is its amount plus earlier slab adjustments. Raising is the `SLAB_TIER` top-up (any
 * `DUE` row, part paid included, up to the cap). Lowering (`lower`, only for the row whose joining moved into another month,
 * never another row of a month: the rate only goes up within a month) needs a row with nothing paid and no live
 * liability, and never takes it below 1 paisa. A change ends an approval (APPROVAL_REVOKED), writes the ADJUSTED row
 * and tells the vendor (`notifyVendorPayoutChange`). No-op when the price is already there.
 */
async function setSlabPrice(
  tx: Prisma.TransactionClient,
  id: string,
  ratePaise: number,
  userId: string,
  opts: { lower?: boolean; reason?: string } = {},
): Promise<void> {
  const reason = opts.reason ?? SLAB_TIER_REASON;
  // The `lockPayout` lock (vendor-payouts.service), so a payment or adjustment cannot land between the read and the write.
  const [locked] = await tx.$queryRaw<
    {
      status: string;
      amountPaise: number;
      adjustmentPaise: number;
      paidPaise: number;
      approvedAt: Date | null;
    }[]
  >`SELECT "status", "amountPaise", "adjustmentPaise", "paidPaise", "approvedAt" FROM "vendor_payouts" WHERE "id" = ${id} FOR UPDATE`;
  if (!locked || locked.status !== 'DUE') return;
  const earlier = await tx.vendorPayoutAdjustment.aggregate({
    where: { payoutId: id, reason: { in: SLAB_PRICE_REASONS } },
    _sum: { amountPaise: true },
  });
  const priced = locked.amountPaise + (earlier._sum.amountPaise ?? 0);
  const delta = ratePaise - priced;
  if (delta === 0) return;
  if (delta < 0) {
    if (!opts.lower || ratePaise < 1 || locked.paidPaise > 0) return;
    // A liability is priced on the payout as it stood; it is decided on that price.
    const liability = await tx.vendorPayoutLiability.findFirst({
      where: { payoutId: id, status: { not: 'REJECTED' } },
      select: { id: true },
    });
    if (liability) return;
  }
  const adjustmentPaise = locked.adjustmentPaise + delta;
  const owed = locked.amountPaise + adjustmentPaise;
  if (owed < 1 && locked.paidPaise === 0 && (await seatShareOf(tx, id)) < 0) {
    // The lower tier is no more than what the earlier candidate of the seat keeps (T-2545).
    await cancelUnpaid(tx, id, SEAT_NOTHING_LEFT_REASON, userId);
    return;
  }
  if (owed > MAX_PAYOUT_PAISE || owed < 1) return;
  await tx.vendorPayoutAdjustment.create({
    data: { payoutId: id, amountPaise: delta, reason, byId: userId },
    select: { id: true },
  });
  await tx.vendorPayout.update({
    where: { id },
    data: { adjustmentPaise, approvedAt: null, approvedById: null },
    select: { id: true },
  });
  if (locked.approvedAt) {
    await tx.vendorPayoutEvent.create({
      data: {
        payoutId: id,
        kind: 'APPROVAL_REVOKED',
        fromStatus: 'DUE',
        toStatus: 'DUE',
        note: 'The amount owed changed by an adjustment.',
        byId: userId,
      },
      select: { id: true },
    });
  }
  const event = await tx.vendorPayoutEvent.create({
    data: {
      payoutId: id,
      kind: 'ADJUSTED',
      fromStatus: 'DUE',
      toStatus: 'DUE',
      note: `${delta > 0 ? '+' : '-'}${formatRupees(Math.abs(delta))}: ${reason}`,
      byId: userId,
    },
    select: { id: true },
  });
  await notifyVendorPayoutChange(tx, id, {
    kind: reason === SLAB_MONTH_REASON ? 'SLAB_MONTH' : 'SLAB_TIER',
    eventId: event.id,
    fromPaise: locked.amountPaise + locked.adjustmentPaise,
    toPaise: owed,
  });
}

/**
 * The REPRICED event's note (T-2221, D-22221): the invoice was voided and raised again, or a replacement priced on the
 * seat's line was billed on its own (T-2545).
 */
export const REPRICE_NOTE =
  'The placement has a new invoice line, so the payout follows it.';

/**
 * Reprices one percent-of-revenue job payout to `amountPaise`, the term's share of the placement's new invoice line
 * (T-2221, D-22221), under the `lockPayout` lock so a payment, approval or adjustment cannot land between the read and the
 * write. Only a `DUE` payout with nothing paid, no approval and no live replacement liability changes; a paid, part-paid
 * or approved one keeps its price. The amount moves (`amountPaise`, `flatPaise`), the adjustments stay on top (the seat's
 * share too, `reduceForSeat`; a price it uses up cancels the payout), and one
 * REPRICED event keeps the amounts before and after. No row when the price is the same, or when the new one is nothing or
 * would leave the payout owing less than nothing or more than the cap.
 */
async function repriceRevenuePayout(
  tx: Prisma.TransactionClient,
  id: string,
  amountPaise: number,
  userId: string,
): Promise<void> {
  const [locked] = await tx.$queryRaw<
    {
      status: string;
      amountPaise: number;
      adjustmentPaise: number;
      paidPaise: number;
      approvedAt: Date | null;
    }[]
  >`SELECT "status", "amountPaise", "adjustmentPaise", "paidPaise", "approvedAt" FROM "vendor_payouts" WHERE "id" = ${id} FOR UPDATE`;
  if (!locked || locked.status !== 'DUE') return;
  if (locked.paidPaise > 0 || locked.approvedAt !== null) return;
  if (amountPaise < 1 || amountPaise === locked.amountPaise) return;
  const owed = amountPaise + locked.adjustmentPaise;
  if (owed > MAX_PAYOUT_PAISE) return;
  // A liability is priced on the payout as it stood; it is decided on that price.
  const liability = await tx.vendorPayoutLiability.findFirst({
    where: { payoutId: id, status: { not: 'REJECTED' } },
    select: { id: true },
  });
  if (liability) return;
  if (owed < 1 && (await seatShareOf(tx, id)) < 0) {
    // The new price is no more than what the earlier candidate of the seat keeps (T-2545).
    await cancelUnpaid(tx, id, SEAT_NOTHING_LEFT_REASON, userId);
    return;
  }
  if (owed < 0) return;
  await tx.vendorPayout.update({
    where: { id },
    data: { amountPaise, flatPaise: amountPaise },
    select: { id: true },
  });
  const event = await tx.vendorPayoutEvent.create({
    data: {
      payoutId: id,
      kind: 'REPRICED',
      fromStatus: 'DUE',
      toStatus: 'DUE',
      fromAmountPaise: locked.amountPaise,
      toAmountPaise: amountPaise,
      note: `${formatRupees(locked.amountPaise)} to ${formatRupees(amountPaise)}: ${REPRICE_NOTE}`,
      byId: userId,
    },
    select: { id: true },
  });
  // The vendor hears its own new amount (owed, adjustments in), never the invoice or its fee.
  await notifyVendorPayoutChange(tx, id, {
    kind: 'REPRICED',
    eventId: event.id,
    fromPaise: locked.amountPaise + locked.adjustmentPaise,
    toPaise: owed,
  });
}

/**
 * Raises the payouts a percent-of-revenue job term waited for (T-2155, D-22155), in the invoice raise's transaction
 * (`InvoicesService.issue`): for each placement line of the new invoice whose client fee is owed (`BILLABLE_JOINING`: at
 * Joined, or a drop the client still pays for, T-2545) and whose own vendor has such a term on the job, the payout is the term's share of the line's fee (before GST). A placement that already has a
 * live percent-of-revenue payout (its earlier invoice was voided) is repriced on the new line while it is due, unpaid and
 * not approved (`repriceRevenuePayout`, T-2221). Any other line does nothing here. The replacements priced on one of these placements
 * follow the new line too (`repriceReplacements`, T-2545e).
 */
export async function priceRevenuePayouts(
  tx: Prisma.TransactionClient,
  invoiceId: string,
  userId: string,
): Promise<void> {
  const lines = await tx.invoiceLine.findMany({
    where: {
      invoiceId,
      archivedAt: null,
      OR: [{ joiningId: { not: null } }, { submissionId: { not: null } }],
    },
    select: { joiningId: true, submissionId: true, feePaise: true },
    // An invoice is capped at ₹2.14 crore: far fewer placement lines than this.
    take: 1000,
  });
  for (const line of lines) {
    const placement: Prisma.JoiningWhereInput = line.joiningId
      ? { id: line.joiningId }
      : { submissionId: line.submissionId ?? undefined };
    const placed = await tx.joining.findFirst({
      where: { AND: [placement, BILLABLE_JOINING] },
      select: {
        id: true,
        submission: {
          select: {
            requirementId: true,
            candidate: { select: { vendorId: true } },
          },
        },
      },
    });
    const vendorId = placed?.submission.candidate.vendorId;
    if (!placed || !vendorId) continue;
    // Only the candidate's own vendor's term counts: another vendor's percent term on the job prices nothing here.
    const term = await jdTermFor(tx, placed.submission.requirementId, vendorId);
    if (term?.kind !== 'PERCENT_OF_REVENUE') continue;
    await raiseForJoining(tx, { id: placed.id }, userId, {
      revenuePaise: line.feePaise,
    });
  }
  await repriceReplacements(tx, lines, userId);
}

/**
 * Reprices the percent-of-revenue payouts of replacements the client is not billed for again (T-2545e): each was priced on
 * the line of a candidate before it (`earlierRevenueOf`), and that invoice was voided and raised again. By the rule and the
 * limits of `repriceRevenuePayout`: nothing paid, no approval, and the seat's share stays taken off. A replacement with a
 * line of its own follows that one. Most invoices bill nobody who was replaced, so they cost one read.
 */
async function repriceReplacements(
  tx: Prisma.TransactionClient,
  lines: readonly { joiningId: string | null; submissionId: string | null }[],
  userId: string,
): Promise<void> {
  const joiningIds = lines.flatMap((line) => line.joiningId ?? []);
  const submissionIds = lines.flatMap((line) => line.submissionId ?? []);
  if (joiningIds.length + submissionIds.length === 0) return;
  const replaced = await tx.replacementCase.findMany({
    where: {
      status: 'FULFILLED',
      OR: [
        { originalJoiningId: { in: joiningIds } },
        { originalJoining: { submissionId: { in: submissionIds } } },
      ],
    },
    select: { originalJoiningId: true },
    orderBy: { id: 'asc' },
    // One case at most per placement line.
    take: lines.length,
  });
  const later = new Set<string>();
  for (const { originalJoiningId } of replaced) {
    for (const id of await laterSeatJoinings(tx, originalJoiningId)) {
      later.add(id);
    }
  }
  for (const joiningId of later) {
    const payout = await tx.vendorPayout.findFirst({
      where: { joiningId, status: 'DUE', jdTermKind: 'PERCENT_OF_REVENUE' },
      select: {
        id: true,
        vendorId: true,
        joining: {
          select: {
            submissionId: true,
            submission: { select: { requirementId: true } },
          },
        },
      },
    });
    if (!payout) continue;
    const { submissionId, submission } = payout.joining;
    const own = await revenueLineOf(tx, { id: joiningId, submissionId });
    if (own !== null) continue;
    const term = await jdTermFor(tx, submission.requirementId, payout.vendorId);
    const revenuePaise = await earlierRevenueOf(tx, joiningId);
    if (term?.kind !== 'PERCENT_OF_REVENUE' || revenuePaise === null) continue;
    await repriceRevenuePayout(
      tx,
      payout.id,
      jdTermAmountPaise(term, { joiningsInMonth: 1, revenuePaise }),
      userId,
    );
  }
}

/**
 * Holds the payout of a dropped candidate's joining instead of cancelling it (T-1720, Excel FLOW-048): a `DUE` payout with
 * nothing paid gets a hold (the T-850 hold, so it cannot be approved or paid) and one HELD audit row. A payout already on
 * hold keeps its own hold and reason. A paid or part-paid payout is left as it is, like a cancel (D-100, D-255). Called
 * only by `onDropAfterJoining` when a replacement case is open for the drop (the payout audit: the case and the hold have
 * one source of the period, `openReplacementCase`'s clause), so a hold always has a case whose link lifts it; a drop no
 * case can open for leaves the payout payable. `tellVendor` (default on) writes the vendor's hold notice; the Full drop
 * rule, which lifts the hold in the same transaction, passes false. `earlier` holds the payout of an earlier joining of the
 * seat when its replacement dropped (T-2546): `OPEN` leaves one with a live liability alone (it is settled, or being
 * decided), `PROPOSED` holds one the rule has just proposed its liability on. Returns the held payout's id, or null.
 */
export async function holdDroppedPayout(
  tx: Prisma.TransactionClient,
  joiningId: string,
  userId: string,
  opts: { tellVendor?: boolean; earlier?: 'OPEN' | 'PROPOSED' } = {},
): Promise<string | null> {
  const payout = await tx.vendorPayout.findFirst({
    where: {
      joiningId,
      status: 'DUE',
      paidPaise: 0,
      heldAt: null,
      // What is left under an approved liability is settled, so no later drop holds it (T-2546).
      liabilities: {
        none: {
          status: opts.earlier === 'OPEN' ? { not: 'REJECTED' } : 'APPROVED',
        },
      },
    },
    select: { id: true },
  });
  if (!payout) return null;
  const { count } = await tx.vendorPayout.updateMany({
    where: { id: payout.id, status: 'DUE', paidPaise: 0, heldAt: null },
    data: {
      approvedAt: null,
      approvedById: null,
      heldAt: new Date(),
      heldById: userId,
      holdReason: DROP_HOLD_REASON,
    },
  });
  if (count === 0) throw new ConflictException(PAYOUT_CHANGED);
  const event = await tx.vendorPayoutEvent.create({
    data: {
      payoutId: payout.id,
      kind: 'HELD',
      fromStatus: 'DUE',
      toStatus: 'DUE',
      note: DROP_HOLD_REASON,
      byId: userId,
    },
    select: { id: true },
  });
  if (opts.tellVendor !== false) {
    await notifyVendorPayoutChange(tx, payout.id, {
      kind: opts.earlier ? 'HELD_SEAT' : 'HELD',
      eventId: event.id,
    });
  }
  return payout.id;
}

/**
 * Settles a drop whose rule took nothing off the payout (T-2546, D-22546; `presetDropLiability` `KEPT_WHOLE`): the drop's
 * hold is lifted with a RELEASED event and, unless `tellVendor` is false, the vendor's notice. A payout the drop did not
 * hold (part paid or paid, or on a manager's own hold, which stays) gets the same note on an ADJUSTED event, once. The note
 * is what lets the payout go without the client's payment when no fee is owed (`clientOwesNothingWhere`). Returns how many
 * holds were lifted.
 */
export async function keepWholePayout(
  tx: Prisma.TransactionClient,
  joiningId: string,
  userId: string,
  opts: { tellVendor?: boolean } = {},
): Promise<number> {
  const payout = await tx.vendorPayout.findFirst({
    where: { joiningId, status: { not: 'CANCELLED' } },
    select: {
      id: true,
      status: true,
      holdReason: true,
      events: KEPT_WHOLE_EVENTS,
    },
  });
  if (!payout) return 0;
  const held = payout.holdReason === DROP_HOLD_REASON;
  if (held) {
    const { count } = await tx.vendorPayout.updateMany({
      where: { id: payout.id, status: 'DUE', holdReason: DROP_HOLD_REASON },
      data: { heldAt: null, heldById: null, holdReason: null },
    });
    if (count === 0) throw new ConflictException(PAYOUT_CHANGED);
  } else if (payout.events.length > 0) {
    return 0;
  }
  const event = await tx.vendorPayoutEvent.create({
    data: {
      payoutId: payout.id,
      kind: held ? 'RELEASED' : 'ADJUSTED',
      fromStatus: payout.status,
      toStatus: payout.status,
      note: DROP_RULE_KEPT_WHOLE_NOTE,
      byId: userId,
    },
    select: { id: true },
  });
  if (!held) return 0;
  if (opts.tellVendor !== false) {
    await notifyVendorPayoutChange(tx, payout.id, {
      kind: 'RELEASED',
      eventId: event.id,
    });
  }
  return 1;
}

/** The RELEASED event's note when a replacement joined or the candidate is back at Joined. */
export const DROP_HOLD_RELEASED_NOTE =
  'A replacement joined, or the candidate is back at Joined, so the hold is lifted.';

/** The RELEASED event's note under a client's Full drop payout rule (T-2367aa, the vendor twin of the incentive side). */
export const DROP_RULE_FULL_PAYOUT_NOTE =
  "The client's drop payout rule is Full, so the client pays in full despite the drop and the payout is payable now.";

/** Why a waiting drop-rule liability is rejected when the drop day is corrected; the rule proposes it again on the new day. */
export const DROP_DAY_CORRECTED_NOTE =
  "The drop day was corrected, so the drop payout rule's liability is worked out again on the new day.";

/** Why the rule's waiting liability on a dropped replacement's payout is worked out again (T-2545b). */
export const SEAT_REST_CHANGED_NOTE =
  "An earlier candidate of this position keeps less now, so the drop payout rule's liability is worked out again on the new amount.";

/** The system's own reasons for ending a liability: none of them is a person's answer to a drop (T-2545b). */
export const SYSTEM_REJECTIONS: string[] = [
  DROP_RULE_REJECTED_NOTE,
  DROP_UNDONE_NOTE,
  DROP_DAY_CORRECTED_NOTE,
  DROP_DAY_OUTSIDE_NOTE,
  SEAT_REST_CHANGED_NOTE,
];

/**
 * Lifts the hold a drop put on the payout (T-1720): the replacement joining was linked, the candidate is back at Joined,
 * the client's drop rule is Full, or a corrected drop day is outside the period. The row is the original one, so it is
 * paid under the terms it was raised on. Only a hold with the drop's reason is lifted; a manager's own hold stays. The
 * drop payout rule's waiting liabilities on the joining's payouts are rejected too, held or not (T-2367). `where` names
 * the payout's joining by id or by submission; `note` replaces the events' default wording; `tellVendor` (default on)
 * writes the vendor's release notice. The payouts of the earlier joinings of the seat follow (T-2546): the drop held the
 * one the seat's money stands on (`applyDropPayoutRule`), so what ends the drop puts it back. Returns how many holds were
 * lifted.
 */
export async function releaseDropHold(
  tx: Prisma.TransactionClient,
  where: { joiningId: string } | { submissionId: string },
  userId: string,
  opts: { note?: string; tellVendor?: boolean } = {},
): Promise<number> {
  const own =
    'joiningId' in where
      ? { id: where.joiningId }
      : { submissionId: where.submissionId };
  const joiningId =
    'joiningId' in where
      ? where.joiningId
      : (
          await tx.joining.findUnique({
            where: { submissionId: where.submissionId },
            select: { id: true },
          })
        )?.id;
  const earlier = joiningId ? await earlierSeatJoinings(tx, joiningId) : [];
  const joining: Prisma.JoiningWhereInput =
    earlier.length > 0 ? { OR: [own, { id: { in: earlier } }] } : own;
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
    const event = await tx.vendorPayoutEvent.create({
      data: {
        payoutId: id,
        kind: 'RELEASED',
        fromStatus: 'DUE',
        toStatus: 'DUE',
        note: opts.note ?? DROP_HOLD_RELEASED_NOTE,
        byId: userId,
      },
      select: { id: true },
    });
    if (opts.tellVendor !== false) {
      await notifyVendorPayoutChange(tx, id, {
        kind: 'RELEASED',
        eventId: event.id,
      });
    }
  }
  await rejectDropRuleLiabilities(
    tx,
    joining,
    userId,
    opts.note ?? DROP_RULE_REJECTED_NOTE,
  );
  return lifted;
}

/**
 * Rejects every liability the drop payout rule proposed on the joining's payouts, whatever the payout's status (T-2367,
 * D-22367): a replacement joined or the candidate is back at Joined, so the seat's original terms are restored and win
 * over a rule that was not yet approved. A payout already paid at the drop had no hold to lift but still got the rule's
 * liability, so this does not depend on a lifted hold. An approved or manual liability stands. One LIABILITY_REJECTED
 * event per rejected row, at the payout's status, with `note`; a row decided meanwhile is left alone. Also used by a
 * drop-day correction (`onDropAfterJoining`) before the rule proposes again on the new day. Returns how many it rejected.
 */
export async function rejectDropRuleLiabilities(
  tx: Prisma.TransactionClient,
  joining: Prisma.JoiningWhereInput,
  userId: string,
  note: string = DROP_RULE_REJECTED_NOTE,
): Promise<number> {
  let rejected = 0;
  const waiting = await tx.vendorPayoutLiability.findMany({
    where: {
      status: 'PROPOSED',
      note: { in: [...DROP_RULE_NOTES] },
      payout: { joining },
    },
    select: { id: true, payout: { select: { id: true, status: true } } },
  });
  for (const { id, payout } of waiting) {
    const { count } = await tx.vendorPayoutLiability.updateMany({
      where: { id, status: 'PROPOSED' },
      data: {
        status: 'REJECTED',
        decidedById: userId,
        decidedAt: new Date(),
        decisionNote: note,
      },
    });
    if (count === 0) continue;
    rejected += 1;
    await tx.vendorPayoutEvent.create({
      data: {
        payoutId: payout.id,
        kind: 'LIABILITY_REJECTED',
        fromStatus: payout.status,
        toStatus: payout.status,
        note,
        byId: userId,
      },
    });
  }
  return rejected;
}

/**
 * A payout that still pays for its seat (T-1747): not cancelled, and no approved liability took it back (a dropout or
 * replacement liability, D-351, D-22367: the vendor was settled for the drop, so the seat's replacement earns its own).
 * A liability still `PROPOSED` does not count yet. One test for the link (`originalPayoutStands`) and the raise guard.
 */
const STANDING_PAYOUT = {
  status: { not: 'CANCELLED' },
  liabilities: { none: { status: 'APPROVED' } },
} satisfies Prisma.VendorPayoutWhereInput;

/** The joinings that took the seat after this one, nearest first: the other way along `earlierSeatJoinings`. */
function laterSeatJoinings(
  tx: Prisma.TransactionClient,
  joiningId: string,
): Promise<string[]> {
  return walkSeat(joiningId, async (originalJoiningId) => {
    const link = await tx.replacementCase.findFirst({
      where: { originalJoiningId, status: 'FULFILLED' },
      select: { replacementJoiningId: true },
    });
    return link?.replacementJoiningId ?? null;
  });
}

/** `laterSeatJoinings` without anyone who also held the seat before it, so a cycle of links settles nobody twice. */
async function takenAfter(
  tx: Prisma.TransactionClient,
  joiningId: string,
): Promise<string[]> {
  const later = await laterSeatJoinings(tx, joiningId);
  if (later.length === 0) return later;
  const earlier = new Set(await earlierSeatJoinings(tx, joiningId));
  return later.filter((id) => !earlier.has(id));
}

/** Whether any of these joinings of a seat has a payout that stands (`STANDING_PAYOUT`). */
async function seatPayoutStands(
  tx: Prisma.TransactionClient,
  joiningIds: string[],
): Promise<boolean> {
  if (joiningIds.length === 0) return false;
  const live = await tx.vendorPayout.count({
    where: { joiningId: { in: joiningIds }, ...STANDING_PAYOUT },
  });
  return live > 0;
}

/**
 * Whether these joinings of a seat leave nothing to pay to anyone else on it (T-2545b): one of them has a payout that
 * stands, and all they keep together (`seatMoney`) is at least the full amount of that one. A standing payout alone is not
 * enough: ₹10,000 paid to C before the link stands beside A's, and when a liability then leaves A ₹5,000, ₹15,000 is still
 * to pay to whoever is in the seat.
 */
async function seatIsFull(
  tx: Prisma.TransactionClient,
  joiningIds: string[],
): Promise<boolean> {
  if (!(await seatPayoutStands(tx, joiningIds))) return false;
  const rows = await tx.vendorPayout.findMany({
    where: { joiningId: { in: joiningIds }, status: { not: 'CANCELLED' } },
    select: SEAT_MONEY_SELECT,
    // A joining has one payout not cancelled (partial unique index).
    take: joiningIds.length,
  });
  if (rows.length === 0) return true;
  const kept = rows.reduce((sum, row) => sum + seatMoney(row).keptPaise, 0);
  return rows.some(
    (row) => row.liabilities.length === 0 && kept >= seatMoney(row).fullPaise,
  );
}

/**
 * Whether the seat already has a payout that stands after a replacement is linked (T-1747, mirror of the incentive side's
 * `originalIncentiveStands`): the dropped joining's, or that of anyone it replaced in turn (`earlierSeatJoinings`, T-2545:
 * A replaced by C, C by D, and the seat is still paid on A's row), and pays the full amount with the others (`seatIsFull`,
 * T-2545b). Asked after `releaseDropHold`, so a payout restored
 * from the drop hold counts, and so does one that was never held because it was paid or part paid before the drop. When
 * it stands the replacement's own payout is cancelled (`cancelReplacementPayout`), so the vendor is paid once for the seat.
 */
export async function originalPayoutStands(
  tx: Prisma.TransactionClient,
  originalJoiningId: string,
): Promise<boolean> {
  return seatIsFull(tx, [
    originalJoiningId,
    ...(await earlierSeatJoinings(tx, originalJoiningId)),
  ]);
}

/**
 * Cancels the own payout of a replacement joining that takes a seat whose original payout stands (`originalPayoutStands`:
 * restored from the drop hold, or paid before the drop; T-1747, Excel FLOW-048: the replacement join "restores
 * eligibility under original terms", so the seat is paid once, on the original row). What is paid on it stays paid, with no
 * claw-back (D-100): a part-paid one goes down to what is paid, and the original gives that up (`capEarlierPayouts`,
 * T-2545). Returns how many were cancelled.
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
    if (await cancelUnpaid(tx, id, REPLACEMENT_SEAT_REASON, userId)) {
      cancelled += 1;
    }
  }
  const partPaid = await tx.vendorPayout.findFirst({
    where: {
      joiningId: replacementJoiningId,
      status: 'DUE',
      paidPaise: { gt: 0 },
    },
    select: { id: true },
  });
  const row = partPaid && (await lockMoney(tx, partPaid.id));
  if (row && row.status === 'DUE') {
    await takeOff(tx, row, openOf(row), SHARE_CUT, userId);
  }
  return cancelled;
}

/**
 * Cancels one payout of a seat while it is `DUE` with nothing paid, with the reason, a CANCELLED event and the
 * vendor's notice (`kind`) in the same transaction: the vendor was told "Your payout is ₹X" when the candidate joined, so
 * that is corrected. False when it was paid or cancelled meanwhile: nothing is written then.
 */
async function cancelUnpaid(
  tx: Prisma.TransactionClient,
  id: string,
  reason: string,
  userId: string,
  kind:
    'CANCELLED_REPLACEMENT' | 'CANCELLED_SEAT_PAID' = 'CANCELLED_REPLACEMENT',
): Promise<boolean> {
  const { count } = await tx.vendorPayout.updateMany({
    where: { id, status: 'DUE', paidPaise: 0 },
    data: { status: 'CANCELLED', cancelledReason: reason },
  });
  if (count === 0) return false;
  const event = await tx.vendorPayoutEvent.create({
    data: {
      payoutId: id,
      kind: 'CANCELLED',
      fromStatus: 'DUE',
      toStatus: 'CANCELLED',
      note: reason,
      byId: userId,
    },
    select: { id: true },
  });
  await notifyVendorPayoutChange(tx, id, {
    kind,
    eventId: event.id,
  });
  return true;
}

/** What a payout row says of its money, under its lock. */
type LockedMoney = {
  id: string;
  status: VendorPayoutStatus;
  amountPaise: number;
  adjustmentPaise: number;
  paidPaise: number;
  approvedAt: Date | null;
};

/** The money of one payout under the `lockPayout` lock, so no payment or adjustment lands before the write. */
async function lockMoney(
  tx: Prisma.TransactionClient,
  id: string,
): Promise<LockedMoney | null> {
  const [locked] = await tx.$queryRaw<
    Omit<LockedMoney, 'id'>[]
  >`SELECT "status", "amountPaise", "adjustmentPaise", "paidPaise", "approvedAt" FROM "vendor_payouts" WHERE "id" = ${id} FOR UPDATE`;
  return locked ? { ...locked, id } : null;
}

/** What a payout still owes. */
const openOf = (row: LockedMoney) =>
  Math.max(row.amountPaise + row.adjustmentPaise - row.paidPaise, 0);

const sumPaise = (rows: readonly { amountPaise: number }[]) =>
  rows.reduce((total, row) => total + row.amountPaise, 0);

/** Locks the payouts of these joinings, so a payment or a liability decided at the same moment is seen. */
async function lockSeatPayouts(
  tx: Prisma.TransactionClient,
  joiningIds: string[],
): Promise<void> {
  await tx.$queryRaw`SELECT "id" FROM "vendor_payouts" WHERE "joiningId" = ANY(${joiningIds}) ORDER BY "id" FOR UPDATE`;
}

/** What `seatMoney` reads of a payout. */
const SEAT_MONEY_SELECT = {
  id: true,
  code: true,
  joiningId: true,
  status: true,
  amountPaise: true,
  adjustmentPaise: true,
  paidPaise: true,
  approvedAt: true,
  liabilities: {
    where: { status: 'APPROVED' },
    select: { amountPaise: true },
  },
  adjustments: {
    where: {
      OR: [
        { liability: { isNot: null } },
        { nettedLiability: { isNot: null } },
        { offset: { isNot: null } },
        { reason: DROP_UNDONE_REASON },
        { reason: { in: SEAT_REASONS } },
      ],
    },
    select: { amountPaise: true, reason: true },
  },
} satisfies Prisma.VendorPayoutSelect;

type SeatMoneyRow = Prisma.VendorPayoutGetPayload<{
  select: typeof SEAT_MONEY_SELECT;
}>;

/**
 * What one payout of a seat is worth (T-2545): `keptPaise` is its amount and adjustments, without what liabilities wrote on
 * it (as in `recordLiability`), less the approved liability; money paid and owed back by a claw-back is not kept.
 * `fullPaise` is what it was worth before a liability or the seat's share took anything off.
 */
function seatMoney(row: SeatMoneyRow): {
  keptPaise: number;
  fullPaise: number;
} {
  const ofSeat = (a: { reason: string }) => SEAT_REASONS.includes(a.reason);
  const worth =
    row.amountPaise +
    row.adjustmentPaise -
    sumPaise(row.adjustments.filter((a) => !ofSeat(a)));
  return {
    keptPaise: Math.max(worth - sumPaise(row.liabilities), 0),
    fullPaise: worth - sumPaise(row.adjustments.filter(ofSeat)),
  };
}

/** What the payouts of a seat keep, and their codes for the event note. */
type SeatKept = { paise: number; codes: string[] };

/**
 * What the seat's payouts keep (T-2545, D-22545): `seatMoney` of each payout of these joinings; a whole (Zero) liability
 * keeps nothing, nor does a cancelled payout. Asked when they do not pay the full amount (`seatIsFull`), so each was
 * settled by an approved liability, or was paid in part before a link (T-2545b). The rows are locked.
 */
async function keptOnSeat(
  tx: Prisma.TransactionClient,
  joiningIds: string[],
): Promise<SeatKept> {
  if (joiningIds.length === 0) return { paise: 0, codes: [] };
  await lockSeatPayouts(tx, joiningIds);
  const settled = await tx.vendorPayout.findMany({
    where: {
      joiningId: { in: joiningIds },
      status: { not: 'CANCELLED' },
    },
    select: SEAT_MONEY_SELECT,
    orderBy: { code: 'asc' },
    // A joining has one payout not cancelled (partial unique index).
    take: joiningIds.length,
  });
  const kept: SeatKept = { paise: 0, codes: [] };
  for (const row of settled) {
    const { keptPaise } = seatMoney(row);
    if (keptPaise === 0) continue;
    kept.paise += keptPaise;
    kept.codes.push(vendorPayoutCode(row.code));
  }
  return kept;
}

/** The seat's part already taken off a payout: the sum of its adjustments with these reasons, 0 or below. */
async function seatShareOf(
  tx: Prisma.TransactionClient,
  id: string,
  reasons: string[] = SEAT_REASONS,
): Promise<number> {
  const share = await tx.vendorPayoutAdjustment.aggregate({
    where: { payoutId: id, reason: { in: reasons } },
    _sum: { amountPaise: true },
  });
  return share._sum.amountPaise ?? 0;
}

/** Why a payout goes down to its part of the seat, and how the vendor hears of it. */
type SeatCut = {
  reason: string;
  nothingLeft: string;
  notice: 'SEAT_SHARE' | 'SEAT_PAID';
  cancelled: 'CANCELLED_REPLACEMENT' | 'CANCELLED_SEAT_PAID';
};

/** An earlier candidate keeps part of the seat's amount. */
const SHARE_CUT: SeatCut = {
  reason: SEAT_SHARE_REASON,
  nothingLeft: SEAT_NOTHING_LEFT_REASON,
  notice: 'SEAT_SHARE',
  cancelled: 'CANCELLED_REPLACEMENT',
};

/** The replacement was paid before it was linked. */
const PAID_CUT: SeatCut = {
  reason: SEAT_PAID_REASON,
  nothingLeft: SEAT_PAID_OUT_REASON,
  notice: 'SEAT_PAID',
  cancelled: 'CANCELLED_SEAT_PAID',
};

/**
 * Takes `wanted` off a locked `DUE` or `PAID` payout (T-2545, D-22545). It is one negative adjustment with the cut's
 * reason, so a later re-price keeps it, and an ADJUSTED event (`detail` ends its note); an approval ends, as with any
 * adjustment (T-850). Nothing left with nothing paid cancels the payout. Money already paid is never taken back: the payout
 * goes down to what is paid (then it is paid in full), and the event says how much could not be taken off.
 */
async function takeOff(
  tx: Prisma.TransactionClient,
  locked: LockedMoney,
  wanted: number,
  cut: SeatCut,
  userId: string,
  opts: { tellVendor?: boolean; detail?: string } = {},
): Promise<void> {
  if (wanted <= 0) return;
  const { id } = locked;
  const owed = locked.amountPaise + locked.adjustmentPaise;
  const taken = Math.min(wanted, openOf(locked));
  if (locked.paidPaise === 0 && taken === owed) {
    await cancelUnpaid(tx, id, cut.nothingLeft, userId, cut.cancelled);
    return;
  }
  const left = wanted - taken;
  const settles =
    taken > 0 && locked.status === 'DUE' && owed - taken === locked.paidPaise;
  const toStatus = settles ? 'PAID' : locked.status;
  if (taken > 0) {
    await tx.vendorPayoutAdjustment.create({
      data: {
        payoutId: id,
        amountPaise: -taken,
        reason: cut.reason,
        byId: userId,
      },
      select: { id: true },
    });
    await tx.vendorPayout.update({
      where: { id },
      data: {
        adjustmentPaise: locked.adjustmentPaise - taken,
        approvedAt: null,
        approvedById: null,
        ...(settles ? await paidInFullData(tx, id) : {}),
      },
      select: { id: true },
    });
    if (locked.approvedAt) {
      await tx.vendorPayoutEvent.create({
        data: {
          payoutId: id,
          kind: 'APPROVAL_REVOKED',
          fromStatus: locked.status,
          toStatus: locked.status,
          note: 'The amount owed changed by an adjustment.',
          byId: userId,
        },
        select: { id: true },
      });
    }
  }
  const event = await tx.vendorPayoutEvent.create({
    data: {
      payoutId: id,
      kind: 'ADJUSTED',
      fromStatus: locked.status,
      toStatus: toStatus,
      note: `${taken > 0 ? `-${formatRupees(taken)}` : 'No change'}: ${cut.reason}${opts.detail ? ` ${opts.detail}` : ''}${left > 0 ? ` ${formatRupees(left)} could not be taken off, because it is already paid.` : ''}`,
      byId: userId,
    },
    select: { id: true },
  });
  if (settles) {
    await tx.vendorPayoutEvent.create({
      data: {
        payoutId: id,
        kind: 'PAID',
        fromStatus: 'DUE',
        toStatus: 'PAID',
        note: 'What was paid is all this payout owes now.',
        byId: userId,
      },
      select: { id: true },
    });
  }
  if (taken > 0 && opts.tellVendor !== false) {
    await notifyVendorPayoutChange(tx, id, {
      kind: cut.notice,
      eventId: event.id,
      fromPaise: owed,
      toPaise: owed - taken,
    });
  }
}

/**
 * Takes what an earlier candidate of the seat keeps off a replacement's payout (T-2545, D-22545), so the seat pays one full
 * amount: the replacement's own price less `kept`. What an approved liability on that payout took (`settledPaise`) already
 * counts towards it (T-2545e). The event has the codes of the payouts that keep the rest. Only the
 * part not taken yet, so a second call changes nothing.
 */
async function reduceForSeat(
  tx: Prisma.TransactionClient,
  id: string,
  kept: SeatKept,
  userId: string,
  opts: { tellVendor?: boolean; settledPaise?: number } = {},
): Promise<void> {
  const locked = await lockMoney(tx, id);
  if (!locked || (locked.status !== 'DUE' && locked.status !== 'PAID')) return;
  const wanted =
    kept.paise +
    (await seatShareOf(tx, id, [SEAT_SHARE_REASON])) -
    (opts.settledPaise ?? 0);
  await takeOff(tx, locked, wanted, SHARE_CUT, userId, {
    tellVendor: opts.tellVendor,
    detail: `Kept on ${kept.codes.join(', ')}: ${formatRupees(kept.paise)}.`,
  });
}

/** What the client's drop rule takes of an amount, for the days of the person who dropped. */
export type DropShare = {
  rule: VendorLiabilityRule;
  daysServed: number;
  periodDays: number;
};

/**
 * Gives back what was taken off the payout of a replacement at Joined, when the seat no longer pays the full amount
 * (`seatIsFull`): an approved liability cut an earlier payout while they were away (T-2546) or in the seat (T-2545b). Their own payout is live (it was
 * paid in part before the link), so no new one is raised; it goes up to one full amount less what the others keep, never by
 * more than was taken off. A `PAID` one is due again for the rest; its payments stay. `settled` is set when that person has
 * dropped and an approved liability settled their payout already (T-2545b): it can carry no second one, so only what the
 * client's rule leaves of the rest is given back.
 */
async function returnSeatShare(
  tx: Prisma.TransactionClient,
  joining: { id: string } | { submissionId: string },
  userId: string,
  settled?: DropShare,
): Promise<void> {
  const own = await tx.vendorPayout.findFirst({
    where: {
      joining,
      status: { in: ['DUE', 'PAID'] },
      adjustments: { some: { reason: SEAT_SHARE_REASON } },
    },
    select: { id: true, joiningId: true },
  });
  if (!own) return;
  const earlier = await earlierSeatJoinings(tx, own.joiningId);
  const later = await laterSeatJoinings(tx, own.joiningId);
  const others = [...earlier, ...later];
  if (others.length === 0) return;
  await lockSeatPayouts(tx, [own.joiningId, ...others]);
  if (await seatIsFull(tx, others)) return;
  const kept = await keptOnSeat(tx, others);
  const row = await tx.vendorPayout.findUniqueOrThrow({
    where: { id: own.id },
    select: SEAT_MONEY_SELECT,
  });
  const { keptPaise, fullPaise } = seatMoney(row);
  const share = -(await seatShareOf(tx, own.id, [SEAT_SHARE_REASON]));
  let back = Math.min(share, fullPaise - kept.paise - keptPaise);
  if (settled) {
    const worth = keptPaise + sumPaise(row.liabilities);
    const rest = Math.max(Math.min(share, fullPaise - kept.paise - worth), 0);
    const taken = (paise: number) =>
      liabilityAmountPaise(
        settled.rule,
        paise,
        settled.daysServed,
        settled.periodDays,
      );
    back = rest - (taken(worth + rest) - taken(worth));
  }
  if (back <= 0) return;
  await addBack(tx, row, back, SEAT_SHARE_REASON, 'SEAT_REST', userId);
}

/**
 * Adds `back` to a locked payout with an adjustment: it is due again for the rest, its payments stay, an approval ends and
 * the vendor hears of it.
 */
async function addBack(
  tx: Prisma.TransactionClient,
  row: LockedMoney,
  back: number,
  reason: string,
  kind: 'SEAT_REST' | 'BACK_AT_JOINED',
  userId: string,
): Promise<void> {
  await tx.vendorPayoutAdjustment.create({
    data: { payoutId: row.id, amountPaise: back, reason, byId: userId },
    select: { id: true },
  });
  await tx.vendorPayout.update({
    where: { id: row.id },
    data: {
      adjustmentPaise: row.adjustmentPaise + back,
      approvedAt: null,
      approvedById: null,
      // The payment columns are set only while it is paid in full (CHECK); the payment rows keep them.
      status: 'DUE',
      // One that a drop's liability cancelled comes back (T-2551a); a live one has neither.
      ...(row.status === 'CANCELLED' && {
        cancelledReason: null,
        heldAt: null,
        heldById: null,
        holdReason: null,
      }),
      paidOn: null,
      method: null,
      reference: null,
      tdsPaise: null,
      vendorInvoiceNo: null,
      paidById: null,
    },
    select: { id: true },
  });
  if (row.approvedAt) {
    await tx.vendorPayoutEvent.create({
      data: {
        payoutId: row.id,
        kind: 'APPROVAL_REVOKED',
        fromStatus: row.status,
        toStatus: 'DUE',
        note: 'The amount owed changed by an adjustment.',
        byId: userId,
      },
      select: { id: true },
    });
  }
  const event = await tx.vendorPayoutEvent.create({
    data: {
      payoutId: row.id,
      kind: 'ADJUSTED',
      fromStatus: row.status,
      toStatus: 'DUE',
      note: `+${formatRupees(back)}: ${reason}`,
      byId: userId,
    },
    select: { id: true },
  });
  const owed = row.amountPaise + row.adjustmentPaise;
  await notifyVendorPayoutChange(tx, row.id, {
    kind,
    eventId: event.id,
    fromPaise: owed,
    toPaise: owed + back,
  });
}

/** An approved liability that settled a drop, with what it took. */
const SETTLED_SELECT = {
  id: true,
  payoutId: true,
  note: true,
  status: true,
  createdAt: true,
  amountPaise: true,
  payout: { select: { joiningId: true } },
} satisfies Prisma.VendorPayoutLiabilitySelect;

type SettledDrop = Prisma.VendorPayoutLiabilityGetPayload<{
  select: typeof SETTLED_SELECT;
}>;

/**
 * The approved liabilities that settled an earlier drop of this person, on payouts not cancelled (T-2545b): those on their
 * own payout, and those on an earlier payout of the seat that answered their drop. The latter were recorded after they took
 * the seat, and are the drop rule's, or by hand after a person rejected the rule's. One by hand for an earlier candidate's
 * own drop is not theirs. `byHand` false leaves the ones by hand on their own payout out.
 */
async function settledDropsOf(
  tx: Prisma.TransactionClient,
  joiningId: string,
  earlier: string[],
  byHand: boolean,
): Promise<SettledDrop[]> {
  const live = { status: { not: 'CANCELLED' } } as const;
  const own = await tx.vendorPayoutLiability.findMany({
    where: {
      status: 'APPROVED',
      payout: { joiningId, ...live },
      ...(byHand ? {} : { note: { in: [...DROP_RULE_NOTES] } }),
    },
    select: SETTLED_SELECT,
    // One live liability per payout, one live payout per joining (partial unique indexes).
    take: 1,
  });
  if (earlier.length === 0) return own;
  const link = await tx.replacementCase.findFirst({
    where: { replacementJoiningId: joiningId, status: 'FULFILLED' },
    select: { closedAt: true },
  });
  if (!link?.closedAt) return own;
  const since = await tx.vendorPayoutLiability.findMany({
    where: {
      payout: { joiningId: { in: earlier }, ...live },
      createdAt: { gte: link.closedAt },
      OR: [
        { status: 'APPROVED' },
        {
          status: 'REJECTED',
          note: SEAT_DROP_RULE_NOTE,
          decisionNote: { notIn: SYSTEM_REJECTIONS },
        },
      ],
    },
    select: SETTLED_SELECT,
    orderBy: { createdAt: 'desc' },
    take: 100,
  });
  const theirs = since.filter(
    (row) =>
      row.status === 'APPROVED' &&
      (row.note === SEAT_DROP_RULE_NOTE ||
        since.some(
          (other) =>
            other.status === 'REJECTED' &&
            other.payoutId === row.payoutId &&
            other.createdAt <= row.createdAt,
        )),
  );
  return [...own, ...theirs];
}

/**
 * Undoes the approved liabilities that settled an earlier drop of someone who is back at Joined (T-2545b, D-22551 line 12):
 * nobody is gone, so nothing is owed back. What was held back is paid again, what the vendor returned already is given back,
 * and an open claw-back ends. The payout is then worth its full amount, so the next drop is worked out on that and never on
 * what the last one left. The liability is closed as `REJECTED` (a payout has one live liability, a partial unique index),
 * which makes room for the next one; its events keep what was approved. Nothing while somebody else has the seat: the drop
 * stands then.
 */
async function undoSettledDrops(
  tx: Prisma.TransactionClient,
  joining: { submissionId: string },
  userId: string,
  opts: { byHand: boolean },
): Promise<void> {
  const own = await tx.joining.findUnique({
    where: joining,
    select: { id: true },
  });
  if (!own) return;
  const earlier = await earlierSeatJoinings(tx, own.id);
  const read = () => settledDropsOf(tx, own.id, earlier, opts.byHand);
  if ((await read()).length === 0) return;
  if ((await laterSeatJoinings(tx, own.id)).length > 0) return;
  // The order of a raise, which follows: the vendor before any payout.
  await lockVendorsOf(tx, [own.id]);
  await lockSeatPayouts(tx, [own.id, ...earlier]);
  for (const { id, payoutId, amountPaise, payout } of await read()) {
    // One on an earlier payout only while its share is missing from the seat: when it left this person a rest of their own,
    // the seat is whole without it.
    const ownPayout = payout.joiningId === own.id;
    if (
      !ownPayout &&
      (await missingOnSeat(tx, [own.id, ...earlier])) < amountPaise
    ) {
      continue;
    }
    await undoLiability(tx, id, payoutId, userId);
  }
}

/** What the live payouts of a seat keep less than one full amount (`seatMoney`); 0 or below when it is paid in full. */
async function missingOnSeat(
  tx: Prisma.TransactionClient,
  joiningIds: string[],
): Promise<number> {
  const rows = (
    await tx.vendorPayout.findMany({
      where: { joiningId: { in: joiningIds }, status: { not: 'CANCELLED' } },
      select: SEAT_MONEY_SELECT,
      // A joining has one payout not cancelled (partial unique index).
      take: joiningIds.length,
    })
  ).map(seatMoney);
  const full = Math.max(...rows.map((row) => row.fullPaise), 0);
  return full - rows.reduce((sum, row) => sum + row.keptPaise, 0);
}

/** `undoSettledDrops` for one liability, its payout locked. */
async function undoLiability(
  tx: Prisma.TransactionClient,
  id: string,
  payoutId: string,
  userId: string,
): Promise<void> {
  const row = await lockMoney(tx, payoutId);
  // Netting takes a part of the claw-back under this lock (`lockLiability`).
  await tx.$queryRaw`SELECT "id" FROM "vendor_payout_liabilities" WHERE "id" = ${id} FOR UPDATE`;
  const liability = await tx.vendorPayoutLiability.findUnique({
    where: { id },
    select: {
      reducedPaise: true,
      clawbackPaise: true,
      recoveredAt: true,
      offsets: { select: { offsetPaise: true } },
    },
  });
  if (!row || !liability) return;
  const returned =
    (liability.clawbackPaise ?? 0) - openClawbackPaise(liability);
  const { count } = await tx.vendorPayoutLiability.updateMany({
    where: { id, status: 'APPROVED' },
    data: {
      status: 'REJECTED',
      decidedById: userId,
      decidedAt: new Date(),
      decisionNote: DROP_UNDONE_NOTE,
      // Only an approved one carries a split and a recovery (CHECK); the events keep them.
      reducedPaise: null,
      clawbackPaise: null,
      recoveredAt: null,
      recoveredById: null,
      recoveryNote: null,
    },
  });
  if (count === 0) throw new ConflictException(PAYOUT_CHANGED);
  await tx.vendorPayoutEvent.create({
    data: {
      payoutId,
      kind: 'LIABILITY_REJECTED',
      fromStatus: row.status,
      toStatus: row.status,
      note: DROP_UNDONE_NOTE,
      byId: userId,
    },
    select: { id: true },
  });
  const back = (liability.reducedPaise ?? 0) + returned;
  if (back > 0) {
    await addBack(tx, row, back, DROP_UNDONE_REASON, 'BACK_AT_JOINED', userId);
  }
}

/** The seat a decided liability belongs to, read and locked before its payout (`lockSeatOf`, T-2545b). */
export type LockedSeat = {
  /** The joining the payout stands on. */
  joiningId: string;
  /** Who is in the seat now when it is somebody else, and their stage (null: archived). */
  latest: { joiningId: string; stage: Stage | null } | null;
};

/**
 * Locks the seat of a payout whose liability is about to be decided (T-2545b), in the lock order of D-22546: the submission
 * of whoever is in the seat now, the replacement cases, their vendor, then every payout of the seat. So a drop, a return or a
 * link at the same moment waits, or is seen; a link that finished in between is a 409.
 */
export async function lockSeatOf(
  tx: Prisma.TransactionClient,
  payoutId: string,
): Promise<LockedSeat> {
  const { joiningId } = await tx.vendorPayout.findUniqueOrThrow({
    where: { id: payoutId },
    select: { joiningId: true },
  });
  const latest = (await laterSeatJoinings(tx, joiningId)).at(-1);
  const stage = latest ? await lockStageOf(tx, latest) : null;
  const seat = [
    ...(await earlierSeatJoinings(tx, joiningId)),
    joiningId,
    ...(await laterSeatJoinings(tx, joiningId)),
  ];
  await tx.$queryRaw`SELECT "id" FROM "replacement_cases" WHERE "originalJoiningId" = ANY(${seat}) ORDER BY "id" FOR NO KEY UPDATE`;
  if ((await laterSeatJoinings(tx, joiningId)).at(-1) !== latest) {
    throw new ConflictException(PAYOUT_CHANGED);
  }
  if (!latest) return { joiningId, latest: null };
  await lockVendorsOf(tx, [latest]);
  await lockSeatPayouts(tx, seat);
  return { joiningId, latest: { joiningId: latest, stage } };
}

/**
 * Gives the one in the seat what an approved liability on an earlier payout leaves of the seat's one full amount (T-2545b,
 * D-22551): A keeps ₹10,000 of ₹30,000, so C, whose own payout was cancelled when it was linked, is raised one again, less
 * the ₹10,000; a payout paid in part before the link goes up to the rest (`returnSeatShare`). It is to be approved again.
 * Called under `lockSeatOf`. With `dropped` the latest joining has dropped already, so the order of deciding and dropping
 * does not change what the seat pays: the caller (`settleRestAfterDrop`) then applies the client's drop rule to the rest, and
 * `settled` says what that rule takes of a payout whose own drop was settled before (`returnSeatShare`).
 */
export async function giveSeatRest(
  tx: Prisma.TransactionClient,
  latestJoiningId: string,
  userId: string,
  opts: { dropped?: boolean; settled?: DropShare } = {},
): Promise<void> {
  const dropped = opts.dropped === true;
  await raiseForJoining(
    tx,
    dropped
      ? { id: latestJoiningId }
      : { AND: [{ id: latestJoiningId }, JOINED_JOINING] },
    userId,
    // The month's slab count did not change, so no other row of it does.
    { rest: { dropped }, settleMonth: false },
  );
  await returnSeatShare(tx, { id: latestJoiningId }, userId, opts.settled);
}

/**
 * Settles the payouts of whoever took the seat after the replacement just linked (T-2545e): C to D was linked first, then A
 * to C, so D's payout was never weighed against A's. Nearest first, each by the rule of a link: cancelled when those before
 * it pay the full amount, else reduced to the rest. Money paid stays, and `capEarlierPayouts` then takes it off the others.
 */
export async function settleLaterPayouts(
  tx: Prisma.TransactionClient,
  replacementJoiningId: string,
  userId: string,
): Promise<void> {
  for (const id of await takenAfter(tx, replacementJoiningId)) {
    if (await seatIsFull(tx, await earlierSeatJoinings(tx, id))) {
      await cancelReplacementPayout(tx, id, userId);
    } else {
      await reduceReplacementPayout(tx, id, userId);
    }
  }
}

/**
 * Caps what the earlier candidates of a seat are still paid when the replacement just linked was paid already (T-2545,
 * D-22545): together with what is paid on the replacement they keep no more than one full amount, that of the nearest
 * payout before it. Called after the replacement's own payout was brought down as far as it goes. The nearest payout that
 * still owes gives it up first; what was paid stays paid, and when nothing owes any more an event says so. It works from
 * what stands now, so a second call changes nothing. A replacement with nothing paid needs none of it. Anyone who took the
 * seat after the replacement is asked the same, in turn (T-2545e); their own link already told what could not be given up.
 */
export async function capEarlierPayouts(
  tx: Prisma.TransactionClient,
  replacementJoiningId: string,
  userId: string,
): Promise<void> {
  await capBefore(tx, replacementJoiningId, userId, { tellAll: true });
  for (const id of await takenAfter(tx, replacementJoiningId)) {
    await capBefore(tx, id, userId, { tellAll: false });
  }
}

/** `capEarlierPayouts` for one paid joining; `tellAll` writes the event when nobody has anything left to give up. */
async function capBefore(
  tx: Prisma.TransactionClient,
  joiningId: string,
  userId: string,
  opts: { tellAll: boolean },
): Promise<void> {
  const earlier = await earlierSeatJoinings(tx, joiningId);
  if (earlier.length === 0) return;
  const seat = [joiningId, ...earlier];
  await lockSeatPayouts(tx, seat);
  const rows = await tx.vendorPayout.findMany({
    where: { joiningId: { in: seat }, status: { not: 'CANCELLED' } },
    select: SEAT_MONEY_SELECT,
    // A joining has one payout not cancelled (partial unique index).
    take: seat.length,
  });
  const own = rows.find((row) => row.joiningId === joiningId);
  // Paid money an approved liability claws back is not kept.
  const paidPaise = own ? Math.min(own.paidPaise, seatMoney(own).keptPaise) : 0;
  const before = earlier.flatMap((id) =>
    rows.filter((row) => row.joiningId === id),
  );
  if (paidPaise === 0 || before.length === 0) return;
  const kept = before.reduce((sum, row) => sum + seatMoney(row).keptPaise, 0);
  let over = kept + paidPaise - seatMoney(before[0]).fullPaise;
  if (over <= 0) return;
  const owing = before.filter((row) => openOf(row) > 0);
  if (owing.length === 0 && !opts.tellAll) return;
  const targets = owing.length > 0 ? owing : before.slice(0, 1);
  for (const [i, row] of targets.entries()) {
    // Only the last one says what nobody could give up.
    const wanted = i < targets.length - 1 ? Math.min(over, openOf(row)) : over;
    await takeOff(tx, row, wanted, PAID_CUT, userId);
    over -= wanted;
  }
}

/**
 * Brings the payout of a just linked replacement to the rest of one full amount (T-2545, D-22545), when no payout of
 * the seat stands (`originalPayoutStands` is false) but an approved Pro rata liability left an earlier one something:
 * ₹10,000 kept of ₹30,000 leaves the replacement ₹20,000. The same for a replacement from another vendor (assumed
 * default, the Owner may revise). It takes nothing off when nothing is kept (never paid, cancelled, or a Zero liability
 * took it all). A replacement with no payout yet is raised one when its percent-of-revenue term can be priced on the line
 * the seat is billed on: at its move to Joined it replaced nobody yet, and the client may never be billed for it again.
 */
export async function reduceReplacementPayout(
  tx: Prisma.TransactionClient,
  replacementJoiningId: string,
  userId: string,
): Promise<void> {
  const own = await tx.vendorPayout.findFirst({
    where: { joiningId: replacementJoiningId, status: { not: 'CANCELLED' } },
    select: {
      id: true,
      liabilities: {
        where: { status: 'APPROVED' },
        select: { amountPaise: true },
      },
    },
  });
  if (!own) {
    await raiseForJoining(
      tx,
      { AND: [{ id: replacementJoiningId }, JOINED_JOINING] },
      userId,
      { linked: true },
    );
    return;
  }
  const kept = await keptOnSeat(
    tx,
    await earlierSeatJoinings(tx, replacementJoiningId),
  );
  if (kept.paise === 0) return;
  await reduceForSeat(tx, own.id, kept, userId, {
    settledPaise: sumPaise(own.liabilities),
  });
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

/** The note of a payout put back when someone moved out of Joined is dropped (T-2549). */
export const LEFT_JOINED_RESTORED_NOTE =
  "The candidate had joined, was moved back and is now dropped, so this follows the client's drop payout rule like any drop after joining.";

/**
 * Puts back the payout that a move out of Joined cancelled (`cancelDuePayout`), when that candidate is dropped afterwards
 * (T-2549, D-22549), and stamps money already paid (`flagDropInPeriod`): the drop is then decided as one straight from
 * Joined. The newest one comes back as `DUE` at the amount and days it was raised with, to be approved again; none does
 * while a live payout stands on the joining, or when it was cancelled for another reason. One cancelled at the link, because
 * an earlier payout stood, gets the rest of the seat when a liability cut that one while they were away (T-2545b). One that
 * the approved liability of an earlier drop left nothing of comes back too (`reviveSettledPayout`, T-2551a).
 */
export async function restoreLeftPayout(
  tx: Prisma.TransactionClient,
  submissionId: string,
  userId: string,
): Promise<void> {
  const joining = { submissionId };
  // Dropped, moved to an earlier stage and dropped again without a return: the rule is worked out afresh (T-2545b).
  await undoSettledDrops(tx, joining, userId, { byHand: false });
  const live = await tx.vendorPayout.findFirst({
    where: { joining, status: { not: 'CANCELLED' } },
    select: { id: true },
  });
  const left = live
    ? null
    : await tx.vendorPayout.findFirst({
        where: {
          joining,
          status: 'CANCELLED',
          cancelledReason: LEFT_JOINED_REASON,
        },
        select: { id: true },
        orderBy: { code: 'desc' },
      });
  if (left) {
    const { count } = await tx.vendorPayout.updateMany({
      where: { id: left.id, status: 'CANCELLED' },
      data: {
        status: 'DUE',
        cancelledReason: null,
        approvedAt: null,
        approvedById: null,
        heldAt: null,
        heldById: null,
        holdReason: null,
      },
    });
    if (count === 0) throw new ConflictException(PAYOUT_CHANGED);
    await tx.vendorPayoutEvent.create({
      data: {
        payoutId: left.id,
        kind: 'RELEASED',
        fromStatus: 'CANCELLED',
        toStatus: 'DUE',
        note: LEFT_JOINED_RESTORED_NOTE,
        byId: userId,
      },
      select: { id: true },
    });
  } else if (live || !(await reviveSettledPayout(tx, joining, userId))) {
    await giveRestAfterLeaving(tx, submissionId, userId);
  }
  await flagDropInPeriod(tx, submissionId, await dropDayOf(tx, submissionId));
}

/**
 * Brings back the payout that the drop rule's approved liability cancelled, because nothing was left of it (a Zero client,
 * or Pro rata on the joining day), when the person is dropped again without a return to Joined (T-2551a, D-22551 line 15):
 * the liability is undone (`undoLiability`), so the new drop is worked out on the full amount and the new day. Not while
 * somebody else has the seat: the earlier drop stands then. Nor when a person cancelled it, or it is not the newest one.
 * Returns whether one came back.
 */
async function reviveSettledPayout(
  tx: Prisma.TransactionClient,
  joining: { submissionId: string },
  userId: string,
): Promise<boolean> {
  // Only the newest: one a return, a link or a person put another payout after has had its turn, and that one's end stands.
  const last = await tx.vendorPayout.findFirst({
    where: { joining },
    select: {
      id: true,
      joiningId: true,
      status: true,
      cancelledReason: true,
      liabilities: {
        where: { status: 'APPROVED', note: { in: [...DROP_RULE_NOTES] } },
        select: { id: true },
      },
    },
    orderBy: { code: 'desc' },
  });
  const liability = last?.liabilities[0];
  if (
    !last ||
    !liability ||
    last.status !== 'CANCELLED' ||
    last.cancelledReason !== HELD_BACK_WHOLE_REASON
  ) {
    return false;
  }
  if ((await laterSeatJoinings(tx, last.joiningId)).length > 0) return false;
  // An earlier payout that pays the seat in full leaves nothing to it; a return may have raised no newer one to say so.
  const earlier = await earlierSeatJoinings(tx, last.joiningId);
  if (earlier.length > 0 && (await seatIsFull(tx, earlier))) return false;
  await lockVendorsOf(tx, [last.joiningId]);
  await lockSeatPayouts(tx, [last.joiningId, ...earlier]);
  await undoLiability(tx, liability.id, last.id, userId);
  return true;
}

/**
 * The rest of the seat for a replacement moved back from Joined and dropped now (T-2545b), when an earlier payout was cut by
 * an approved liability while they were at an earlier stage: approved before they left, it would have been theirs. Only who
 * is in the seat now, and only when the seat, not a person, cancelled their own payout, or it was paid in part.
 */
async function giveRestAfterLeaving(
  tx: Prisma.TransactionClient,
  submissionId: string,
  userId: string,
): Promise<void> {
  const joining = await tx.joining.findUnique({
    where: { submissionId },
    select: { id: true },
  });
  if (!joining) return;
  const earlier = await earlierSeatJoinings(tx, joining.id);
  if (earlier.length === 0) return;
  if ((await laterSeatJoinings(tx, joining.id)).length > 0) return;
  const cut = await tx.vendorPayoutLiability.count({
    where: { status: 'APPROVED', payout: { joiningId: { in: earlier } } },
  });
  if (cut === 0) return;
  const own = await tx.vendorPayout.findFirst({
    where: { joiningId: joining.id },
    select: { status: true, cancelledReason: true },
    orderBy: { code: 'desc' },
  });
  if (
    !own ||
    (own.status === 'CANCELLED' &&
      own.cancelledReason !== REPLACEMENT_SEAT_REASON)
  ) {
    return;
  }
  // The drop rule is applied to it by the drop itself (`applyDropPayoutRule`), which follows.
  await giveSeatRest(tx, joining.id, userId, { dropped: true });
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
  // A closure-slab placement moved into another month: the vendor row lock first, the order `raiseForJoining` takes.
  const slab = await slabMoveOf(tx, move);
  if (slab) {
    await lockVendor(tx, slab.vendorId);
  }
  await moveDueDays(tx, move);
  if (slab) await resettleSlabMove(tx, move, slab);
}

type SlabMove = {
  requirementId: string;
  vendorId: string;
  term: NonNullable<Awaited<ReturnType<typeof jdTermFor>>>;
};

/**
 * The closure slab of a joining whose date moved into another India month, or null: the joining counts (Joined now,
 * `JOINED_JOINING`), its candidate has a vendor, and the job's own term for that vendor is a closure slab (T-2155).
 */
async function slabMoveOf(
  tx: Prisma.TransactionClient,
  move: JoiningMove,
): Promise<SlabMove | null> {
  if (move.from.slice(0, 7) === move.to.slice(0, 7)) return null;
  const joining = await tx.joining.findFirst({
    where: { AND: [{ id: move.joiningId }, JOINED_JOINING] },
    select: {
      submission: {
        select: {
          requirementId: true,
          candidate: { select: { vendorId: true } },
        },
      },
    },
  });
  const vendorId = joining?.submission.candidate.vendorId;
  if (!joining || !vendorId) return null;
  const term = await jdTermFor(tx, joining.submission.requirementId, vendorId);
  if (term?.kind !== 'CLOSURE_SLAB') return null;
  return { requirementId: joining.submission.requirementId, vendorId, term };
}

/**
 * Re-settles a closure slab after its joining moved into another month (the payout audit), under the vendor row lock.
 * The new month counts the joining now (its date is already written): its own live slab payout takes that month's tier
 * rate (`setSlabPrice` with `lower`: it changes month, so it may go down, never below 1 paisa and never once anything is
 * paid or a liability stands; a `PAID` row is never touched), or, with no payout yet (below the first tier in the old
 * month), it is raised now (`raiseForJoining`, which settles the month itself). The new month's other rows are topped up
 * to the rate (`settleSlabMonth`). The old month is re-settled at the rate it still reaches, which only raises or tops
 * up: the documented rule that the rate only goes up within a month, so the joining leaving it never lowers the others.
 */
async function resettleSlabMove(
  tx: Prisma.TransactionClient,
  move: JoiningMove,
  slab: SlabMove,
): Promise<void> {
  const rateIn = async (day: string) =>
    jdTermAmountPaise(slab.term, {
      joiningsInMonth: await slabJoiningsInMonth(
        tx,
        slab.requirementId,
        slab.vendorId,
        day,
      ),
      revenuePaise: 0,
    });
  const newRate = await rateIn(move.to);
  const live = await tx.vendorPayout.findFirst({
    where: { joiningId: move.joiningId, status: { not: 'CANCELLED' } },
    select: { id: true, status: true, jdTermKind: true },
  });
  if (!live) {
    // Raises and settles the new month when the tier is reached; nothing below it.
    await raiseForJoining(tx, { id: move.joiningId }, move.userId);
  } else {
    if (live.status === 'DUE' && live.jdTermKind === 'CLOSURE_SLAB') {
      if (newRate < 1) {
        // The new month pays nothing for this count (below the first tier): no row, as at a raise (D-22155).
        await cancelBelowSlabTier(tx, live.id, move.userId);
      } else {
        await setSlabPrice(tx, live.id, newRate, move.userId, {
          lower: true,
          reason: SLAB_MONTH_REASON,
        });
      }
    }
    if (newRate >= 1) {
      await settleSlabMonth(
        tx,
        {
          joiningId: move.joiningId,
          requirementId: slab.requirementId,
          vendorId: slab.vendorId,
          joiningDay: move.to,
          ratePaise: newRate,
        },
        move.userId,
      );
    }
  }
  const oldRate = await rateIn(move.from);
  if (oldRate >= 1) {
    await settleSlabMonth(
      tx,
      {
        joiningId: move.joiningId,
        requirementId: slab.requirementId,
        vendorId: slab.vendorId,
        joiningDay: move.from,
        ratePaise: oldRate,
      },
      move.userId,
    );
  }
}

/** Why a closure-slab payout is cancelled when its joining moves into a month that does not reach the first tier. */
export const SLAB_BELOW_TIER_REASON =
  "The joining date moved to another month whose joinings on the job do not reach the closure slab's first tier, so no payout is owed.";

/**
 * Cancels the moved joining's slab payout when its new month pays nothing for the count (the payout audit, the raise's
 * own rule: below the first tier there is no row): only a `DUE` row with nothing paid and no live liability, guarded on
 * the same, with the reason, a CANCELLED event and the vendor's notice. A paid or part-paid row is never touched.
 */
async function cancelBelowSlabTier(
  tx: Prisma.TransactionClient,
  id: string,
  userId: string,
): Promise<void> {
  const liability = await tx.vendorPayoutLiability.findFirst({
    where: { payoutId: id, status: { not: 'REJECTED' } },
    select: { id: true },
  });
  if (liability) return;
  const { count } = await tx.vendorPayout.updateMany({
    where: { id, status: 'DUE', paidPaise: 0 },
    data: { status: 'CANCELLED', cancelledReason: SLAB_BELOW_TIER_REASON },
  });
  if (count === 0) return;
  const event = await tx.vendorPayoutEvent.create({
    data: {
      payoutId: id,
      kind: 'CANCELLED',
      fromStatus: 'DUE',
      toStatus: 'CANCELLED',
      note: SLAB_BELOW_TIER_REASON,
      byId: userId,
    },
    select: { id: true },
  });
  await notifyVendorPayoutChange(tx, id, {
    kind: 'CANCELLED_SLAB',
    eventId: event.id,
  });
}

/** The due day, replacement end and seat day of the joining's payouts follow its moved date (T-764, T-1211). */
async function moveDueDays(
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
