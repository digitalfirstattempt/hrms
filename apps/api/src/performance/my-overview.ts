import {
  FUNNEL_STAGES,
  MY_PERFORMANCE_RULE,
  conversionVerdict,
} from '@fa/shared';
import { addDays, indiaDay, nextMonthStartOf } from '../common/date-only.js';
import { LIVE_SUBMISSION } from '../common/live-submission.js';
import type { Prisma } from '../generated/prisma/client.js';
import type {
  ActivityResponse,
  ConversionResponse,
  FunnelStepResponse,
} from './dto/my-overview.response.js';
import { monthFirstDay, monthInstants } from './performance-counts.js';

type Db = Prisma.TransactionClient;

/** How many of a group's submissions created in a month reached each funnel stage, and how many are Dropped now. */
export type Funnel = { reached: number[]; dropped: number };

/** Percent with one decimal, null when there is nothing to divide by. */
export function percentOf(part: number, whole: number): number | null {
  return whole > 0 ? Math.round((part / whole) * 1000) / 10 : null;
}

/**
 * The funnel of the live submissions the people own that were created in `month` (T-782, D-118), counted
 * from the same cohort as the leaderboard's Submissions: the first step is that count. A submission reached a
 * stage when the stage log has a move into it or into a later funnel stage (a move may skip stages), or when
 * it sits there now (data with no log row). Backward moves do not undo it. Dropped is counted on its own.
 */
export async function funnelOf(
  db: Db,
  ownerIds: string[],
  month: string,
): Promise<Funnel> {
  const cohort: Prisma.SubmissionWhereInput = {
    AND: [
      LIVE_SUBMISSION,
      { ownerId: { in: ownerIds } },
      { createdAt: monthInstants(month) },
    ],
  };
  const reachedFrom = (index: number) => {
    if (index === 0) return db.submission.count({ where: cohort });
    const from = FUNNEL_STAGES.slice(index);
    return db.submission.count({
      where: {
        AND: [
          cohort,
          {
            OR: [
              { stageChanges: { some: { toStage: { in: from } } } },
              { stage: { in: from } },
            ],
          },
        ],
      },
    });
  };
  const [reached, dropped] = await Promise.all([
    Promise.all(FUNNEL_STAGES.map((_, index) => reachedFrom(index))),
    db.submission.count({ where: { AND: [cohort, { stage: 'DROPPED' }] } }),
  ]);
  return { reached, dropped };
}

export function funnelSteps(funnel: Funnel): FunnelStepResponse[] {
  return FUNNEL_STAGES.map((stage, index) => ({
    stage,
    reached: funnel.reached[index] ?? 0,
  }));
}

/**
 * Each step to the next: the person's conversion, the team's pooled conversion (`team` is null when there are too
 * few colleagues to show one) and the verdict from `conversionVerdict`, the one rule in `@fa/shared`.
 */
export function conversions(
  own: Funnel,
  team: Funnel | null,
  peers: number,
): ConversionResponse[] {
  return FUNNEL_STAGES.slice(1).map((to, i) => {
    const from = FUNNEL_STAGES[i];
    if (from === undefined) throw new Error('The funnel has no first step.');
    const ownFrom = own.reached[i] ?? 0;
    const ownTo = own.reached[i + 1] ?? 0;
    const teamFrom = team?.reached[i] ?? 0;
    const teamTo = team?.reached[i + 1] ?? 0;
    return {
      from,
      to,
      ownPercent: percentOf(ownTo, ownFrom),
      teamPercent: team ? percentOf(teamTo, teamFrom) : null,
      verdict: conversionVerdict({ ownFrom, ownTo, teamFrom, teamTo, peers }),
    };
  });
}

/** The most stage moves one person's heatmap reads; a month never reaches it in practice. */
export const ACTIVITY_MAX_MOVES = 10_000;

/** Every India day of `month`, with how many of `moves` (instants) fall on it. */
export function activityByDay(
  month: string,
  moves: readonly Date[],
): ActivityResponse {
  const first = monthFirstDay(month);
  const end = nextMonthStartOf(first);
  const counts = new Map<string, number>();
  for (const at of moves) {
    const day = indiaDay(at);
    counts.set(day, (counts.get(day) ?? 0) + 1);
  }
  const days: ActivityResponse['days'] = [];
  for (let day = first; day < end; day = addDays(day, 1)) {
    days.push({ day, moves: counts.get(day) ?? 0 });
  }
  return { days, total: moves.length };
}

export const MIN_PEERS = MY_PERFORMANCE_RULE.MIN_PEERS;
