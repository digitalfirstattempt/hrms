import { PLATFORM_AGENCY_ID } from '@fa/shared';
import { createNotifications } from '../common/create-notifications.js';
import type { Prisma } from '../generated/prisma/client.js';

export type SupportStep = 'taken' | 'ended';

function code(n: number): string {
  return `SUP-${String(n).padStart(4, '0')}`;
}

/**
 * Support desk bell notices (T-1541, D-880), written in the step's own transaction so a notice and its event stay one
 * unit. A raise tells every active platform admin; a step the platform takes (taken or ended) tells the raiser and
 * the Owners of the request's own agency, never another agency and never a platform person's name. Both kinds are
 * required. `notifications.documentKey` makes each notice once per person and event.
 */
export async function notifyPlatformOfRaise(
  tx: Prisma.TransactionClient,
  requestId: string,
): Promise<void> {
  const request = await tx.supportRequest.findUniqueOrThrow({
    where: { id: requestId },
    select: { code: true, subject: true, agency: { select: { name: true } } },
  });
  const admins = await tx.user.findMany({
    where: {
      agencyId: PLATFORM_AGENCY_ID,
      role: 'BOSS',
      platformAdmin: true,
      archivedAt: null,
    },
    select: { id: true },
  });
  await createNotifications(
    tx,
    admins.map((a) => ({
      userId: a.id,
      kind: 'SUPPORT_REQUEST_RAISED' as const,
      documentKey: `support-request:${requestId}:raised`,
      message: `${request.agency.name} raised support request ${code(request.code)}: ${request.subject}`,
    })),
    { skipDuplicates: true },
  );
}

export async function notifyAgencyOfStep(
  tx: Prisma.TransactionClient,
  requestId: string,
  step: SupportStep,
): Promise<void> {
  const request = await tx.supportRequest.findUniqueOrThrow({
    where: { id: requestId },
    select: {
      code: true,
      subject: true,
      status: true,
      agencyId: true,
      raisedById: true,
    },
  });
  const people = await tx.user.findMany({
    where: {
      agencyId: request.agencyId,
      archivedAt: null,
      OR: [{ role: 'BOSS' }, { id: request.raisedById }],
    },
    select: { id: true },
  });
  const text =
    step === 'taken'
      ? 'is being looked at'
      : request.status === 'RESOLVED'
        ? 'was resolved'
        : 'was closed';
  await createNotifications(
    tx,
    people.map((p) => ({
      userId: p.id,
      kind: 'SUPPORT_REQUEST_UPDATED' as const,
      documentKey: `support-request:${requestId}:${step}`,
      message: `Your support request ${code(request.code)} (${request.subject}) ${text}.`,
    })),
    { skipDuplicates: true },
  );
}
