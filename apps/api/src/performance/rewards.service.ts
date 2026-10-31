import { REWARD_RECIPIENT_ROLES, isOwner } from '@fa/shared';
import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { SessionUser } from '../auth/dto/session-user.response.js';
import { peopleScope, rewardScope } from '../common/data-scope.js';
import { fromDbDate, monthLabel } from '../common/date-only.js';
import { pageArgs, type PaginationQuery } from '../common/pagination.query.js';
import type { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type { CreateRewardDto } from './dto/create-reward.dto.js';
import type { ListRewardsQuery } from './dto/performance.query.js';
import type {
  RecipientPage,
  RewardPage,
  RewardResponse,
} from './dto/performance.response.js';
import { monthDate } from './performance-counts.js';
import { currentMonth } from './performance.service.js';
import { createNotifications } from '../common/create-notifications.js';

type Caller = Pick<SessionUser, 'id' | 'name' | 'role' | 'reportsToId'>;

/** The notification sentence for the person who is given a reward (T-430, D-019). */
export function rewardGivenMessage(by: string, title: string, month: string) {
  return `${by} gave you a reward for ${monthLabel(month)}: ${title}`;
}

/** The fields of `RewardResponse`. */
const REWARD_SELECT = {
  id: true,
  month: true,
  title: true,
  note: true,
  recipient: { select: { id: true, name: true, role: true } },
  grantedBy: { select: { id: true, name: true } },
  createdAt: true,
} satisfies Prisma.PerformanceRewardSelect;

type RewardRow = Prisma.PerformanceRewardGetPayload<{
  select: typeof REWARD_SELECT;
}>;

function toResponse(row: RewardRow): RewardResponse {
  return {
    ...row,
    month: fromDbDate(row.month).slice(0, 7),
    createdAt: row.createdAt.toISOString(),
  };
}

/** Manual rewards and badges (T-405, D-055). */
@Injectable()
export class RewardsService {
  constructor(private readonly prisma: PrismaService) {}

  /** Rewards the caller may read (`rewardScope`), newest month first. */
  async list(user: Caller, query: ListRewardsQuery): Promise<RewardPage> {
    const filters: Prisma.PerformanceRewardWhereInput[] = [
      rewardScope(user),
      { archivedAt: null },
    ];
    if (query.month) filters.push({ month: monthDate(query.month) });
    if (query.recipientId) filters.push({ recipientId: query.recipientId });
    if (query.q) {
      const contains = { contains: query.q, mode: 'insensitive' } as const;
      filters.push({
        OR: [{ title: contains }, { recipient: { name: contains } }],
      });
    }
    const where: Prisma.PerformanceRewardWhereInput = { AND: filters };
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.performanceReward.findMany({
        where,
        select: REWARD_SELECT,
        orderBy: [{ month: 'desc' }, { createdAt: 'desc' }, { id: 'asc' }],
        ...pageArgs(query),
      }),
      this.prisma.performanceReward.count({ where }),
    ]);
    return {
      items: rows.map(toResponse),
      total,
      page: query.page,
      pageSize: query.pageSize,
    };
  }

  /** The people the caller may give a reward to (the rule `grant` applies), by name; `q` searches the name. */
  async recipients(
    user: Caller,
    query: PaginationQuery,
  ): Promise<RecipientPage> {
    const where: Prisma.UserWhereInput = {
      AND: [
        peopleScope(user),
        { role: { in: [...REWARD_RECIPIENT_ROLES] } },
        { archivedAt: null },
        { id: { not: user.id } },
        query.q ? { name: { contains: query.q, mode: 'insensitive' } } : {},
      ],
    };
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.user.findMany({
        where,
        select: { id: true, name: true, role: true },
        orderBy: [{ name: 'asc' }, { id: 'asc' }],
        ...pageArgs(query),
      }),
      this.prisma.user.count({ where }),
    ]);
    return { items: rows, total, page: query.page, pageSize: query.pageSize };
  }

  /**
   * Gives a reward to a team lead or recruiter in the caller's `peopleScope`, never to themselves,
   * for this month or an earlier one. Outside the scope is a 404. The recipient gets a
   * `REWARD_GIVEN` notification in the same transaction (T-430).
   */
  async grant(
    user: Caller,
    dto: CreateRewardDto,
    now = new Date(),
  ): Promise<RewardResponse> {
    if (dto.month > currentMonth(now)) {
      throw new BadRequestException(
        'A reward can be for this month or an earlier one.',
      );
    }
    const recipient = await this.prisma.user.findFirst({
      where: {
        AND: [
          { id: dto.recipientId },
          peopleScope(user),
          { role: { in: [...REWARD_RECIPIENT_ROLES] } },
          { archivedAt: null },
          { id: { not: user.id } },
        ],
      },
      select: { id: true },
    });
    if (!recipient) throw new NotFoundException('This person was not found.');
    return this.prisma.$transaction(async (tx) => {
      const row = await tx.performanceReward.create({
        data: {
          recipientId: recipient.id,
          month: monthDate(dto.month),
          title: dto.title,
          note: dto.note ?? null,
          grantedById: user.id,
        },
        select: REWARD_SELECT,
      });
      // The recipient is never the giver (checked above), so this never notifies the caller.
      await createNotifications(tx, [
        {
          userId: recipient.id,
          kind: 'REWARD_GIVEN',
          month: dto.month,
          message: rewardGivenMessage(user.name, row.title, dto.month),
        },
      ]);
      return toResponse(row);
    });
  }

  /**
   * Withdraws a reward (archives it). The Owner may withdraw any; a Manager only the ones they gave,
   * and only while the recipient is in their scope. Anything else is a 404.
   */
  async withdraw(user: Caller, id: string): Promise<RewardResponse> {
    const found = await this.prisma.performanceReward.findFirst({
      where: {
        AND: [
          { id },
          rewardScope(user),
          { archivedAt: null },
          isOwner(user.role) ? {} : { grantedById: user.id },
        ],
      },
      select: { id: true },
    });
    if (!found) throw new NotFoundException('This reward was not found.');
    // `archivedAt: null` again, so a withdrawal racing this one changes nothing.
    const { count } = await this.prisma.performanceReward.updateMany({
      where: { id, archivedAt: null },
      data: { archivedAt: new Date() },
    });
    if (count === 0) {
      throw new ConflictException('This reward was already withdrawn.');
    }
    const row = await this.prisma.performanceReward.findUniqueOrThrow({
      where: { id },
      select: REWARD_SELECT,
    });
    return toResponse(row);
  }
}
