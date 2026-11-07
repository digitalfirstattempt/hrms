import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { SUBSCRIPTION_TRIAL_PLAN_CODE } from '@fa/shared';
import type { SessionUser } from '../auth/dto/session-user.response.js';
import { isPlatformOperator } from '../common/agency.js';
import { pageArgs, type PaginationQuery } from '../common/pagination.query.js';
import { isUniqueViolation } from '../common/prisma-errors.js';
import { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type {
  CreatePlanDto,
  PlatformPlanChangePage,
  PlatformPlanPage,
  PlatformPlanResponse,
  UpdatePlanDto,
} from './dto/platform-plan.dto.js';

type Caller = Pick<SessionUser, 'id' | 'role' | 'agencyId' | 'platformAdmin'>;

const NOT_PLATFORM = 'Only the platform owner can do this.';

const PLAN_SELECT = {
  id: true,
  code: true,
  name: true,
  description: true,
  monthlyPaise: true,
  yearlyPaise: true,
  sortOrder: true,
  active: true,
  maxSeats: true,
  maxBranches: true,
  maxStorageMb: true,
  maxAiCalls: true,
  maxApiCalls: true,
} satisfies Prisma.SubscriptionPlanSelect;

type PlanRow = Prisma.SubscriptionPlanGetPayload<{
  select: typeof PLAN_SELECT;
}>;

const EDITABLE = [
  'name',
  'description',
  'monthlyPaise',
  'yearlyPaise',
  'active',
  'maxSeats',
  'maxBranches',
  'maxStorageMb',
  'maxAiCalls',
  'maxApiCalls',
] as const satisfies readonly (keyof PlanRow)[];

/**
 * Edits to the plan catalogue (T-1520, D-803). The catalogue is platform-wide, so every method starts with the platform
 * check (403, no query) and every create or edit writes one `subscription_plan_changes` row in the same transaction.
 * An edit locks the plan row, so two edits do not overwrite each other. Agencies already on a plan keep their price
 * until their next renewal, which reads the plan again.
 */
@Injectable()
export class PlatformPlansService {
  constructor(private readonly prisma: PrismaService) {}

  async list(
    caller: Caller,
    query: PaginationQuery,
  ): Promise<PlatformPlanPage> {
    assertPlatform(caller);
    const [items, total] = await this.prisma.$transaction([
      this.prisma.subscriptionPlan.findMany({
        select: PLAN_SELECT,
        orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }],
        ...pageArgs(query),
      }),
      this.prisma.subscriptionPlan.count(),
    ]);
    return {
      items,
      total,
      page: query.page,
      pageSize: query.pageSize,
    };
  }

  async create(
    caller: Caller,
    dto: CreatePlanDto,
  ): Promise<PlatformPlanResponse> {
    assertPlatform(caller);
    try {
      return await this.prisma.$transaction(async (tx) => {
        const sortOrder =
          dto.sortOrder ??
          ((await tx.subscriptionPlan.aggregate({ _max: { sortOrder: true } }))
            ._max.sortOrder ?? 0) + 1;
        const plan = await tx.subscriptionPlan.create({
          data: {
            code: dto.code,
            name: dto.name,
            description: dto.description,
            monthlyPaise: dto.monthlyPaise,
            yearlyPaise: dto.yearlyPaise,
            sortOrder,
            active: dto.active ?? true,
            maxSeats: dto.maxSeats ?? null,
            maxBranches: dto.maxBranches ?? null,
            maxStorageMb: dto.maxStorageMb ?? null,
            maxAiCalls: dto.maxAiCalls ?? null,
            maxApiCalls: dto.maxApiCalls ?? null,
          },
          select: PLAN_SELECT,
        });
        await tx.subscriptionPlanChange.create({
          data: {
            planId: plan.id,
            action: 'CREATED',
            fromValue: Prisma.DbNull,
            toValue: plan,
            changedById: caller.id,
          },
        });
        return plan;
      });
    } catch (e) {
      if (isUniqueViolation(e)) {
        throw new ConflictException(
          'A plan with this code or order already exists.',
        );
      }
      throw e;
    }
  }

  async update(
    caller: Caller,
    id: string,
    dto: UpdatePlanDto,
  ): Promise<PlatformPlanResponse> {
    assertPlatform(caller);
    return this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT "id" FROM "subscription_plans" WHERE "id" = ${id} FOR UPDATE`;
      const before = await tx.subscriptionPlan.findUnique({
        where: { id },
        select: PLAN_SELECT,
      });
      if (!before) throw new NotFoundException('Plan not found.');
      const data: Prisma.SubscriptionPlanUpdateInput = {};
      const from: Record<string, unknown> = {};
      const to: Record<string, unknown> = {};
      for (const key of EDITABLE) {
        const next = dto[key];
        if (next === undefined || next === before[key]) continue;
        if (next === null && (key === 'name' || key === 'description')) {
          throw new BadRequestException(`Enter the plan ${key}.`);
        }
        Object.assign(data, { [key]: next });
        from[key] = before[key];
        to[key] = next;
      }
      if (Object.keys(to).length === 0) {
        throw new BadRequestException('Nothing was changed.');
      }
      if (
        data.active === false &&
        before.code === SUBSCRIPTION_TRIAL_PLAN_CODE
      ) {
        throw new ConflictException(
          'New agencies start their trial on this plan, so it cannot be switched off.',
        );
      }
      const plan = await tx.subscriptionPlan.update({
        where: { id },
        data,
        select: PLAN_SELECT,
      });
      await tx.subscriptionPlanChange.create({
        data: {
          planId: id,
          action: 'UPDATED',
          fromValue: from as Prisma.InputJsonObject,
          toValue: to as Prisma.InputJsonObject,
          changedById: caller.id,
        },
      });
      return plan;
    });
  }

  async changes(
    caller: Caller,
    query: PaginationQuery,
    planId?: string,
  ): Promise<PlatformPlanChangePage> {
    assertPlatform(caller);
    const where: Prisma.SubscriptionPlanChangeWhereInput = planId
      ? { planId }
      : {};
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.subscriptionPlanChange.findMany({
        where,
        select: {
          id: true,
          planId: true,
          action: true,
          fromValue: true,
          toValue: true,
          createdAt: true,
          plan: { select: { code: true } },
          changedBy: { select: { id: true, name: true } },
        },
        orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
        ...pageArgs(query),
      }),
      this.prisma.subscriptionPlanChange.count({ where }),
    ]);
    return {
      items: rows.map((r) => ({
        id: r.id,
        planId: r.planId,
        planCode: r.plan.code,
        action: r.action,
        fromValue: r.fromValue as Record<string, unknown> | null,
        toValue: r.toValue as Record<string, unknown>,
        changedBy: r.changedBy,
        createdAt: r.createdAt.toISOString(),
      })),
      total,
      page: query.page,
      pageSize: query.pageSize,
    };
  }
}

function assertPlatform(caller: Caller): void {
  if (!isPlatformOperator(caller)) throw new ForbiddenException(NOT_PLATFORM);
}
