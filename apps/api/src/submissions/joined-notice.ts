import type { Stage } from '@fa/shared';
import { createNotifications } from '../common/create-notifications.js';
import { audienceIds } from '../common/notification-audience.js';
import {
  hiddenFromLead,
  JOB_TEAM_SELECT,
  jobTeamOf,
} from '../common/vendor-row-lead.js';
import {
  ONBOARDING_PERSON,
  onboardingOwnerOf,
} from '../clients/onboarding-owner.js';
import type { Prisma } from '../generated/prisma/client.js';

type StageMove = {
  submissionId: string;
  from: Stage;
  to: Stage;
  /** The person who moved the candidate; never told about their own move. */
  changedById: string;
};

export function joinedMessage(
  name: string,
  candidate: string,
  client: string,
): string {
  return `${name} marked ${candidate} as joined at ${client}.`;
}

export function selectedMessage(
  name: string,
  candidate: string,
  client: string,
): string {
  return `${name} selected ${candidate} at ${client}. Start the onboarding and the joining kit.`;
}

/** The handoff the onboarding person gets on a move to Selected (T-2157, Excel FLOW-036), shown as a popup in the app. */
export function handoffMessage(
  name: string,
  candidate: string,
  client: string,
): string {
  return `${name} selected ${candidate} at ${client}. You are the onboarding person: follow up and confirm whether they join.`;
}

type Above = { id: string; role: string; reportsTo?: Above | null };

/** The owner's reporting line, up to the three levels Recruiter, Team Lead, Manager, Owner can span. */
function chainIds(person: Above | null | undefined, role: string): string[] {
  const ids: string[] = [];
  for (let up = person; up; up = up.reportsTo) {
    if (up.role === role) ids.push(up.id);
  }
  return ids;
}

/**
 * The notice a move to Joined sends (T-911, F-178), and a move to Selected (T-1649, FLOW-036), in the move's own
 * transaction. The onboarding owner (T-1715, D-2191: the client's named one, else the agency's default, else the
 * client's Manager, see `onboardingOwnerOf`) gets it with the rest of the line. It goes only to
 * people whose data scope already reaches the submission (`submissionScope`) and who sit on its
 * reporting line: the recruiter who owns it, that recruiter's Team Lead (on a vendor's candidate only when put on the job,
 * T-2486a, D-22486a), the client's Manager and the
 * Owner above them. On a move to Joined (not Selected) the active Accounts of the client's agency are told too
 * (T-2435, CH-07, D-22435: they raise the invoice and the payout); the text carries no amount. The caller is left
 * out and archived people and other agencies are skipped. Every other move does nothing.
 */
export async function notifyJoined(
  tx: Prisma.TransactionClient,
  move: StageMove,
): Promise<void> {
  if (move.to !== 'JOINED' && move.to !== 'SELECTED') return;
  const above = { select: { id: true, role: true } };
  const submission = await tx.submission.findUniqueOrThrow({
    where: { id: move.submissionId },
    select: {
      owner: {
        select: {
          id: true,
          role: true,
          reportsTo: {
            select: {
              ...above.select,
              reportsTo: {
                select: {
                  ...above.select,
                  reportsTo: { select: above.select },
                },
              },
            },
          },
        },
      },
      candidate: { select: { name: true, vendorId: true } },
      requirement: {
        select: {
          ...JOB_TEAM_SELECT,
          client: {
            select: {
              name: true,
              managerId: true,
              agencyId: true,
              manager: { select: { reportsTo: { select: above.select } } },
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
  const onboarding = onboardingOwnerOf(
    client.managerId,
    client.onboardingOwner,
    client.agency.onboardingOwner,
  );
  const ids = new Set([
    submission.owner.id,
    client.managerId,
    onboarding,
    ...chainIds(submission.owner.reportsTo, 'TL')
      .slice(0, 1)
      .filter((id) => !hiddenFromLead({ id, role: 'TL' }, row)),
    ...chainIds(submission.owner.reportsTo, 'BOSS'),
    ...chainIds(client.manager.reportsTo, 'BOSS'),
  ]);
  if (move.to === 'JOINED') {
    const accounts = await audienceIds(
      tx,
      { id: move.changedById, agencyId: client.agencyId },
      { role: 'ACCOUNTS' },
    );
    for (const id of accounts) ids.add(id);
  }
  ids.delete(move.changedById);
  const [mover, recipients] = await Promise.all([
    tx.user.findUniqueOrThrow({
      where: { id: move.changedById },
      select: { name: true },
    }),
    tx.user.findMany({
      where: {
        archivedAt: null,
        agencyId: client.agencyId,
        id: { in: [...ids] },
      },
      select: { id: true },
    }),
  ]);
  const toMessage = move.to === 'JOINED' ? joinedMessage : selectedMessage;
  const message = toMessage(mover.name, submission.candidate.name, client.name);
  // On Selected the onboarding person gets the handoff in place of the plain notice (T-2157, D-22157c).
  const handoff = move.to === 'SELECTED' ? onboarding : null;
  await createNotifications(
    tx,
    recipients.map((r) =>
      r.id === handoff
        ? {
            userId: r.id,
            kind: 'JOINING_HANDOFF' as const,
            message: handoffMessage(
              mover.name,
              submission.candidate.name,
              client.name,
            ),
          }
        : {
            userId: r.id,
            kind:
              move.to === 'JOINED'
                ? ('CANDIDATE_JOINED' as const)
                : ('CANDIDATE_SELECTED' as const),
            message,
          },
    ),
  );
}
