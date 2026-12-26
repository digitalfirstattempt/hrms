import { Logger } from '@nestjs/common';
import {
  ONBOARDING_PERSON,
  onboardingOwnerOf,
} from '../clients/onboarding-owner.js';
import { createNotifications } from '../common/create-notifications.js';
import { fromDbDate, sentenceDay } from '../common/date-only.js';
import { audienceIds } from '../common/notification-audience.js';
import {
  isInsideReplacementPeriod,
  replacementPeriodEnd,
} from '../common/replacement-period.js';
import { earlierSeatJoinings } from '../common/seat-chain.js';
import { everJoined } from '../common/joined-joining.js';
import { LIVE_SUBMISSION } from '../common/live-submission.js';
import {
  hiddenFromLead,
  JOB_TEAM_SELECT,
  jobTeamOf,
} from '../common/vendor-row-lead.js';
import type { Prisma } from '../generated/prisma/client.js';
import {
  applyDropIncentiveRule,
  DROP_DAY_OUTSIDE_NOTE,
  holdDroppedIncentives,
  recutDropRuleIncentives,
  undoDropRuleCuts,
  releaseIncentiveHold,
  type DropIncentiveOutcome,
} from '../incentives/incentive-sync.js';
import {
  presetDropLiability,
  type DropPayoutOutcome,
} from '../vendor-payouts/payout-drop-rule.js';
import {
  DROP_DAY_CORRECTED_NOTE,
  DROP_RULE_FULL_PAYOUT_NOTE,
  holdDroppedPayout,
  keepWholePayout,
  rejectDropRuleLiabilities,
  releaseDropHold,
} from '../vendor-payouts/payout-sync.js';
import {
  openReplacementCase,
  type CaseOpening,
  type DroppedPlacement,
} from './replacement-cases.service.js';

/**
 * A drop after joining (T-2365, D-22365). `MOVE` is the stage move to Dropped of someone who had joined, straight from Joined or
 * from an earlier stage they were moved back to (T-2549, D-22549); `DROP_DAY` is a later correction
 * of the drop day on a joining whose candidate dropped after joining (`PATCH /joinings/:id`).
 */
export type DropAfterJoining = {
  submissionId: string;
  /** The person who recorded the drop: opens the case, never told about their own drop. */
  changedById: string;
  trigger: 'MOVE' | 'DROP_DAY';
  now: Date;
};

const logger = new Logger('DropAfterJoining');

export function droppedMessage(
  mover: string,
  candidate: string,
  client: string,
  dropDay: string | null,
): string {
  const on = dropDay ? ` on ${sentenceDay(dropDay)}` : '';
  return `${mover} recorded that ${candidate} dropped after joining ${client}${on}.`;
}

export function caseOpenedMessage(
  mover: string,
  candidate: string,
  client: string,
  dropDay: string | null,
  deadlineOn: string,
): string {
  return `${droppedMessage(mover, candidate, client, dropDay)} The drop is inside the replacement period, so a replacement case is open until ${sentenceDay(deadlineOn)}.`;
}

/**
 * The people told of a drop after joining (T-2365, D-22365): the recruiter who owns the submission and their manager
 * (`reportsToId`), the candidate's vendor's mapped recruiter (`vendors.recruiterId`, T-2045) and their manager, and the
 * client's onboarding owner (`onboardingOwnerOf`), then the agency's Accounts (`accountsIds`, T-2435, CH-07, D-22435:
 * they raise the credit note and the payout liability). Each once, never the mover; a missing person is skipped. The caller
 * leaves out a manager who is a Team Lead a vendor's candidate is hidden from (`toldOf`, T-2486a).
 */
export function dropRecipientIds(input: {
  owner: { id: string; reportsToId: string | null };
  mappedRecruiter: { id: string; reportsToId: string | null } | null;
  onboardingOwnerId: string;
  accountsIds: string[];
  moverId: string;
}): string[] {
  const ids = new Set<string>();
  const add = (id: string | null | undefined) => {
    if (id) ids.add(id);
  };
  add(input.owner.id);
  add(input.owner.reportsToId);
  add(input.mappedRecruiter?.id);
  add(input.mappedRecruiter?.reportsToId);
  add(input.onboardingOwnerId);
  for (const id of input.accountsIds) add(id);
  ids.delete(input.moverId);
  return [...ids];
}

