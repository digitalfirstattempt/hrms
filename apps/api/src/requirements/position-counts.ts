import type { PostInterviewStatus, Stage } from '@fa/shared';

/**
 * Candidates of one requirement by outcome (T-2466, D-22466, T-2482, D-22482): `aligned` is every live submission the
 * caller may see; `joined` the ones at stage Joined; `rejected` the ones at stage Dropped or with the post-interview
 * outcome Rejected; `selected` the ones at stage Selected or with the outcome Selected, unless they are joined or
 * dropped. Each submission falls in at most one of the three outcome buckets.
 */
export type PositionCounts = {
  aligned: number;
  selected: number;
  rejected: number;
  joined: number;
};

/** One row of `submission.groupBy({ by: ['requirementId', 'stage', 'postInterviewStatus'] })`. */
export type StageGroup = {
  requirementId: string;
  stage: Stage;
  postInterviewStatus: PostInterviewStatus | null;
  _count: { _all: number };
};

type Outcome = keyof Omit<PositionCounts, 'aligned'>;

/** The one outcome bucket of a submission, or null when it is only aligned. Stage wins over the post-interview status. */
export function positionOutcome(
  stage: Stage,
  postInterviewStatus: PostInterviewStatus | null,
): Outcome | null {
  if (stage === 'JOINED') return 'joined';
  if (stage === 'DROPPED') return 'rejected';
  if (stage === 'SELECTED') return 'selected';
  if (postInterviewStatus === 'REJECTED') return 'rejected';
  if (postInterviewStatus === 'SELECTED') return 'selected';
  return null;
}

export function emptyPositionCounts(): PositionCounts {
  return { aligned: 0, selected: 0, rejected: 0, joined: 0 };
}

/**
 * Folds the stage and outcome groups into counts per requirement id. Every id in `ids` gets an entry (all zero when it
 * has no submission); a group for an id not asked for is ignored.
 */
export function positionCountsByRequirement(
  ids: readonly string[],
  groups: readonly StageGroup[],
): Map<string, PositionCounts> {
  const out = new Map(ids.map((id) => [id, emptyPositionCounts()]));
  for (const g of groups) {
    const counts = out.get(g.requirementId);
    if (!counts) continue;
    const n = g._count._all;
    counts.aligned += n;
    const key = positionOutcome(g.stage, g.postInterviewStatus);
    if (key) counts[key] += n;
  }
  return out;
}
