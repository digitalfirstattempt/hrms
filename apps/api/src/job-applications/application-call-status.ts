import type { ApplicationCallStatus, ContactOutcome } from '@fa/shared';
import type { Prisma } from '../generated/prisma/client.js';

/** What a call status write reads of the application, under the caller's row lock. */
export type CallStatusBefore = {
  callStatus: ContactOutcome | null;
  pickedById: string | null;
};

/**
 * The one writer of an application's call status (T-2472, T-2510), under the caller's row lock: the status with who
 * and when, its call log row and, while nobody has picked the application, the pick with its log row (T-2481). The
 * status it already has writes nothing; returns whether it changed. Its own file so Candidates can use it without a
 * module cycle (T-2542).
 */
export async function writeCallStatus(
  tx: Pick<
    Prisma.TransactionClient,
    'jobApplication' | 'jobApplicationCallChange' | 'jobApplicationPick'
  >,
  callerId: string,
  id: string,
  before: CallStatusBefore,
  call: { status: ApplicationCallStatus; note: string | null },
): Promise<boolean> {
  if (before.callStatus === call.status) return false;
  const now = new Date();
  await tx.jobApplication.update({
    where: { id },
    data: {
      callStatus: call.status,
      callStatusAt: now,
      callStatusById: callerId,
      ...(before.pickedById === null && {
        pickedById: callerId,
        pickedAt: now,
      }),
    },
  });
  await tx.jobApplicationCallChange.create({
    data: {
      applicationId: id,
      fromStatus: before.callStatus,
      toStatus: call.status,
      note: call.note,
      changedById: callerId,
    },
  });
  // The first call picked it: the pick log (T-2481) shows it in the Audit Center like a Pick.
  if (before.pickedById === null) {
    await tx.jobApplicationPick.create({
      data: { applicationId: id, pickedById: callerId },
    });
  }
  return true;
}

/**
 * Locks the application the candidate was last converted from (T-2542, D-22542), or null when they came another way. An
 * older application keeps its own history. Call it before the candidate's own lock: a call logged on the application
 * locks the application first and then the candidate, and the same order here keeps the two from deadlocking.
 */
export async function lockNewestConverted(
  tx: Pick<Prisma.TransactionClient, '$queryRaw'>,
  candidateId: string,
): Promise<({ id: string } & CallStatusBefore) | null> {
  // Row lock: Prisma can't express FOR UPDATE.
  const [row] = await tx.$queryRaw<({ id: string } & CallStatusBefore)[]>`
    SELECT "id", "callStatus", "pickedById" FROM "job_applications"
    WHERE "candidateId" = ${candidateId}
    ORDER BY "convertedAt" DESC, "id" DESC LIMIT 1 FOR UPDATE`;
  return row ?? null;
}