/** The columns `toldOf` reads of a recruiter: the person and who they report to. */
const RECRUITER_LINE = {
  id: true,
  reportsToId: true,
  reportsTo: { select: { id: true, role: true } },
} satisfies Prisma.UserSelect;

/** A recruiter and the manager to tell with them: not a Team Lead a vendor's candidate is hidden from (T-2486a, D-22486a). */
function toldOf(
  recruiter: Prisma.UserGetPayload<{ select: typeof RECRUITER_LINE }>,
  row: Parameters<typeof hiddenFromLead>[1],
): { id: string; reportsToId: string | null } {
  const { id, reportsToId, reportsTo } = recruiter;
  const hidden = reportsTo !== null && hiddenFromLead(reportsTo, row);
  return { id, reportsToId: hidden ? null : reportsToId };
}

/** One savepoint of the drop's transaction; the names are fixed, so the SQL is tagged and holds no input. */
const SAVEPOINTS = {
  drop_case: {
    set: (tx: Prisma.TransactionClient) => tx.$executeRaw`SAVEPOINT drop_case`,
    release: (tx: Prisma.TransactionClient) =>
      tx.$executeRaw`RELEASE SAVEPOINT drop_case`,
    rollback: (tx: Prisma.TransactionClient) =>
      tx.$executeRaw`ROLLBACK TO SAVEPOINT drop_case`,
  },
  drop_payout: {
    set: (tx: Prisma.TransactionClient) =>
      tx.$executeRaw`SAVEPOINT drop_payout`,
    release: (tx: Prisma.TransactionClient) =>
      tx.$executeRaw`RELEASE SAVEPOINT drop_payout`,
    rollback: (tx: Prisma.TransactionClient) =>
      tx.$executeRaw`ROLLBACK TO SAVEPOINT drop_payout`,
  },
  drop_notice: {
    set: (tx: Prisma.TransactionClient) =>
      tx.$executeRaw`SAVEPOINT drop_notice`,
    release: (tx: Prisma.TransactionClient) =>
      tx.$executeRaw`RELEASE SAVEPOINT drop_notice`,
    rollback: (tx: Prisma.TransactionClient) =>
      tx.$executeRaw`ROLLBACK TO SAVEPOINT drop_notice`,
  },
} as const;

/** Runs `work` in a savepoint of the caller's transaction; `keep` decides whether its writes stay. */
export async function inSavepoint<T>(
  tx: Prisma.TransactionClient,
  name: keyof typeof SAVEPOINTS,
  work: () => Promise<T>,
  keep: (result: T) => boolean,
): Promise<T> {
  const savepoint = SAVEPOINTS[name];
  await savepoint.set(tx);
  try {
    const result = await work();
    await (keep(result) ? savepoint.release(tx) : savepoint.rollback(tx));
    return result;
  } catch (error) {
    // A failed rollback must never replace the error that got us here.
    await savepoint.rollback(tx).catch(() => undefined);
    throw error;
  }
}

/** What the client's drop payout rule did on a drop inside the replacement period. */
export type DropRuleOutcome = {
  /** On the joining's own payout; those of the earlier joinings of the seat (T-2546) are not listed. */
  payout: DropPayoutOutcome;
  incentives: DropIncentiveOutcome;
  /** Vendor payout drop holds lifted because the whole payout is kept (the vendor twin of `incentives.released`): Full, or Pro rata on the last day (T-2546). */
  payoutReleased: number;
};

async function dropClientOf(tx: Prisma.TransactionClient, joiningId: string) {
  const { submission } = await tx.joining.findUniqueOrThrow({
    where: { id: joiningId },
    select: {
      submission: {
        select: {
          requirement: {
            select: {
              client: { select: { dropPayoutRule: true, agencyId: true } },
            },
          },
        },
      },
    },
  });
  return submission.requirement.client;
}

/** Presets the rule's vendor liability in its own savepoint: a refused write leaves nothing behind. */
function presetInSavepoint(
  tx: Prisma.TransactionClient,
  client: Awaited<ReturnType<typeof dropClientOf>>,
  placement: DroppedPlacement,
  moverId: string,
  seatJoiningId?: string,
): Promise<DropPayoutOutcome> {
  return inSavepoint(
    tx,
    'drop_payout',
    () =>
      presetDropLiability(tx, {
        rule: client.dropPayoutRule,
        placement,
        recordedBy: { id: moverId, agencyId: client.agencyId },
        ...(seatJoiningId && { seatJoiningId }),
      }),
    (result) => result.status === 'PROPOSED',
  );
}

