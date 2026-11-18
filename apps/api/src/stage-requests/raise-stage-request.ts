import { ConflictException } from '@nestjs/common';
import { STAGE_LABEL, type Stage, type SubmissionStatus } from '@fa/shared';
import { createNotifications } from '../common/create-notifications.js';
import type { Prisma } from '../generated/prisma/client.js';

export const ALREADY_PENDING =
  'A request for this candidate is already waiting for approval.';

export function stageRequestAskedMessage(
  name: string,
  candidate: string,
  to: Stage,
): string {
  return `${name} asked to move ${candidate} to ${STAGE_LABEL[to]}.`;
}

export type RaiseStageRequest = {
  submissionId: string;
  candidateName: string;
  requester: { id: string; name: string; reportsToId: string | null };
  from: Stage;
  to: Stage;
  /** The status within `to` (T-2128, D-2370); the caller has checked it belongs to `to`. */
  toStatus?: SubmissionStatus | null;
  rejectionReasonId?: string | null;
  note?: string | null;
};

/**
 * Writes a PENDING stage-change request with its first audit row and tells the approver, in the caller's transaction
 * (T-800, D-133). `POST /stage-change-requests` and a Recruiter's dropping or selecting interview result (T-2128,
 * D-2371) both call it. The caller has checked scope and the move's rules. 409 while another request for the
 * submission is pending; two at once trip the partial unique index, which the caller turns into the same 409.
 */
export async function raiseStageRequest(
  tx: Prisma.TransactionClient,
  input: RaiseStageRequest,
): Promise<string> {
  const pending = await tx.stageChangeRequest.findFirst({
    where: { submissionId: input.submissionId, status: 'PENDING' },
    select: { id: true },
  });
  if (pending) throw new ConflictException(ALREADY_PENDING);
  const row = await tx.stageChangeRequest.create({
    data: {
      submissionId: input.submissionId,
      requestedById: input.requester.id,
      fromStage: input.from,
      toStage: input.to,
      toStatus: input.toStatus ?? null,
      rejectionReasonId: input.rejectionReasonId ?? null,
      statusChanges: {
        create: {
          fromStatus: null,
          toStatus: 'PENDING',
          changedById: input.requester.id,
          note: input.note ?? null,
        },
      },
    },
    select: { id: true },
  });
  const approver = input.requester.reportsToId
    ? await tx.user.findUnique({
        where: { id: input.requester.reportsToId },
        select: { id: true, archivedAt: true },
      })
    : null;
  // An archived approver can't read the bell; the Owner can still decide it from the list.
  if (approver && !approver.archivedAt) {
    await createNotifications(tx, [
      {
        userId: approver.id,
        kind: 'STAGE_CHANGE_ASKED',
        message: stageRequestAskedMessage(
          input.requester.name,
          input.candidateName,
          input.to,
        ),
      },
    ]);
  }
  return row.id;
}
