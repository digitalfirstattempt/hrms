import type { MonthScore } from '../performance/performance-counts.js';
import type { TeamPerformer } from './dto/team-performers.response.js';

type Ranked = MonthScore & { id: string; name: string; rank: number };

function performer(person: Ranked, ranked: readonly Ranked[]): TeamPerformer {
  return {
    userId: person.id,
    name: person.name,
    submissions: person.submissions,
    joinings: person.joinings,
    tiedWith: ranked.filter((p) => p.rank === person.rank).length - 1,
  };
}

/**
 * The top and the lowest of people already ranked by `rankPeople` (T-781, D-114), so the card
 * agrees with the Performance leaderboard:
 *
 * - Top: first in the ranking, unless nobody has any activity (every score 0), then none.
 * - Lowest: last in the ranking, unless it shares the top's rank (a team of one, or everybody
 *   level), then none: nobody is behind anybody. A recruiter with no activity is the lowest when
 *   others have some.
 * - Several share a score: the ranking's name order picks the first of them as the top and the
 *   last as the lowest; `tiedWith` says how many others have the same score.
 */
export function pickPerformers(ranked: readonly Ranked[]): {
  top: TeamPerformer | null;
  lowest: TeamPerformer | null;
} {
  const first = ranked[0];
  const last = ranked[ranked.length - 1];
  if (!first || !last) return { top: null, lowest: null };
  const active = first.submissions > 0 || first.joinings > 0;
  return {
    top: active ? performer(first, ranked) : null,
    lowest: active && last.rank !== first.rank ? performer(last, ranked) : null,
  };
}