/**
 * The vendor side of the rule on every payout of the seat the dropped person's money can stand on (T-2546, D-22546): their
 * own, then those of the earlier joinings. What the rule takes nothing off is kept whole (`keepWholePayout`).
 */
async function presetOnSeat(
  tx: Prisma.TransactionClient,
  client: Awaited<ReturnType<typeof dropClientOf>>,
  placement: DroppedPlacement,
  earlier: readonly string[],
  moverId: string,
  opts: { tellVendor: boolean; hold?: boolean },
): Promise<{ payout: DropPayoutOutcome; released: number }> {
  let own: DropPayoutOutcome = { status: 'NONE' };
  let released = 0;
  for (const seatJoiningId of [undefined, ...earlier]) {
    const done = await presetOnPayout(
      tx,
      client,
      placement,
      seatJoiningId,
      moverId,
      opts,
    );
    released += done.released;
    if (!seatJoiningId) own = done.outcome;
  }
  return { payout: own, released };
}

/** `presetOnSeat` for one payout: the dropped person's own, or that of the earlier joining `seatJoiningId`. */
async function presetOnPayout(
  tx: Prisma.TransactionClient,
  client: Awaited<ReturnType<typeof dropClientOf>>,
  placement: DroppedPlacement,
  seatJoiningId: string | undefined,
  moverId: string,
  opts: { tellVendor: boolean; hold?: boolean },
): Promise<{ outcome: DropPayoutOutcome; released: number }> {
  const joiningId = seatJoiningId ?? placement.joiningId;
  const outcome = await presetInSavepoint(
    tx,
    client,
    placement,
    moverId,
    seatJoiningId,
  );
  let released = 0;
  if (outcome.status === 'KEPT_WHOLE') {
    released = await keepWholePayout(tx, joiningId, moverId, {
      tellVendor: opts.tellVendor,
    });
  } else if (outcome.status === 'PROPOSED' && opts.hold) {
    await holdDroppedPayout(tx, joiningId, moverId, {
      ...(seatJoiningId && { earlier: 'PROPOSED' }),
    });
  }
  return { outcome, released };
}

/**
 * Applies the client's drop payout rule to the payout of an earlier candidate of the seat once a liability recorded by hand
 * on it is rejected (T-2545b, D-22551). The replacement dropped while that liability waited, and the rule adds no second
 * one (D-22546), so without this the whole payout would be paid for a seat the client may owe nothing for. Only while the
 * replacement's own case is `OPEN`: what closes it ends the rule. The caller holds the seat's locks (`lockSeatOf`).
 */
export async function applyDropRuleAfterRejection(
  tx: Prisma.TransactionClient,
  seat: { joiningId: string; droppedJoiningId: string },
  userId: string,
  now: Date,
): Promise<void> {
  if (!(await hasOpenCase(tx, seat.droppedJoiningId))) return;
  const opening = await openReplacementCase(
    tx,
    { id: seat.droppedJoiningId },
    userId,
    now,
  );
  if (opening.status !== 'EXISTS') return;
  await presetOnPayout(
    tx,
    await dropClientOf(tx, seat.droppedJoiningId),
    opening.placement,
    seat.joiningId,
    userId,
    { tellVendor: true, hold: true },
  );
}

/** A Pro rata drop on the last day of the period, or later inside it: every day was served, so nothing comes off. */
function servedInFull(placement: DroppedPlacement): boolean {
  const endsOn = replacementPeriodEnd(
    placement.joiningDay,
    placement.replacementDays,
  );
  return (
    placement.dropDay >= endsOn &&
    isInsideReplacementPeriod(placement.dropDay, placement.joiningDay, endsOn)
  );
}

