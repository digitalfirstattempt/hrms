import {
  REQUIREMENT_STATUS_LABEL,
  type RequirementFilledRule,
  type RequirementStatus,
} from '@fa/shared';
import { LIVE_SUBMISSION } from '../common/live-submission.js';
import { createNotifications } from '../common/create-notifications.js';
import type { Prisma } from '../generated/prisma/client.js';

/**
 * The submissions that count as joined for the rule and for `joinedCount`: at Joined and live (the submission, its
 * candidate and the requirement unarchived), the codebase's one definition of "on the board" (D-162).
 */
export const JOINED_LIVE: Prisma.SubmissionWhereInput = {
  stage: 'JOINED',
  ...LIVE_SUBMISSION,
};

/** What caused the check: a candidate moved into Joined or out of it, or a person edited openings or the rule. */
export type FilledTrigger = 'JOINED' | 'LEFT_JOINED' | 'EDIT';

type State = {
  status: RequirementStatus;
  openings: number;
  filledRule: RequirementFilledRule;
  autoReopen: boolean;
  autoStatusAt: Date | null;
};

/**
 * The status the rule wants (T-887, D-162), or null to leave it. Filled means as many Joined candidates as openings.
 * Closing or holding happens only when the rule is on, the job is open and either a person edited openings or the
 * rule (`EDIT`, filled now) or a candidate moved into Joined and that move is the one that filled it (`joined`
 * equals `openings`), so a job a person reopened while filled stays open until the next such change. A job the rule
 * itself held or closed (`autoStatusAt`) opens again when it is no longer filled, if the rule is still on and
 * `autoReopen` is set. A status a person set is never touched.
 */
export function decideStatus(
  state: State,
  joined: number,
  trigger: FilledTrigger,
): RequirementStatus | null {
  const filled = joined >= state.openings;
  const crossed =
    trigger === 'EDIT' || (trigger === 'JOINED' && joined === state.openings);
  if (
    filled &&
    crossed &&
    state.filledRule !== 'OFF' &&
    state.status === 'OPEN'
  ) {
    return state.filledRule === 'HOLD' ? 'ON_HOLD' : 'CLOSED';
  }
  if (
    !filled &&
    state.filledRule !== 'OFF' &&
    state.autoReopen &&
    state.autoStatusAt &&
    state.status !== 'OPEN'
  ) {
    return 'OPEN';
  }
  return null;
}

/**
 * Applies the filled rule to one requirement, in the caller's transaction (T-887, D-162). Called after a stage move
 * to or from Joined (`trigger`) and after an edit of openings or of the rule. Locks the row, counts its Joined candidates, and
 * when the status must change writes it, the `requirement_changes` row (by the person whose action caused it) and a
 * `REQUIREMENT_AUTO_STATUS` notice to the people on the job. Returns whether it changed the status.
 */
export async function applyFilledRule(
  tx: Prisma.TransactionClient,
  requirementId: string,
  actorId: string,
  trigger: FilledTrigger,
): Promise<boolean> {
  const [locked] = await tx.$queryRaw<{ id: string }[]>`
    SELECT "id" FROM "requirements"
    WHERE "id" = ${requirementId} AND "archivedAt" IS NULL
    FOR UPDATE`;
  if (!locked) return false;
  const row = await tx.requirement.findUniqueOrThrow({
    where: { id: requirementId },
    select: {
      title: true,
      status: true,
      openings: true,
      priority: true,
      feePaise: true,
      filledRule: true,
      autoReopen: true,
      autoStatusAt: true,
      createdById: true,
      client: { select: { name: true, managerId: true, agencyId: true } },
      assignments: { select: { userId: true } },
    },
  });
  const joined = await tx.submission.count({
    where: { requirementId, ...JOINED_LIVE },
  });
  const to = decideStatus(row, joined, trigger);
  if (!to) return false;
  await tx.requirement.update({
    where: { id: requirementId },
    data: { status: to, autoStatusAt: to === 'OPEN' ? null : new Date() },
  });
  await tx.requirementChange.create({
    data: {
      requirementId,
      fromStatus: row.status,
      toStatus: to,
      fromOpenings: row.openings,
      toOpenings: row.openings,
      fromPriority: row.priority,
      toPriority: row.priority,
      fromFeePaise: row.feePaise,
      toFeePaise: row.feePaise,
      changedById: actorId,
    },
  });
  const ids = new Set([
    row.createdById,
    row.client.managerId,
    ...row.assignments.map((a) => a.userId),
  ]);
  ids.delete(actorId);
  const people = await tx.user.findMany({
    where: {
      archivedAt: null,
      agencyId: row.client.agencyId,
      id: { in: [...ids] },
    },
    select: { id: true },
  });
  const message =
    to === 'OPEN'
      ? `${row.title} at ${row.client.name} is open again: ${joined} of ${row.openings} openings are filled.`
      : `${row.title} at ${row.client.name} is now ${REQUIREMENT_STATUS_LABEL[to].toLowerCase()}: all ${row.openings} openings are filled.`;
  await createNotifications(
    tx,
    people.map((p) => ({
      userId: p.id,
      kind: 'REQUIREMENT_AUTO_STATUS' as const,
      message,
    })),
  );
  return true;
}
