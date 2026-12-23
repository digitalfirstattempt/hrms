import {
  createNotifications,
  type NotificationDb,
} from '../common/create-notifications.js';
import { LIVE_SUBMISSION } from '../common/live-submission.js';
import type { Prisma } from '../generated/prisma/client.js';

/** Most earlier pipelines named in one notice and one log note, so a much-reused candidate keeps both short. */
export const REUSE_REFERENCES_MAX = 5;

export const reqCode = (code: number) => `REQ-${String(code).padStart(4, '0')}`;
const candCode = (code: number) => `CAND-${String(code).padStart(4, '0')}`;

/** One earlier pipeline of the candidate: its job code and the recruiter who owns it. */
export type EarlierPipeline = {
  requirementCode: number;
  owner: { id: string; name: string };
};

/**
 * The candidate's other live applications on other jobs (T-1912, FLOW-024, D-1912): the pipelines a reuse is measured
 * against. Read before the new submission is written, so the new one never counts itself. Newest first, capped.
 */
export async function earlierPipelines(
  db: Pick<Prisma.TransactionClient, 'submission'>,
  candidateId: string,
  requirementId: string,
): Promise<EarlierPipeline[]> {
  const rows = await db.submission.findMany({
    where: {
      candidateId,
      NOT: { requirementId },
      ...LIVE_SUBMISSION,
    },
    select: {
      requirement: { select: { code: true } },
      owner: { select: { id: true, name: true } },
    },
    orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
    take: REUSE_REFERENCES_MAX,
  });
  return rows.map((r) => ({
    requirementCode: r.requirement.code,
    owner: r.owner,
  }));
}

/**
 * The remark on the new submission's first log row: the reused candidate, the earlier pipelines and the new job's code
 * (T-2410: the old text read as if a job were in another job's pipeline).
 */
export function reuseLogNote(
  earlier: EarlierPipeline[],
  requirementCode: number,
  candidate: { name: string; code: number },
): string | null {
  if (earlier.length === 0) return null;
  const list = earlier
    .map((e) => `${reqCode(e.requirementCode)} (${e.owner.name})`)
    .join(', ');
  return `Reused from another job: ${candidate.name} (${candCode(candidate.code)}) is also in the pipeline for ${list}, now put forward on ${reqCode(requirementCode)}.`;
}

type Reuse = {
  /** The recruiter who put the candidate forward now; never told about their own move. */
  caller: { id: string; name: string; reportsToId: string | null };
  agencyId: string;
  candidate: { name: string; code: number };
  requirementCode: number;
  earlier: EarlierPipeline[];
};

/**
 * The notice a reuse sends (T-1912, FLOW-024, D-1912), in the submission's own transaction: each recruiter who owns an earlier
 * pipeline of the candidate (told which of their jobs and which new job), and the new recruiter's reporting manager (told both
 * references). Archived people and the caller are left out; a person who is both gets one notice per role they hold.
 */
export async function notifyReuse(
  db: NotificationDb,
  reuse: Reuse,
): Promise<void> {
  if (reuse.earlier.length === 0) return;
  const { caller, candidate } = reuse;
  const who = `${candidate.name} (${candCode(candidate.code)})`;
  const now = reqCode(reuse.requirementCode);
  const originals = new Map<string, EarlierPipeline[]>();
  for (const e of reuse.earlier) {
    if (e.owner.id === caller.id) continue;
    originals.set(e.owner.id, [...(originals.get(e.owner.id) ?? []), e]);
  }
  const ids = [...originals.keys()];
  if (caller.reportsToId && caller.reportsToId !== caller.id) {
    ids.push(caller.reportsToId);
  }
  if (ids.length === 0) return;
  const people = await db.user.findMany({
    where: { id: { in: ids }, archivedAt: null, agencyId: reuse.agencyId },
    select: { id: true },
  });
  const live = new Set(people.map((p) => p.id));
  const rows: Prisma.NotificationCreateManyInput[] = [];
  for (const [ownerId, pipelines] of originals) {
    if (!live.has(ownerId)) continue;
    const mine = pipelines.map((p) => reqCode(p.requirementCode)).join(', ');
    rows.push({
      userId: ownerId,
      kind: 'CANDIDATE_REUSED',
      message: `${caller.name} put ${who}, who is in your pipeline for ${mine}, forward on ${now} as well.`,
    });
  }
  if (
    caller.reportsToId &&
    caller.reportsToId !== caller.id &&
    live.has(caller.reportsToId)
  ) {
    const earlierList = reuse.earlier
      .map((e) => `${reqCode(e.requirementCode)} (${e.owner.name})`)
      .join(', ');
    rows.push({
      userId: caller.reportsToId,
      kind: 'CANDIDATE_REUSED',
      message: `${caller.name} reused ${who} on ${now}. The candidate is already in the pipeline for ${earlierList}.`,
    });
  }
  await createNotifications(db, rows);
}
