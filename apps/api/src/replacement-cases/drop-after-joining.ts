import { Logger } from '@nestjs/common';
import {
  ONBOARDING_PERSON,
  onboardingOwnerOf,
} from '../clients/onboarding-owner.js';
import { createNotifications } from '../common/create-notifications.js';
import { fromDbDate, sentenceDay } from '../common/date-only.js';
import { audienceIds } from '../common/notification-audience.js';
import { LIVE_SUBMISSION } from '../common/live-submission.js';
import type { Prisma } from '../generated/prisma/client.js';
import {
  applyDropIncentiveRule,
  type DropIncentiveOutcome,
} from '../incentives/incentive-sync.js';
import {
  presetDropLiability,
  type DropPayoutOutcome,
} from '../vendor-payouts/payout-drop-rule.js';
import {
  openReplacementCase,
  type CaseOpening,
  type DroppedPlacement,
} from './replacement-cases.service.js';

/**
 * A drop after joining (T-2365, D-22365). `MOVE` is the stage move Joined to Dropped; `DROP_DAY` is a later correction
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
 * they raise the credit note and the payout liability). Each once, never the mover; a missing person is skipped.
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
  payout: DropPayoutOutcome;
  incentives: DropIncentiveOutcome;
};

/**
 * Applies the client's drop payout rule to a placement dropped inside its replacement period (T-2367, D-22367, Owner
 * answer 2026-11-26), in the drop's transaction: the vendor payout gets the liability the rule presets
 * (`presetDropLiability`, `PROPOSED`, in its own savepoint so a refused write leaves nothing behind) and the open
 * incentives are lapsed, cut, or (Full, T-2367aa) released from the drop's hold (`applyDropIncentiveRule`). The client fee and its invoices are never touched:
 * Accounts raises a credit note by hand.
 */
export async function applyDropPayoutRule(
  tx: Prisma.TransactionClient,
  placement: DroppedPlacement,
  moverId: string,
): Promise<DropRuleOutcome> {
  const { submission } = await tx.joining.findUniqueOrThrow({
    where: { id: placement.joiningId },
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
  const { client } = submission.requirement;
  const payout = await inSavepoint(
    tx,
    'drop_payout',
    () =>
      presetDropLiability(tx, {
        rule: client.dropPayoutRule,
        placement,
        recordedBy: { id: moverId, agencyId: client.agencyId },
      }),
    (result) => result.status === 'PROPOSED',
  );
  const incentives = await applyDropIncentiveRule(tx, {
    rule: client.dropPayoutRule,
    joiningId: placement.joiningId,
    joiningDay: placement.joiningDay,
    dropDay: placement.dropDay,
    replacementDays: placement.replacementDays,
    userId: moverId,
  });
  return { payout, incentives };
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
      owner: { select: { id: true, reportsToId: true } },
      joining: { select: { droppedOn: true } },
      candidate: {
        select: {
          name: true,
          vendor: {
            select: { recruiter: { select: { id: true, reportsToId: true } } },
          },
        },
      },
      requirement: {
        select: {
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
  const accountsIds = await audienceIds(
    tx,
    { id: drop.changedById, agencyId: client.agencyId },
    { role: 'ACCOUNTS' },
  );
  const line = {
    owner: submission.owner,
    mappedRecruiter: submission.candidate.vendor?.recruiter ?? null,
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
 * second one, and tells the people on the placement and the agency's Accounts. A `DROP_DAY` correction acts only on a candidate whose latest
 * move to Dropped came from Joined, and tells people only when it opened a case. The notice is best effort: it runs in
 * its own savepoint and a failure is logged, never fails the drop. The payout hold is `syncVendorPayout`'s; when the case
 * opens, the client's drop payout rule then presets the vendor liability and lapses or cuts the incentives
 * (`applyDropPayoutRule`, T-2367, D-22367).
 */
export async function onDropAfterJoining(
  tx: Prisma.TransactionClient,
  drop: DropAfterJoining,
): Promise<CaseOpening | null> {
  if (drop.trigger === 'DROP_DAY') {
    const lastDrop = await tx.submissionStageChange.findFirst({
      where: { submissionId: drop.submissionId, toStage: 'DROPPED' },
      select: { fromStage: true },
      orderBy: { createdAt: 'desc' },
    });
    if (lastDrop?.fromStage !== 'JOINED') return null;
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
  if (drop.trigger === 'DROP_DAY' && opening.status !== 'OPENED') {
    return opening;
  }
  // Inside the period (the case opened): the client's drop payout rule, once per drop (T-2367, D-22367).
  if (opening.status === 'OPENED') {
    await applyDropPayoutRule(tx, opening.placement, drop.changedById);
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
