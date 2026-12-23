import type { Stage } from '@fa/shared';
import { notifyActivity } from '../common/activity-notice.js';
import { indiaDay, sentenceDay } from '../common/date-only.js';
import {
  hiddenFromLead,
  JOB_TEAM_SELECT,
  jobTeamOf,
} from '../common/vendor-row-lead.js';
import type { Prisma } from '../generated/prisma/client.js';
import { loadStageNames } from '../pipeline-config/pipeline-rules.js';

type Tx = Prisma.TransactionClient;

/**
 * The people and names a notice about one placement needs: the recruiter, their Team Lead and the client's Manager. A
 * Team Lead who may not see a vendor's candidate is not told of it (`hiddenFromLead`, T-2486a, D-22486a).
 */
async function lineOf(tx: Tx, submissionId: string) {
  const s = await tx.submission.findUniqueOrThrow({
    where: { id: submissionId },
    select: {
      owner: {
        select: { id: true, reportsTo: { select: { id: true, role: true } } },
      },
      candidate: { select: { name: true, vendorId: true } },
      requirement: {
        select: {
          ...JOB_TEAM_SELECT,
          client: {
            select: { id: true, name: true, managerId: true, agencyId: true },
          },
        },
      },
    },
  });
  const { client } = s.requirement;
  const above = s.owner.reportsTo;
  const lead =
    above?.role === 'TL' &&
    !hiddenFromLead(above, {
      vendorId: s.candidate.vendorId,
      jobTeam: jobTeamOf(s.requirement),
    })
      ? above.id
      : null;
  return {
    candidate: s.candidate.name,
    client,
    userIds: [s.owner.id, lead, client.managerId],
  };
}

/** The moves that have a notice of their own: Selected and Joined (`notifyJoined`) and a drop after joining. */
function toldElsewhere(from: Stage, to: Stage): boolean {
  return (
    from === to || to === 'SELECTED' || to === 'JOINED' || from === 'JOINED'
  );
}

/**
 * Tells the Owners, the recruiter's line and the client's Manager that a candidate's stage changed (T-2452, D-22452),
 * in the move's transaction. Moves to Selected or Joined and a drop after joining already tell their own audience, and
 * a change of status within one stage is no move, so none of them writes here. Never the person who moved.
 */
export async function notifyStageMoved(
  tx: Tx,
  move: { submissionId: string; from: Stage; to: Stage; changedById: string },
): Promise<void> {
  if (toldElsewhere(move.from, move.to)) return;
  const line = await lineOf(tx, move.submissionId);
  const nameOf = await loadStageNames(tx, line.client.agencyId);
  await notifyActivity(
    tx,
    { id: move.changedById, agencyId: line.client.agencyId },
    {
      kind: 'STAGE_MOVED',
      message: (by) =>
        `${by} moved ${line.candidate} from ${nameOf(move.from)} to ${nameOf(move.to)} at ${line.client.name}.`,
      userIds: line.userIds,
      clientId: line.client.id,
    },
  );
}

/** Tells the same people that an interview round was scheduled, with the day in India time. */
export async function notifyInterviewScheduled(
  tx: Tx,
  actorId: string,
  interview: { submissionId: string; scheduledAt: Date },
): Promise<void> {
  const line = await lineOf(tx, interview.submissionId);
  await notifyActivity(
    tx,
    { id: actorId, agencyId: line.client.agencyId },
    {
      kind: 'INTERVIEW_SCHEDULED',
      message: (by) =>
        `${by} scheduled an interview for ${line.candidate} at ${line.client.name} on ${sentenceDay(indiaDay(interview.scheduledAt))}.`,
      userIds: line.userIds,
      clientId: line.client.id,
    },
  );
}

/** Tells the same people the result recorded for an interview (`label` is the result as the app words it). */
export async function notifyInterviewResult(
  tx: Tx,
  actorId: string,
  interview: { submissionId: string; label: string },
): Promise<void> {
  const line = await lineOf(tx, interview.submissionId);
  await notifyActivity(
    tx,
    { id: actorId, agencyId: line.client.agencyId },
    {
      kind: 'INTERVIEW_RESULT',
      message: (by) =>
        `${by} recorded the interview result of ${line.candidate} at ${line.client.name}: ${interview.label}.`,
      userIds: line.userIds,
      clientId: line.client.id,
    },
  );
}
