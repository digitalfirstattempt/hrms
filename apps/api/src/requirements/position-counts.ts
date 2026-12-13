import type { Stage } from '@fa/shared';

/**
 * Candidates of one requirement by outcome (T-2466, D-22466): `aligned` is every live submission the caller may see,
 * `selected`, `rejected` and `joined` the ones now at Selected, Dropped and Joined.
 */
export type PositionCounts = {
  aligned: number;
  selected: number;
  rejected: number;
  joined: number;
};

/** One row of `submission.groupBy({ by: ['requirementId', 'stage'] })`. */
export type StageGroup = {
  requirementId: string;
  stage: Stage;
  _count: { _all: number };
};

const OUTCOME: Partial<Record<Stage, keyof Omit<PositionCounts, 'aligned'>>> = {
  SELECTED: 'selected',
  DROPPED: 'rejected',
  JOINED: 'joined',
};

export function emptyPositionCounts(): PositionCounts {
  return { aligned: 0, selected: 0, rejected: 0, joined: 0 };
}

/**
 * Folds the stage groups into counts per requirement id. Every id in `ids` gets an entry (all zero when it has no
 * submission); a group for an id not asked for is ignored.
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
    const key = OUTCOME[g.stage];
    if (key) counts[key] += n;
  }
  return out;
}