/**
 * Applies the client's drop payout rule to a placement dropped inside its replacement period (T-2367, D-22367, Owner
 * answer 2026-11-26), in the drop's transaction. With `hold` (a case is open for the drop) the vendor payout and the
 * open incentives are first put on the drop's hold (`holdDroppedPayout`, `holdDroppedIncentives`): the hold and the case
 * share one source of the period, so a hold always has a case whose link lifts it. Then the vendor payout gets the
 * liability the rule presets (`presetDropLiability`, `PROPOSED`, in its own savepoint so a refused write leaves nothing
 * behind) and the open incentives are lapsed, cut, or released (`applyDropIncentiveRule`). Under Full (the client pays in
 * full) the vendor's drop hold is lifted too, with a RELEASED event (`DROP_RULE_FULL_PAYOUT_NOTE`), like the incentive
 * side; the vendor is told of neither the hold nor its lift, which cancel out. The same on a Pro rata drop on the last day
 * of the period (T-2546). The seat's money can stand on an earlier joining the dropped person replaced (T-2546, D-22546):
 * its open payout and incentives are held and get the rule with theirs, on the days and the period of the person who
 * dropped. The client fee and its invoices are never
 * touched: Accounts raises a credit note by hand.
 */
export async function applyDropPayoutRule(
  tx: Prisma.TransactionClient,
  placement: DroppedPlacement,
  moverId: string,
  opts: { hold?: boolean } = {},
): Promise<DropRuleOutcome> {
  const client = await dropClientOf(tx, placement.joiningId);
  const earlier = await earlierSeatJoinings(tx, placement.joiningId);
  const full = client.dropPayoutRule === 'FULL';
  const tellVendor =
    !full && !(client.dropPayoutRule === 'PRO_RATA' && servedInFull(placement));
  if (opts.hold) {
    // The rule may have run on this drop already: its case was cancelled by hand and a corrected day opened a new one
    // (T-2546). What nobody approved yet is undone first, so it is never held or cut twice; an approved part stands.
    const joiningIds = [placement.joiningId, ...earlier];
    await rejectDropRuleLiabilities(
      tx,
      { id: { in: joiningIds } },
      moverId,
      DROP_DAY_CORRECTED_NOTE,
    );
    await undoDropRuleCuts(tx, joiningIds, moverId);
    await holdDroppedPayout(tx, placement.joiningId, moverId, { tellVendor });
    for (const joiningId of earlier) {
      await holdDroppedPayout(tx, joiningId, moverId, {
        tellVendor,
        earlier: 'OPEN',
      });
    }
    await holdDroppedIncentives(tx, placement.joiningId, moverId, earlier);
  }
  const { payout, released } = await presetOnSeat(
    tx,
    client,
    placement,
    earlier,
    moverId,
    { tellVendor },
  );
  const payoutReleased = full
    ? await releaseDropHold(tx, { joiningId: placement.joiningId }, moverId, {
        note: DROP_RULE_FULL_PAYOUT_NOTE,
        tellVendor: false,
      })
    : released;
  const incentives = await applyDropIncentiveRule(tx, {
    rule: client.dropPayoutRule,
    joiningId: placement.joiningId,
    joiningDay: placement.joiningDay,
    dropDay: placement.dropDay,
    replacementDays: placement.replacementDays,
    userId: moverId,
    earlier,
  });
  return { payout, incentives, payoutReleased };
}

/**
 * A drop day corrected to another day inside the period while the case is open (the payout audit): the rule is worked
 * out again on the new day. The rule's vendor liability still `PROPOSED` is rejected (`DROP_DAY_CORRECTED_NOTE`) and
 * proposed again through the one writer; an approved one stands (`presetDropLiability` then proposes none). The Pro rata
 * incentive cut is redone on rows not yet approved (`recutDropRuleIncentives`). The hold is left as it is: it is still
 * the same case. A day corrected to the last one of the period takes nothing off, so it lifts the hold (T-2546), and one
 * corrected away from it puts the hold back with the liability. The earlier joinings of the seat follow, as at the drop.
 */
export async function reapplyDropPayoutRule(
  tx: Prisma.TransactionClient,
  placement: DroppedPlacement,
  moverId: string,
): Promise<Omit<DropRuleOutcome, 'payoutReleased'> & { rejected: number }> {
  const client = await dropClientOf(tx, placement.joiningId);
  const earlier = await earlierSeatJoinings(tx, placement.joiningId);
  const rejected = await rejectDropRuleLiabilities(
    tx,
    {
      id:
        earlier.length > 0
          ? { in: [placement.joiningId, ...earlier] }
          : placement.joiningId,
    },
    moverId,
    DROP_DAY_CORRECTED_NOTE,
  );
  const { payout } = await presetOnSeat(
    tx,
    client,
    placement,
    earlier,
    moverId,
    { tellVendor: true, hold: true },
  );
  const incentives = await recutDropRuleIncentives(tx, {
    rule: client.dropPayoutRule,
    joiningId: placement.joiningId,
    joiningDay: placement.joiningDay,
    dropDay: placement.dropDay,
    replacementDays: placement.replacementDays,
    userId: moverId,
    earlier,
  });
  return { payout, incentives, rejected };
}

