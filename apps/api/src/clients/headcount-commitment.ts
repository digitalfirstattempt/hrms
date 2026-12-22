import type { SessionUser } from '../auth/dto/session-user.response.js';
import { indiaDay } from '../common/date-only.js';
import { deployedOn } from '../common/deployed-on.js';
import { audienceIds } from '../common/notification-audience.js';
import { createNotifications } from '../common/create-notifications.js';
import type { Prisma } from '../generated/prisma/client.js';

type Caller = Pick<SessionUser, 'id' | 'agencyId'>;

/** How far under its commitment a contract is: null with no commitment or while it is met. */
export function shortfallOf(
  committed: number | null,
  deployed: number,
): number | null {
  if (committed === null || deployed >= committed) return null;
  return committed - deployed;
}

/** What makes the notice once per person and exit. */
export function headcountNoticeKey(
  agreementId: string,
  deploymentId: string,
): string {
  return `headcount:${agreementId}:${deploymentId}`;
}

export function underCommitmentMessage(
  clientName: string,
  title: string,
  deployed: number,
  committed: number,
): string {
  return `The agreement "${title}" for ${clientName} has ${deployed} deployed, under its committed headcount of ${committed}.`;
}

/**
 * Flags an exit or transfer that took a deployment off an agreement (T-1093, D-1112). Call it inside the
 * transaction after the deployment stopped being ACTIVE. When the agreement has a committed headcount and the
 * people deployed on it today (`deployedOn`) are now fewer, the client's Manager and the agency's Owners (not the person acting)
 * get a `HEADCOUNT_UNDER_COMMITMENT` notice, once per person and deployment. Returns the shortfall or null.
 */
export async function flagUnderCommitment(
  tx: Prisma.TransactionClient,
  caller: Caller,
  agreementId: string | null,
  deploymentId: string,
): Promise<number | null> {
  if (!agreementId) return null;
  const agreement = await tx.clientAgreement.findUnique({
    where: { id: agreementId },
    select: {
      id: true,
      title: true,
      committedHeadcount: true,
      client: { select: { name: true, managerId: true } },
    },
  });
  const committed = agreement?.committedHeadcount ?? null;
  if (!agreement || committed === null) return null;
  const deployed = await tx.employeeDeployment.count({
    where: { agreementId, ...deployedOn(indiaDay(new Date())) },
  });
  const short = shortfallOf(committed, deployed);
  if (short === null) return null;
  const ids = await audienceIds(tx, caller, {
    OR: [{ role: 'BOSS' }, { id: agreement.client.managerId }],
  });
  await createNotifications(
    tx,
    ids.map((userId) => ({
      userId,
      kind: 'HEADCOUNT_UNDER_COMMITMENT' as const,
      documentKey: headcountNoticeKey(agreementId, deploymentId),
      message: underCommitmentMessage(
        agreement.client.name,
        agreement.title,
        deployed,
        committed,
      ),
    })),
    { skipDuplicates: true },
  );
  return short;
}
