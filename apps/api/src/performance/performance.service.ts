import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { AppSettingsService } from '../app-settings/app-settings.service.js';
import type { SessionUser } from '../auth/dto/session-user.response.js';
import { peopleScope } from '../common/data-scope.js';
import { monthTotals } from '../daily-counts/daily-counts.js';
import { indiaDay } from '../common/date-only.js';
import type { Prisma } from '../generated/prisma/client.js';
import { pageArgs } from '../common/pagination.query.js';
import { READ_TRANSACTION } from '../common/transaction-options.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type { SetTargetDto } from './dto/set-target.dto.js';
import type {
  LeaderboardPage,
  MyPerformanceResponse,
  TargetResponse,
} from './dto/performance.response.js';
import type {
  LeaderboardQuery,
  MyPerformanceQuery,
} from './dto/performance.query.js';
import {
  dayScores,
  monthDate,
  monthScores,
  rankByScore,
  rankPeople,
  type MonthScore,
} from './performance-counts.js';
import {
  monthExtras,
  readPoints,
  scorePerson,
  withBadges,
  type MonthExtras,
} from './performance-score.js';

type Caller = Pick<SessionUser, 'id' | 'role' | 'reportsToId' | 'agencyId'>;

/**
 * The most recruiters one leaderboard ranks. The ranking runs over the whole group so a filtered
 * or paged view keeps the same ranks, so the group has to be bounded.
 */
export const LEADERBOARD_MAX_PEOPLE = 1000;

/** The Owner's setting that gives team leads targets, a rank and "my performance" (T-431, D-074). */
const TEAM_LEAD_SETTING = 'performance.teamLeadTargets';

/** This month in India, `YYYY-MM`. */
export function currentMonth(now: Date): string {
  return indiaDay(now).slice(0, 7);
}

