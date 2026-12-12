import {
  BadRequestException,
  Injectable,
  Logger,
  UnprocessableEntityException,
} from '@nestjs/common';
import type { SessionUser } from '../auth/dto/session-user.response.js';
import { READ_TRANSACTION } from '../common/transaction-options.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type { MyOverviewResponse } from './dto/my-overview.response.js';
import type { MyPerformanceQuery } from './dto/performance.query.js';
import {
  ACTIVITY_MAX_MOVES,
  MIN_PEERS,
  activityByDay,
  conversions,
  funnelOf,
  funnelSteps,
} from './my-overview.js';
import { monthInstants, monthScores } from './performance-counts.js';
import { LEADERBOARD_MAX_PEOPLE, currentMonth } from './performance.service.js';
import { LIVE_SUBMISSION } from '../common/live-submission.js';

type Caller = Pick<SessionUser, 'id' | 'role' | 'reportsToId' | 'agencyId'>;

/**
 * "My performance" (T-782, F-068, D-118): the signed-in person's own month. Everything is the caller's:
 * the id comes from the session, never from the request. Submissions and joinings are `monthScores`,
 * so they equal the leaderboard; the funnel, the heatmap and the strengths read the same submissions and the
 * stage log. Colleagues enter only as a pooled team figure, and only with at least `MIN_PEERS` of them.
 */
@Injectable()
export class MyOverviewService {
  private readonly logger = new Logger(MyOverviewService.name);

  constructor(private readonly prisma: PrismaService) {}

  async overview(
    user: Caller,
    query: MyPerformanceQuery,
    now = new Date(),
  ): Promise<MyOverviewResponse> {
    const month = query.month ?? currentMonth(now);
    return this.prisma.$transaction(async (db) => {
      // The team: same role, same line manager, the caller left out. No line manager means no team.
      const peers =
        user.reportsToId === null
          ? []
          : await db.user.findMany({
              where: {
                role: user.role,
                reportsToId: user.reportsToId,
                agencyId: user.agencyId,
                archivedAt: null,
                id: { not: user.id },
              },
              select: { id: true },
              orderBy: { id: 'asc' },
              take: LEADERBOARD_MAX_PEOPLE + 1,
            });
      if (peers.length > LEADERBOARD_MAX_PEOPLE) {
        throw new BadRequestException(
          `Your team has more than ${LEADERBOARD_MAX_PEOPLE} people.`,
        );
      }
      const comparable = peers.length >= MIN_PEERS;
      const [scores, own, team, moves] = await Promise.all([
        monthScores(db, [user.id], month),
        funnelOf(db, [user.id], month),
        comparable
          ? funnelOf(
              db,
              peers.map((p) => p.id),
              month,
            )
          : null,
        db.submissionStageChange.findMany({
          where: {
            changedById: user.id,
            createdAt: monthInstants(month),
            submission: LIVE_SUBMISSION,
          },
          select: { createdAt: true },
          take: ACTIVITY_MAX_MOVES + 1,
        }),
      ]);
      if (moves.length > ACTIVITY_MAX_MOVES) {
        this.logger.warn(
          `My performance: ${user.id} has more than ${ACTIVITY_MAX_MOVES} stage moves in ${month}.`,
        );
        throw new UnprocessableEntityException(
          `This month has more than ${ACTIVITY_MAX_MOVES} recorded moves, which is more than this page can show.`,
        );
      }
      const score = scores.get(user.id);
      return {
        month,
        submissions: score?.submissions ?? 0,
        joinings: score?.joinings ?? 0,
        teamSize: comparable ? peers.length : 0,
        funnel: funnelSteps(own),
        dropped: own.dropped,
        conversions: conversions(own, team, peers.length),
        activity: activityByDay(
          month,
          moves.map((m) => m.createdAt),
        ),
      };
    }, READ_TRANSACTION);
  }
}
