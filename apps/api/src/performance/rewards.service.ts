import { REWARD_RECIPIENT_ROLES, isOwner, type RewardStatus } from '@fa/shared';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { SessionUser } from '../auth/dto/session-user.response.js';
import { inAgency } from '../common/agency.js';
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

type Caller = Pick<
  SessionUser,
  'id' | 'name' | 'role' | 'reportsToId' | 'agencyId'
>;

/** The notification sentence for the person who is given a reward (T-430, D-019). */
export function rewardGivenMessage(by: string, title: string, month: string) {
  return `${by} gave you a reward for ${monthLabel(month)}: ${title}`;
}

/** The notification sentence for the person who gave a reward, when its recipient claims the gift (T-815). */
export function rewardClaimedMessage(by: string, title: string, month: string) {
  return `${by} claimed their reward for ${monthLabel(month)}: ${title}`;
}

/** The fields of `RewardResponse`. */
const REWARD_SELECT = {
  id: true,
  month: true,
  title: true,
  note: true,
  gift: true,
  status: true,
  claimedAt: true,
  handedOverAt: true,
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
    claimedAt: row.claimedAt?.toISOString() ?? null,
    handedOverAt: row.handedOverAt?.toISOString() ?? null,
    createdAt: row.createdAt.toISOString(),
  };
}

/** Manual rewards and badges (T-405, D-055) and the claim and hand-over of their gifts (T-815, D-141). */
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
          gift: dto.gift ?? null,
          grantedById: user.id,
          statusChanges: {
            create: {
              fromStatus: null,
              toStatus: 'GIVEN',
              changedById: user.id,
            },
          },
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

  /**
   * The recipient claims the gift of a reward (T-815): Given to Claimed. Only the recipient (403 for anyone else),
   * only a reward with a gift (409), only once (409). The giver gets a `REWARD_CLAIMED` notification and the
   * status log gets a row, in the same transaction.
   */
  async claim(
    user: Caller,
    id: string,
    now = new Date(),
  ): Promise<RewardResponse> {
    const reward = await this.liveReward(user, id);
    if (reward.recipient.id !== user.id) {
      throw new ForbiddenException(
        'Only the person this reward was given to can claim it.',
      );
    }
    if (!reward.gift) {
      throw new ConflictException('This reward has no gift to claim.');
    }
    return this.prisma.$transaction(async (tx) => {
      const row = await this.changeStatus(tx, reward, 'CLAIMED', user.id, {
        claimedAt: now,
      });
      const month = fromDbDate(reward.month).slice(0, 7);
      await createNotifications(tx, [
        {
          userId: reward.grantedBy.id,
          kind: 'REWARD_CLAIMED',
          month,
          message: rewardClaimedMessage(user.name, reward.title, month),
        },
      ]);
      return toResponse(row);
    });
  }

  /**
   * The person who gave a reward marks its gift handed over (T-815): Claimed to Handed over. Only the giver (403
   * for anyone else, the Owner included), and only after the recipient claimed it (409).
   */
  async handOver(
    user: Caller,
    id: string,
    now = new Date(),
  ): Promise<RewardResponse> {
    const reward = await this.liveReward(user, id);
    if (reward.grantedBy.id !== user.id) {
      throw new ForbiddenException(
        'Only the person who gave this reward can hand it over.',
      );
    }
    return this.prisma.$transaction(async (tx) =>
      toResponse(
        await this.changeStatus(tx, reward, 'HANDED_OVER', user.id, {
          handedOverAt: now,
        }),
      ),
    );
  }

  /**
   * A reward that is not withdrawn, by id, that the caller may see: in their agency and in their `rewardScope`, or
   * one they were given or gave. Anything else is a 404, so an id never shows whether it exists. The caller then
   * checks that the person may act on it (403).
   */
  private async liveReward(user: Caller, id: string): Promise<RewardRow> {
    const reward = await this.prisma.performanceReward.findFirst({
      where: {
        id,
        archivedAt: null,
        recipient: inAgency(user),
        OR: [
          rewardScope(user),
          { recipientId: user.id },
          { grantedById: user.id },
        ],
      },
      select: REWARD_SELECT,
    });
    if (!reward) throw new NotFoundException('This reward was not found.');
    return reward;
  }

  /**
   * Moves a reward one step along Given, Claimed, Handed over and writes the log row. The update names the status
   * it expects, so two requests at once change it once and the other is a 409.
   */
  private async changeStatus(
    tx: Prisma.TransactionClient,
    reward: RewardRow,
    to: Exclude<RewardStatus, 'GIVEN'>,
    changedById: string,
    dates: { claimedAt: Date } | { handedOverAt: Date },
  ): Promise<RewardRow> {
    const from: RewardStatus = to === 'CLAIMED' ? 'GIVEN' : 'CLAIMED';
    if (reward.status !== from) {
      throw new ConflictException(statusConflict(reward.status, to));
    }
    const { count } = await tx.performanceReward.updateMany({
      where: { id: reward.id, status: from, archivedAt: null },
      data: { status: to, ...dates },
    });
    if (count === 0) {
      throw new ConflictException(
        'This reward was changed just now. Reload and try again.',
      );
    }
    await tx.performanceRewardStatusChange.create({
      data: {
        rewardId: reward.id,
        fromStatus: from,
        toStatus: to,
        changedById,
      },
    });
    return tx.performanceReward.findUniqueOrThrow({
      where: { id: reward.id },
      select: REWARD_SELECT,
    });
  }
}

/** Why a step is out of order: the reward is not at the status the step starts from. */
function statusConflict(
  status: RewardStatus,
  to: Exclude<RewardStatus, 'GIVEN'>,
): string {
  if (to === 'CLAIMED') return 'This reward was already claimed.';
  return status === 'GIVEN'
    ? 'The recipient has not claimed this reward yet.'
    : 'This reward was already handed over.';
}