@Injectable()
export class PerformanceService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: AppSettingsService,
  ) {}

  /**
   * One month's leaderboard of the recruiters the caller may see (`peopleScope`: Owner all, Manager
   * their chain, TL their team). Ranks are over that whole group; `q` and the page only choose which
   * rows come back. Counts: `monthScores` and `monthExtras`; each row's score is those counts times the
   * Owner's point settings (T-813, D-141), and the rank is by joinings (default) or by score (`sort`).
   * Badges are derived per row from the same group. With `role: 'TL'` it ranks team leads instead, a separate
   * list so recruiter ranks never change; that needs the `performance.teamLeadTargets` setting on
   * (403 otherwise) and a caller who runs team leads (a TL reads their own month through `mine`).
   */
  async leaderboard(
    user: Caller,
    query: LeaderboardQuery,
    now = new Date(),
  ): Promise<LeaderboardPage> {
    const month = query.month ?? currentMonth(now);
    const role = query.role ?? 'RECRUITER';
    const sort = query.sort ?? 'joinings';
    const teamLeadsRanked = await this.settings.get(
      TEAM_LEAD_SETTING,
      user.agencyId,
    );
    if (role === 'TL' && (!teamLeadsRanked || user.role === 'TL')) {
      throw new ForbiddenException('Team leads are not ranked.');
    }
    return this.prisma.$transaction(async (db) => {
      const people = await db.user.findMany({
        where: {
          AND: [peopleScope(user), { role }, { archivedAt: null }],
        },
        select: {
          id: true,
          name: true,
          reportsTo: { select: { id: true, name: true } },
        },
        orderBy: [{ name: 'asc' }, { id: 'asc' }],
        take: LEADERBOARD_MAX_PEOPLE + 1,
      });
      if (people.length > LEADERBOARD_MAX_PEOPLE) {
        throw new BadRequestException(
          `The leaderboard ranks up to ${LEADERBOARD_MAX_PEOPLE} people.`,
        );
      }
      const ids = people.map((p) => p.id);
      const points = await readPoints(this.settings, user.agencyId);
      const [scores, extras] = await Promise.all([
        monthScores(db, ids, month),
        monthExtras(db, ids, month),
      ]);
      const scored = withBadges(
        people.map((p) => ({
          ...p,
          ...scorePerson(scoreOf(scores, p.id), extrasOf(extras, p.id), points),
        })),
      );
      const ranked =
        sort === 'score' ? rankByScore(scored) : rankPeople(scored);
      const needle = query.q?.toLowerCase();
      const matching = needle
        ? ranked.filter((p) => p.name.toLowerCase().includes(needle))
        : ranked;
      const { skip, take } = pageArgs(query);
      const rows = matching.slice(skip, skip + take);
      const targets = await db.performanceTarget.findMany({
        where: {
          userId: { in: rows.map((r) => r.id) },
          month: monthDate(month),
        },
        select: { userId: true, submissionsTarget: true, joiningsTarget: true },
      });
      const targetOf = new Map(targets.map((t) => [t.userId, t]));
      const activityOf = await monthTotals(
        db,
        rows.map((r) => r.id),
        month,
      );
      const todayOf = await todayProgress(
        db,
        rows.map((r) => r.id),
        now,
      );
      return {
        items: rows.map((r) => ({
          rank: r.rank,
          userId: r.id,
          name: r.name,
          reportsTo: r.reportsTo,
          submissions: r.submissions,
          joinings: r.joinings,
          interviews: r.interviews,
          selections: r.selections,
          score: r.score,
          badges: r.badges,
          submissionsTarget: targetOf.get(r.id)?.submissionsTarget ?? 0,
          joiningsTarget: targetOf.get(r.id)?.joiningsTarget ?? 0,
          ...todayOf(r.id),
          activity: activityOf.get(r.id) ?? {
            calls: 0,
            lineups: 0,
            interviews: 0,
            selections: 0,
          },
        })),
        total: matching.length,
        page: query.page,
        pageSize: query.pageSize,
        month,
        teamLeadsRanked,
        points,
        sort,
      };
    }, READ_TRANSACTION);
  }

  /**
   * A recruiter's own month and rank among the recruiters who report to the same team lead
   * (just themselves when they report to no one). Only their rank and the group's size leave
   * the API; colleagues' names and numbers do not. A team lead gets the same view, among the team
   * leads of their manager, when the `performance.teamLeadTargets` setting is on (403 otherwise).
   */
  async mine(
    user: Caller,
    query: MyPerformanceQuery,
    now = new Date(),
  ): Promise<MyPerformanceResponse> {
    const month = query.month ?? currentMonth(now);
    if (
      user.role === 'TL' &&
      !(await this.settings.get(TEAM_LEAD_SETTING, user.agencyId))
    ) {
      throw new ForbiddenException('Team leads have no targets or rank.');
    }
    const role = user.role === 'TL' ? 'TL' : 'RECRUITER';
    return this.prisma.$transaction(async (db) => {
      const group =
        user.reportsToId === null
          ? [{ id: user.id, name: '' }]
          : await db.user.findMany({
              where: {
                role,
                archivedAt: null,
                reportsToId: user.reportsToId,
                agencyId: user.agencyId,
              },
              select: { id: true, name: true },
              orderBy: { id: 'asc' },
              take: LEADERBOARD_MAX_PEOPLE + 1,
            });
      if (group.length > LEADERBOARD_MAX_PEOPLE) {
        throw new BadRequestException(
          `Your rank group has more than ${LEADERBOARD_MAX_PEOPLE} people.`,
        );
      }
      const ids = group.map((p) => p.id);
      const points = await readPoints(this.settings, user.agencyId);
      const [scores, extras] = await Promise.all([
        monthScores(db, ids, month),
        monthExtras(db, ids, month),
      ]);
      const ranked = rankPeople(
        withBadges(
          group.map((p) => ({
            ...p,
            ...scorePerson(
              scoreOf(scores, p.id),
              extrasOf(extras, p.id),
              points,
            ),
          })),
        ),
      );
      const self = ranked.find((p) => p.id === user.id);
      const target = await db.performanceTarget.findUnique({
        where: { userId_month: { userId: user.id, month: monthDate(month) } },
        select: { submissionsTarget: true, joiningsTarget: true },
      });
      const today = (await todayProgress(db, [user.id], now))(user.id);
      return {
        month,
        submissions: self?.submissions ?? 0,
        joinings: self?.joinings ?? 0,
        interviews: self?.interviews ?? 0,
        selections: self?.selections ?? 0,
        score: self?.score ?? 0,
        badges: self?.badges ?? [],
        points,
        submissionsTarget: target?.submissionsTarget ?? 0,
        joiningsTarget: target?.joiningsTarget ?? 0,
        ...today,
        rank: self?.rank ?? 1,
        outOf: ranked.length || 1,
      };
    }, READ_TRANSACTION);
  }

  /**
   * Sets a recruiter's targets for a month, for this month or a later one. The recruiter must be in
   * the caller's `peopleScope` (a TL's own reports, a Manager's chain, any for the Owner), else 404.
   * With the `performance.teamLeadTargets` setting on, the Owner and a Manager may set a team lead's
   * too; a TL never sets targets for a team lead or for themselves.
   * Setting it again replaces both monthly numbers. The daily goals (T-817, D-155) apply to every day of
   * that month; left out of the body they stay as saved (0 on a new row), and a past month is refused,
   * so a day already gone is never re-judged.
   */
  async setTarget(
    user: Caller,
    dto: SetTargetDto,
    now = new Date(),
  ): Promise<TargetResponse> {
    if (dto.month < currentMonth(now)) {
      throw new BadRequestException(
        'Targets can be set for this month or a later one.',
      );
    }
    const mayTargetTeamLeads =
      user.role !== 'TL' &&
      (await this.settings.get(TEAM_LEAD_SETTING, user.agencyId));
    const person = await this.prisma.user.findFirst({
      where: {
        AND: [
          { id: dto.userId },
          peopleScope(user),
          {
            role: {
              in: mayTargetTeamLeads ? ['RECRUITER', 'TL'] : ['RECRUITER'],
            },
          },
          { archivedAt: null },
        ],
      },
      select: { id: true },
    });
    if (!person) throw new NotFoundException('This person was not found.');
    const month = monthDate(dto.month);
    const values = {
      submissionsTarget: dto.submissionsTarget,
      joiningsTarget: dto.joiningsTarget,
      setById: user.id,
    };
    const daily = {
      dailySubmissionsTarget: dto.dailySubmissionsTarget,
      dailyJoiningsTarget: dto.dailyJoiningsTarget,
    };
    const row = await this.prisma.performanceTarget.upsert({
      where: { userId_month: { userId: person.id, month } },
      create: { userId: person.id, month, ...values, ...daily },
      update: { ...values, ...daily },
      select: {
        userId: true,
        submissionsTarget: true,
        joiningsTarget: true,
        dailySubmissionsTarget: true,
        dailyJoiningsTarget: true,
        setBy: { select: { id: true, name: true } },
        updatedAt: true,
      },
    });
    return {
      ...row,
      month: dto.month,
      updatedAt: row.updatedAt.toISOString(),
    };
  }
}

