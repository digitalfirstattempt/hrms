import { BadRequestException, Injectable } from '@nestjs/common';
import type { SessionUser } from '../auth/dto/session-user.response.js';
import { peopleScope } from '../common/data-scope.js';
import { READ_TRANSACTION } from '../common/transaction-options.js';
import { monthScores, rankPeople } from '../performance/performance-counts.js';
import {
  currentMonth,
  LEADERBOARD_MAX_PEOPLE,
} from '../performance/performance.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type { TeamPerformersResponse } from './dto/team-performers.response.js';
import { pickPerformers } from './team-performers.js';

type Caller = Pick<SessionUser, 'id' | 'role' | 'reportsToId' | 'agencyId'>;

/**
 * The top and the lowest recruiter of a team lead's team for the dashboard card (T-781, D-117).
 * The group is the active recruiters in the caller's `peopleScope` (their direct reports), the
 * scores are `monthScores` and the order is `rankPeople`: the same as the Performance leaderboard,
 * so the card never disagrees with it. Only names and counts leave the API.
 */
@Injectable()
export class TeamPerformersService {
  constructor(private readonly prisma: PrismaService) {}

  async get(user: Caller, now = new Date()): Promise<TeamPerformersResponse> {
    const month = currentMonth(now);
    return this.prisma.$transaction(async (db) => {
      const people = await db.user.findMany({
        where: {
          AND: [peopleScope(user), { role: 'RECRUITER' }, { archivedAt: null }],
        },
        select: { id: true, name: true },
        orderBy: [{ name: 'asc' }, { id: 'asc' }],
        take: LEADERBOARD_MAX_PEOPLE + 1,
      });
      if (people.length > LEADERBOARD_MAX_PEOPLE) {
        throw new BadRequestException(
          `The team has more than ${LEADERBOARD_MAX_PEOPLE} recruiters.`,
        );
      }
      const scores = await monthScores(
        db,
        people.map((p) => p.id),
        month,
      );
      const ranked = rankPeople(
        people.map((p) => ({
          ...p,
          submissions: scores.get(p.id)?.submissions ?? 0,
          joinings: scores.get(p.id)?.joinings ?? 0,
        })),
      );
      return { month, teamSize: people.length, ...pickPerformers(ranked) };
    }, READ_TRANSACTION);
  }
}
