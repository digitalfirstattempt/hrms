import { isAccounts, isRecruiter } from '@fa/shared';
import type { SessionUser } from '../auth/dto/session-user.response.js';
import { peopleScope } from '../common/data-scope.js';
import type { Prisma } from '../generated/prisma/client.js';
import {
  monthDate,
  teamMonthScore,
} from '../performance/performance-counts.js';
import type { DashboardTargets } from './dto/dashboard.response.js';

type Caller = Pick<SessionUser, 'id' | 'role' | 'reportsToId' | 'agencyId'>;
type Db = Prisma.TransactionClient;

/**
 * This month's target and achievement for the dashboard (T-808, F-007). A Recruiter, and a Team Lead
 * while the Owner's `performance.teamLeadTargets` setting is on (D-074), see their own; the Owner and
 * a Manager see the sum over the recruiters in their `peopleScope` (team leads too while the setting
 * is on), the people they set targets for. Accounts and a Team Lead with no targets get none.
 *
 * Achievement is the Performance page's (`teamMonthScore`: the same live-submission and joining
 * definitions as `monthScores`, D-055, D-095) over the same people the targets are summed over, so
 * the two sides always describe the same group. A target of 0 means none set.
 */
export async function dashboardTargets(
  db: Db,
  user: Caller,
  monthStart: string,
  teamLeadTargets: boolean,
): Promise<DashboardTargets | undefined> {
  if (isAccounts(user.role)) return undefined;
  const own = isRecruiter(user.role) || user.role === 'TL';
  if (user.role === 'TL' && !teamLeadTargets) return undefined;

  const month = monthStart.slice(0, 7);
  const people: Prisma.UserWhereInput = own
    ? { id: user.id }
    : {
        AND: [
          peopleScope(user),
          {
            role: { in: teamLeadTargets ? ['RECRUITER', 'TL'] : ['RECRUITER'] },
          },
          { archivedAt: null },
        ],
      };
  const [score, target] = await Promise.all([
    teamMonthScore(db, people, month),
    db.performanceTarget.aggregate({
      where: { AND: [{ month: monthDate(month) }, { user: people }] },
      _sum: { submissionsTarget: true, joiningsTarget: true },
    }),
  ]);
  return {
    month,
    scope: own ? 'OWN' : 'CHAIN',
    includesTeamLeads: !own && teamLeadTargets,
    submissions: score.submissions,
    submissionsTarget: target._sum.submissionsTarget ?? 0,
    joinings: score.joinings,
    joiningsTarget: target._sum.joiningsTarget ?? 0,
  };
}
