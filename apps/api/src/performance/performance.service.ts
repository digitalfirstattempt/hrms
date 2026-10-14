import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { SessionUser } from '../auth/dto/session-user.response.js';
import { peopleScope } from '../common/data-scope.js';
import { indiaDay } from '../common/date-only.js';
import { pageArgs } from '../common/pagination.query.js';
import { Prisma } from '../generated/prisma/client.js';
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
  monthDate,
  monthScores,
  rankPeople,
  type MonthScore,
} from './performance-counts.js';

type Caller = Pick<SessionUser, 'id' | 'role' | 'reportsToId'>;

/**
 * The most recruiters one leaderboard ranks. The ranking runs over the whole group so a filtered
 * or paged view keeps the same ranks, so the group has to be bounded.
 */
export const LEADERBOARD_MAX_PEOPLE = 1000;

const REPEATABLE_READ = {
  isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead,
};

/** This month in India, `YYYY-MM`. */
export function currentMonth(now: Date): string {
  return indiaDay(now).slice(0, 7);
}

@Injectable()
export class PerformanceService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * One month's leaderboard of the recruiters the caller may see (`peopleScope`: Owner all, Manager
   * their chain, TL their team). Ranks are over that whole group; `q` and the page only choose which
   * rows come back. Counts: `monthScores`.
   */
  async leaderboard(
    user: Caller,
    query: LeaderboardQuery,
    now = new Date(),
  ): Promise<LeaderboardPage> {
    const month = query.month ?? currentMonth(now);
    return this.prisma.$transaction(async (db) => {
      const people = await db.user.findMany({
        where: {
          AND: [peopleScope(user), { role: 'RECRUITER' }, { archivedAt: null }],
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
          `The leaderboard ranks up to ${LEADERBOARD_MAX_PEOPLE} recruiters.`,
        );
      }
      const scores = await monthScores(
        db,
        people.map((p) => p.id),
        month,
      );
      const ranked = rankPeople(
        people.map((p) => ({ ...p, ...scoreOf(scores, p.id) })),
      );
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
      return {
        items: rows.map((r) => ({
          rank: r.rank,
          userId: r.id,
          name: r.name,
          reportsTo: r.reportsTo,
          submissions: r.submissions,
          joinings: r.joinings,
          submissionsTarget: targetOf.get(r.id)?.submissionsTarget ?? 0,
          joiningsTarget: targetOf.get(r.id)?.joiningsTarget ?? 0,
        })),
        total: matching.length,
        page: query.page,
        pageSize: query.pageSize,
        month,
      };
    }, REPEATABLE_READ);
  }

  /**
   * A recruiter's own month and rank among the recruiters who report to the same team lead
   * (just themselves when they report to no one). Only their rank and the group's size leave
   * the API; colleagues' names and numbers do not.
   */
  async mine(
    user: Caller,
    query: MyPerformanceQuery,
    now = new Date(),
  ): Promise<MyPerformanceResponse> {
    const month = query.month ?? currentMonth(now);
    return this.prisma.$transaction(async (db) => {
      const group =
        user.reportsToId === null
          ? [{ id: user.id, name: '' }]
          : await db.user.findMany({
              where: {
                role: 'RECRUITER',
                archivedAt: null,
                reportsToId: user.reportsToId,
              },
              select: { id: true, name: true },
              orderBy: { id: 'asc' },
              take: LEADERBOARD_MAX_PEOPLE,
            });
      const scores = await monthScores(
        db,
        group.map((p) => p.id),
        month,
      );
      const ranked = rankPeople(
        group.map((p) => ({ ...p, ...scoreOf(scores, p.id) })),
      );
      const self = ranked.find((p) => p.id === user.id);
      const target = await db.performanceTarget.findUnique({
        where: { userId_month: { userId: user.id, month: monthDate(month) } },
        select: { submissionsTarget: true, joiningsTarget: true },
      });
      return {
        month,
        submissions: self?.submissions ?? 0,
        joinings: self?.joinings ?? 0,
        submissionsTarget: target?.submissionsTarget ?? 0,
        joiningsTarget: target?.joiningsTarget ?? 0,
        rank: self?.rank ?? 1,
        outOf: ranked.length || 1,
      };
    }, REPEATABLE_READ);
  }

  /**
   * Sets a recruiter's targets for a month, for this month or a later one. The recruiter must be in
   * the caller's `peopleScope` (a TL's own reports, a Manager's chain, any for the Owner), else 404.
   * Setting it again replaces both numbers.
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
    const person = await this.prisma.user.findFirst({
      where: {
        AND: [
          { id: dto.userId },
          peopleScope(user),
          { role: 'RECRUITER' },
          { archivedAt: null },
        ],
      },
      select: { id: true },
    });
    if (!person) throw new NotFoundException('This recruiter was not found.');
    const month = monthDate(dto.month);
    const values = {
      submissionsTarget: dto.submissionsTarget,
      joiningsTarget: dto.joiningsTarget,
      setById: user.id,
    };
    const row = await this.prisma.performanceTarget.upsert({
      where: { userId_month: { userId: person.id, month } },
      create: { userId: person.id, month, ...values },
      update: values,
      select: {
        userId: true,
        submissionsTarget: true,
        joiningsTarget: true,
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

function scoreOf(scores: Map<string, MonthScore>, id: string): MonthScore {
  return scores.get(id) ?? { submissions: 0, joinings: 0 };
}