type Db = Prisma.TransactionClient;

/**
 * Today's counted progress and daily goals for each person (T-817), India day. The goal is the one saved
 * on the month row that today falls in, whatever month the page shows. Returns a lookup (zeros for
 * anyone unknown).
 */
async function todayProgress(db: Db, ids: string[], now: Date) {
  const today = indiaDay(now);
  const [scores, targets] = await Promise.all([
    dayScores(db, ids, today),
    db.performanceTarget.findMany({
      where: {
        userId: { in: ids },
        month: monthDate(today.slice(0, 7)),
      },
      select: {
        userId: true,
        dailySubmissionsTarget: true,
        dailyJoiningsTarget: true,
      },
    }),
  ]);
  const targetOf = new Map(targets.map((t) => [t.userId, t]));
  return (id: string) => ({
    todaySubmissions: scores.get(id)?.submissions ?? 0,
    todayJoinings: scores.get(id)?.joinings ?? 0,
    dailySubmissionsTarget: targetOf.get(id)?.dailySubmissionsTarget ?? 0,
    dailyJoiningsTarget: targetOf.get(id)?.dailyJoiningsTarget ?? 0,
  });
}

function extrasOf(extras: Map<string, MonthExtras>, id: string): MonthExtras {
  return extras.get(id) ?? { interviews: 0, selections: 0, joinedBefore: 0 };
}

function scoreOf(scores: Map<string, MonthScore>, id: string): MonthScore {
  return scores.get(id) ?? { submissions: 0, joinings: 0 };
}
