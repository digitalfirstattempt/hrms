import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { DAILY_COUNT_ROLES } from '@fa/shared';
import type { SessionUser } from '../auth/dto/session-user.response.js';
import { isUniqueViolation } from '../common/prisma-errors.js';
import { peopleScope } from '../common/data-scope.js';
import { PERSON_SELECT } from '../common/person-summary.response.js';
import { indiaDay, isRealDay, toDbDate } from '../common/date-only.js';
import { PrismaService } from '../prisma/prisma.service.js';
import {
  type Counts,
  dayRow,
  editableUntil,
  isMonthLocked,
  monthDays,
  sumCounts,
} from './daily-counts.js';
import type { DailyCountsQuery } from './dto/daily-counts.query.js';
import type {
  DailyCountMonthResponse,
  DailyCountDay,
  PersonDailyCountsResponse,
} from './dto/daily-counts.response.js';
import type {
  CorrectDailyCountDto,
  SaveDailyCountDto,
} from './dto/save-daily-count.dto.js';

type Caller = Pick<SessionUser, 'id' | 'role' | 'reportsToId' | 'agencyId'>;

/**
 * Calls and activity (T-796, F-081, D-130). A Manager, Team Lead or Recruiter types in their own four counts for each
 * working day; the month locks `DAILY_COUNT_GRACE_DAYS` days after it ends and from then only the Owner corrects a day,
 * with a reason. Every save that changes a day writes an audit row in the same transaction. People above read the days
 * of the people in their `peopleScope`; the monthly totals on the leaderboard come from `monthTotals`.
 */
@Injectable()
export class DailyCountsService {
  constructor(private readonly prisma: PrismaService) {}

  /** The caller's own month. */
  mine(
    user: Caller,
    query: DailyCountsQuery,
    now = new Date(),
  ): Promise<DailyCountMonthResponse> {
    return this.month(user.id, query.month ?? indiaDay(now).slice(0, 7), now);
  }

  /** One person's month for someone who sees them (`peopleScope`); anyone else gets 404. */
  async ofPerson(
    user: Caller,
    userId: string,
    query: DailyCountsQuery,
    now = new Date(),
  ): Promise<PersonDailyCountsResponse> {
    const person = await this.person(user, userId);
    const month = await this.month(
      person.id,
      query.month ?? indiaDay(now).slice(0, 7),
      now,
    );
    return { ...month, person };
  }

  /**
   * Saves the caller's counts for a day, a day that is not after today (India) in a month that is not locked.
   * Saving again replaces the four numbers.
   */
  async saveMine(
    user: Caller,
    dto: SaveDailyCountDto,
    now = new Date(),
  ): Promise<DailyCountDay> {
    const today = indiaDay(now);
    assertDay(dto.day, today);
    if (isMonthLocked(dto.day.slice(0, 7), today)) {
      throw new ConflictException(
        `This month is locked since ${editableUntil(dto.day.slice(0, 7))}. Ask the Owner to correct a day.`,
      );
    }
    return this.write(user.id, user.id, dto, null);
  }

  /** The Owner corrects someone's day in any month, with a reason that is kept in the audit row. */
  async correct(
    user: Caller,
    dto: CorrectDailyCountDto,
    now = new Date(),
  ): Promise<DailyCountDay> {
    assertDay(dto.day, indiaDay(now));
    const person = await this.person(user, dto.userId);
    return this.write(person.id, user.id, dto, dto.reason);
  }

  private async month(
    userId: string,
    month: string,
    now: Date,
  ): Promise<DailyCountMonthResponse> {
    const rows = await this.prisma.dailyCount.findMany({
      where: { userId, day: monthDays(month) },
      select: {
        day: true,
        calls: true,
        lineups: true,
        interviews: true,
        selections: true,
      },
      orderBy: { day: 'asc' },
      take: 32,
    });
    return {
      month,
      days: rows.map(dayRow),
      totals: sumCounts(rows),
      editableUntil: editableUntil(month),
      locked: isMonthLocked(month, indiaDay(now)),
    };
  }

  /** A person the caller may see who keeps counts (not archived), else 404. */
  private async person(user: Caller, userId: string) {
    const person = await this.prisma.user.findFirst({
      where: {
        AND: [
          { id: userId },
          peopleScope(user),
          { role: { in: [...DAILY_COUNT_ROLES] } },
          { archivedAt: null },
        ],
      },
      select: PERSON_SELECT,
    });
    if (!person) throw new NotFoundException('This person was not found.');
    return person;
  }

  /**
   * Two first saves of the same day race on the unique (user, day): the loser's transaction is
   * aborted, so it runs once more and then updates the row the winner made.
   */
  private async write(
    userId: string,
    changedById: string,
    dto: SaveDailyCountDto,
    reason: string | null,
  ): Promise<DailyCountDay> {
    try {
      return await this.writeOnce(userId, changedById, dto, reason);
    } catch (error) {
      if (!isUniqueViolation(error)) throw error;
    }
    try {
      return await this.writeOnce(userId, changedById, dto, reason);
    } catch (error) {
      if (!isUniqueViolation(error)) throw error;
      throw new ConflictException(
        'This day was just saved by someone else. Reload and try again.',
      );
    }
  }

  private writeOnce(
    userId: string,
    changedById: string,
    dto: SaveDailyCountDto,
    reason: string | null,
  ): Promise<DailyCountDay> {
    const day = toDbDate(dto.day);
    const counts: Counts = {
      calls: dto.calls,
      lineups: dto.lineups,
      interviews: dto.interviews,
      selections: dto.selections,
    };
    return this.prisma.$transaction(async (db) => {
      const before = await db.dailyCount.findUnique({
        where: { userId_day: { userId, day } },
        select: {
          calls: true,
          lineups: true,
          interviews: true,
          selections: true,
        },
      });
      const row = await db.dailyCount.upsert({
        where: { userId_day: { userId, day } },
        create: { userId, day, ...counts, enteredById: changedById },
        update: { ...counts, enteredById: changedById },
        select: {
          id: true,
          day: true,
          calls: true,
          lineups: true,
          interviews: true,
          selections: true,
        },
      });
      // A save that changes nothing leaves no audit row, except the first of a day (even with all zeros).
      const changed =
        !before || DAILY_KEYS.some((k) => before[k] !== counts[k]);
      if (changed) {
        await db.dailyCountChange.create({
          data: {
            dailyCountId: row.id,
            fromValue: before ?? undefined,
            toValue: counts,
            reason,
            changedById,
          },
        });
      }
      return dayRow(row);
    });
  }
}

const DAILY_KEYS = ['calls', 'lineups', 'interviews', 'selections'] as const;

/** The day must be a real calendar day and not after today in India. */
function assertDay(day: string, today: string): void {
  if (!isRealDay(day)) {
    throw new BadRequestException('Enter a real day as YYYY-MM-DD.');
  }
  if (day > today) {
    throw new BadRequestException('A day that has not come cannot be logged.');
  }
}
