import {
  UNFILLED_VACANCY_STATE,
  type RequirementStatus,
  type VacancyState,
} from '@fa/shared';
import type { Prisma } from '../generated/prisma/client.js';
import { JOINED_LIVE } from './filled-rule.js';

/** Vacancies (openings) of some requirements by state (T-838, D-195). `jobs` counts the requirements. */
export type VacancyCounts = {
  jobs: number;
  openings: number;
} & Record<'open' | 'filled' | 'onHold' | 'cancelled', number>;

const KEY: Record<VacancyState, keyof VacancyCounts> = {
  OPEN: 'open',
  FILLED: 'filled',
  ON_HOLD: 'onHold',
  CANCELLED: 'cancelled',
};

export function emptyCounts(): VacancyCounts {
  return { jobs: 0, openings: 0, open: 0, filled: 0, onHold: 0, cancelled: 0 };
}

/**
 * Adds one requirement to `counts` (D-195). Its openings split into the ones Joined candidates fill (at most
 * `openings`) and the rest, which take the state of the requirement's status: open, on hold, or cancelled when it is
 * closed. So `filled + open + onHold + cancelled` is always `openings`.
 */
export function addRequirement(
  counts: VacancyCounts,
  job: { status: RequirementStatus; openings: number; joined: number },
): void {
  const filled = Math.min(job.joined, job.openings);
  counts.jobs += 1;
  counts.openings += job.openings;
  counts[KEY.FILLED] += filled;
  counts[KEY[UNFILLED_VACANCY_STATE[job.status]]] += job.openings - filled;
}

/** Requirements read per query while summing, so memory stays flat however many the caller can see. */
const CHUNK = 500;

/**
 * The requirements matching `where` in keyset chunks, each with its Joined count (`JOINED_LIVE`, the list's
 * `joinedCount`). The vacancy inventory and the Client report's Open openings both sum these with
 * `addRequirement`, so the two pages never disagree on what is still to fill (T-2507).
 */
export async function* vacancyRows(
  db: Pick<Prisma.TransactionClient, 'requirement'>,
  where: Prisma.RequirementWhereInput,
) {
  let after: string | undefined;
  for (;;) {
    const rows = await db.requirement.findMany({
      where,
      select: {
        id: true,
        clientId: true,
        status: true,
        openings: true,
        _count: { select: { submissions: { where: JOINED_LIVE } } },
      },
      orderBy: { id: 'asc' },
      take: CHUNK,
      ...(after ? { cursor: { id: after }, skip: 1 } : {}),
    });
    yield rows.map(({ _count, ...row }) => ({
      ...row,
      joined: _count.submissions,
    }));
    if (rows.length < CHUNK) return;
    after = rows[rows.length - 1].id;
  }
}