/**
 * A drop day corrected to a day outside the period while a case is open (the payout audit): no replacement is owed, so
 * the open case is cancelled (guarded on `OPEN`, note `DROP_DAY_OUTSIDE_NOTE`), the drop hold is lifted and the rule's
 * waiting liability rejected (`releaseDropHold`), and the incentives are released and restored (`releaseIncentiveHold`).
 * An approved liability stands. Returns whether a case was cancelled.
 */
async function cancelForDropOutside(
  tx: Prisma.TransactionClient,
  joiningId: string,
  moverId: string,
  now: Date,
): Promise<boolean> {
  const { count } = await tx.replacementCase.updateMany({
    where: { originalJoiningId: joiningId, status: 'OPEN' },
    data: {
      status: 'CANCELLED',
      note: DROP_DAY_OUTSIDE_NOTE,
      closedById: moverId,
      closedAt: now,
    },
  });
  if (count === 0) return false;
  await releaseDropHold(tx, { joiningId }, moverId, {
    note: DROP_DAY_OUTSIDE_NOTE,
  });
  await releaseIncentiveHold(tx, { joiningId }, moverId, DROP_DAY_OUTSIDE_NOTE);
  return true;
}

/** Whether the joining has a case still `OPEN` (one a replacement's link can close, lifting the hold). */
async function hasOpenCase(
  tx: Prisma.TransactionClient,
  joiningId: string,
): Promise<boolean> {
  const open = await tx.replacementCase.findFirst({
    where: { originalJoiningId: joiningId, status: 'OPEN' },
    select: { id: true },
  });
  return open !== null;
}

/**
 * Writes the drop notice; the case, when one opened, decides the kind and the link for the line. The agency's active
 * Accounts (T-2435, D-22435) always get the plain `CANDIDATE_DROPPED_AFTER_JOINING` (mutable, no amount, opens
 * `/joinings?view=dropped`), also when a case opened: the required case notice stays with the people who work it. A
 * person on the line who is also in Accounts keeps the line's kind.
 */
async function notifyDrop(
  tx: Prisma.TransactionClient,
  drop: DropAfterJoining,
  opening: CaseOpening,
): Promise<void> {
  const submission = await tx.submission.findUniqueOrThrow({
    where: { id: drop.submissionId },
    select: {
      owner: { select: RECRUITER_LINE },
      joining: { select: { droppedOn: true } },
      candidate: {
        select: {
          name: true,
          vendorId: true,
          vendor: { select: { recruiter: { select: RECRUITER_LINE } } },
        },
      },
      requirement: {
        select: {
          ...JOB_TEAM_SELECT,
          client: {
            select: {
              name: true,
              agencyId: true,
              managerId: true,
              onboardingOwner: { select: ONBOARDING_PERSON },
              agency: {
                select: { onboardingOwner: { select: ONBOARDING_PERSON } },
              },
            },
          },
        },
      },
    },
  });
  const { client } = submission.requirement;
  const row = {
    vendorId: submission.candidate.vendorId,
    jobTeam: jobTeamOf(submission.requirement),
  };
  const mapped = submission.candidate.vendor?.recruiter;
  const accountsIds = await audienceIds(
    tx,
    { id: drop.changedById, agencyId: client.agencyId },
    { role: 'ACCOUNTS' },
  );
  const line = {
    owner: toldOf(submission.owner, row),
    mappedRecruiter: mapped ? toldOf(mapped, row) : null,
    onboardingOwnerId: onboardingOwnerOf(
      client.managerId,
      client.onboardingOwner,
      client.agency.onboardingOwner,
    ),
    moverId: drop.changedById,
  };
  const lineIds = new Set(dropRecipientIds({ ...line, accountsIds: [] }));
  const ids = dropRecipientIds({ ...line, accountsIds });
  if (ids.length === 0) return;
  const [mover, recipients] = await Promise.all([
    tx.user.findUniqueOrThrow({
      where: { id: drop.changedById },
      select: { name: true },
    }),
    tx.user.findMany({
      where: { archivedAt: null, agencyId: client.agencyId, id: { in: ids } },
      select: { id: true },
    }),
  ]);
  const droppedOn = submission.joining?.droppedOn;
  const dropDay = droppedOn ? fromDbDate(droppedOn) : null;
  const candidate = submission.candidate.name;
  const opened = opening.status === 'OPENED';
  const message = opened
    ? caseOpenedMessage(
        mover.name,
        candidate,
        client.name,
        dropDay,
        opening.deadlineOn,
      )
    : droppedMessage(mover.name, candidate, client.name, dropDay);
  await createNotifications(
    tx,
    recipients.map((r) => ({
      userId: r.id,
      kind:
        opened && lineIds.has(r.id)
          ? ('REPLACEMENT_CASE_OPENED' as const)
          : ('CANDIDATE_DROPPED_AFTER_JOINING' as const),
      message,
    })),
  );
}

