import type { ApplicationCallStatus } from '@fa/shared';
import type { Prisma } from '../generated/prisma/client.js';
import { lastContactOutcome } from '../submissions/interested-gate.js';
import { ACTIVE_DO_NOT_CONTACT } from './reengagement.js';

/** One call status set on an application or a partner application row whose candidate is known (T-2494). */
export type CallOutcomeContact = {
  candidateId: string;
  /** The caller's agency: a candidate of another agency is never written to. */
  agencyId: string;
  /** The four call statuses are contact outcomes too (`APPLICATION_CALL_STATUSES` satisfies `ContactOutcome[]`). */
  status: ApplicationCallStatus;
  contactedById: string;
  note: string | null;
  /** When the call happened, for a call logged before the candidate existed (T-2510); left out = now. */
  at?: Date;
};

/** The reason a Not connected contact gets when the call had no note: the log requires one (T-1647, a CHECK). */
export const NOT_CONNECTED_WITHOUT_NOTE =
  'Not connected on the call, no reason noted.';

/**
 * Copies a call status into the candidate's contact log (T-2494, D-22494), so Candidates shows it as the last outcome.
 * Runs inside the caller's transaction, after the row's own lock (row first, then candidate, like conversion). Under a
 * lock on the candidate (live, in the caller's agency) it writes one CALL contact with the status as the outcome and the
 * call's note (a Not connected one without a note gets `NOT_CONNECTED_WITHOUT_NOTE`); nothing when the candidate is
 * archived or of another agency, when their newest contact already has that outcome, or when they are marked do not
 * contact and the Owner has not reversed it (T-2510a, D-22516: the same `ACTIVE_DO_NOT_CONTACT` as `blockReason`). The
 * other re-engagement rules of `blockReason` are skipped on purpose: they refuse every partner candidate and every
 * candidate in a live pipeline, and the call has already happened. Returns whether a contact was written.
 */
export async function recordCallOutcome(
  tx: Pick<Prisma.TransactionClient, '$queryRaw' | 'candidateContact'>,
  call: CallOutcomeContact,
): Promise<boolean> {
  // Row lock: two outcomes copied at once each read the newest contact the other wrote.
  const locked = await tx.$queryRaw<{ id: string }[]>`
    SELECT "id" FROM "candidates"
    WHERE "id" = ${call.candidateId} AND "agencyId" = ${call.agencyId} AND "archivedAt" IS NULL
    FOR UPDATE`;
  if (locked.length === 0) return false;
  if ((await lastContactOutcome(tx, call.candidateId)) === call.status) {
    return false;
  }
  // Do not contact holds: the call stays in its own row's log only.
  const doNotContact = await tx.candidateContact.findFirst({
    where: { candidateId: call.candidateId, ...ACTIVE_DO_NOT_CONTACT },
    select: { id: true },
  });
  if (doNotContact) return false;
  await tx.candidateContact.create({
    data: {
      candidateId: call.candidateId,
      contactedById: call.contactedById,
      channel: 'CALL',
      outcome: call.status,
      note:
        call.note ??
        (call.status === 'NOT_CONNECTED' ? NOT_CONNECTED_WITHOUT_NOTE : null),
      ...(call.at && { createdAt: call.at }),
    },
  });
  return true;
}
