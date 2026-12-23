import { ConflictException } from '@nestjs/common';
import {
  isNotJoinedMove,
  type PostInterviewStatus,
  type Stage,
  type SubmissionStatus,
} from '@fa/shared';
import { createNotifications } from '../common/create-notifications.js';
import { indiaDay, toDbDate } from '../common/date-only.js';
import type { Prisma } from '../generated/prisma/client.js';
import {
  loadStageNames,
  type StageNamer,
} from '../pipeline-config/pipeline-rules.js';
import {
  ONBOARDING_CLIENT,
  onboardingDeciderIds,
  onboardingOwnerOf,
} from '../clients/onboarding-owner.js';

export const ALREADY_PENDING =
  'A request for this candidate is already waiting for approval.';

export function stageRequestAskedMessage(
  name: string,
  candidate: string,
  to: Stage,
  nameOf: StageNamer,
): string {
  if (to === 'JOINED') {
    return `${name} marked ${candidate} as Joined. Confirm it in Candidates > Requests.`;
  }
  return `${name} asked to move ${candidate} to ${nameOf(to)}.`;
}

/**
 * Who is asked to decide a request (T-2363, D-22363): for Joined the client's effective onboarding owner
 * (`onboardingOwnerOf`: named owner, else the agency's default, else the client's Manager), whoever asked; for
 * Not joined (`isNotJoinedMove`: a drop with a joining date before Joined) that onboarding owner and the client's Manager
 * (`onboardingDeciderIds`, T-2513, D-22513); for any other Selected or Dropped the requester's direct line (T-800, D-133).
 * Empty when there is nobody to tell.
 */
export async function requestApproverIds(
  tx: Pick<Prisma.TransactionClient, 'submission'>,
  input: Pick<RaiseStageRequest, 'submissionId' | 'requester' | 'from' | 'to'>,
): Promise<string[]> {
  const line = input.requester.reportsToId ? [input.requester.reportsToId] : [];
  const mayBeNotJoined = isNotJoinedMove(input.from, input.to, true);
  if (input.to !== 'JOINED' && !mayBeNotJoined) return line;
  const { requirement, joining } = await tx.submission.findUniqueOrThrow({
    where: { id: input.submissionId },
    select: {
      requirement: { select: { client: { select: ONBOARDING_CLIENT } } },
      joining: { select: { id: true } },
    },
  });
  const { client } = requirement;
  if (mayBeNotJoined) {
    return isNotJoinedMove(input.from, input.to, joining !== null)
      ? onboardingDeciderIds(client)
      : line;
  }
  return [
    onboardingOwnerOf(
      client.managerId,
      client.onboardingOwner,
      client.agency.onboardingOwner,
    ),
  ];
}

export type RaiseStageRequest = {
  submissionId: string;
  candidateName: string;
  requester: {
    id: string;
    name: string;
    reportsToId: string | null;
    agencyId: string;
  };
  from: Stage;
  to: Stage;
  /** The status within `to` (T-2128, D-2370); the caller has checked it belongs to `to`. */
  toStatus?: SubmissionStatus | null;
  rejectionReasonId?: string | null;
  note?: string | null;
  /** The post-interview outcome an interview result asked for (T-2479, D-22479); set on the submission on approval. */
  postInterviewStatus?: PostInterviewStatus | null;
  /**
   * The day the person left or did not join, `YYYY-MM-DD`, checked by the caller (T-2513, D-22513). Kept only with `to`
   * Dropped; left out = the India day of the request (an interview result, a No show).
   */
  droppedOn?: string;
};

/**
 * Writes a PENDING stage-change request with its first audit row and tells who decides it (`requestApproverIds`), in the caller's
 * transaction (T-800, D-133). `POST /stage-change-requests` and a Recruiter's dropping or selecting interview result (T-2128,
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
      postInterviewStatus: input.postInterviewStatus ?? null,
      droppedOn:
        input.to === 'DROPPED'
          ? toDbDate(input.droppedOn ?? indiaDay(new Date()))
          : null,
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
  const approverIds = await requestApproverIds(tx, input);
  // An archived approver can't read the bell; the Owner can still decide it from the list.
  const approvers = approverIds.length
    ? await tx.user.findMany({
        where: {
          id: { in: approverIds },
          agencyId: input.requester.agencyId,
          archivedAt: null,
        },
        select: { id: true },
      })
    : [];
  if (approvers.length > 0) {
    const message = stageRequestAskedMessage(
      input.requester.name,
      input.candidateName,
      input.to,
      await loadStageNames(tx, input.requester.agencyId),
    );
    await createNotifications(
      tx,
      approvers.map(({ id }) => ({
        userId: id,
        kind: 'STAGE_CHANGE_ASKED' as const,
        message,
      })),
    );
  }
  return row.id;
}