/**
 * What a drop after joining does in the drop's own transaction (T-2365, D-22365, Owner note 2026-11-26): opens the
 * replacement case when the drop day is inside the replacement period (`openReplacementCase`: the rate snapshot's or
 * approved JD's days; deadline today plus the JD's, else the client's, deadline days; `openedById` = the mover), never a
 * second one, and tells the people on the placement and the agency's Accounts. The hold follows the case (the payout
 * audit: one source of the period): when a case opened, or on a move a case for the joining is still `OPEN` (a drop
 * after a return to Joined), the vendor payout and incentives are held and the client's drop payout rule applied
 * (`applyDropPayoutRule`, T-2367, D-22367); a drop no case can open for holds nothing. A `DROP_DAY` correction acts only
 * on a candidate who had joined (`everJoined`, T-2549: also one moved back before the drop): into the period it opens the case and holds; inside it
 * with the case open it works the rule out again on the new day (`reapplyDropPayoutRule`); out of it with the case open
 * it cancels the case and lifts the hold (`cancelForDropOutside`). It tells people only when it opened a case. The notice
 * is best effort (the caller holds `lockDropCases`, so whether the case is open is read after a link that ran at the same
 * moment, T-2546): it runs in its own savepoint and a failure is logged, never fails the drop.
 */
export async function onDropAfterJoining(
  tx: Prisma.TransactionClient,
  drop: DropAfterJoining,
): Promise<CaseOpening | null> {
  if (
    drop.trigger === 'DROP_DAY' &&
    !(await everJoined(tx, drop.submissionId))
  ) {
    return null;
  }
  const opening = await inSavepoint(
    tx,
    'drop_case',
    () =>
      openReplacementCase(
        tx,
        { submissionId: drop.submissionId, submission: LIVE_SUBMISSION },
        drop.changedById,
        drop.now,
      ),
    // Only an opened case wrote anything; a refusal or a lost race (an aborted insert) is rolled back.
    (result) => result.status === 'OPENED',
  );
  if (opening.status === 'OPENED') {
    // Inside the period (the case opened): hold, then the client's drop payout rule, once per drop (T-2367, D-22367).
    await applyDropPayoutRule(tx, opening.placement, drop.changedById, {
      hold: true,
    });
  } else if (
    opening.status === 'EXISTS' &&
    (await hasOpenCase(tx, opening.placement.joiningId))
  ) {
    if (drop.trigger === 'MOVE') {
      // Dropped again while the earlier case is open: the return to Joined lifted the hold and undid the rule.
      await applyDropPayoutRule(tx, opening.placement, drop.changedById, {
        hold: true,
      });
    } else {
      await reapplyDropPayoutRule(tx, opening.placement, drop.changedById);
    }
  } else if (
    drop.trigger === 'DROP_DAY' &&
    opening.status === 'REFUSED' &&
    opening.outsideClause
  ) {
    await cancelForDropOutside(
      tx,
      opening.joiningId,
      drop.changedById,
      drop.now,
    );
  }
  if (drop.trigger === 'DROP_DAY' && opening.status !== 'OPENED') {
    return opening;
  }
  try {
    await inSavepoint(
      tx,
      'drop_notice',
      () => notifyDrop(tx, drop, opening),
      () => true,
    );
  } catch (error) {
    logger.error(
      `Could not tell people of the drop of submission ${drop.submissionId}`,
      error instanceof Error ? error.stack : undefined,
    );
  }
  return opening;
}
