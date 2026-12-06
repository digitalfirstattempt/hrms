import {
  BadRequestException,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import { isManager, isOwner } from '@fa/shared';
import type { SessionUser } from '../auth/dto/session-user.response.js';
import { inAgency } from '../common/agency.js';
import { pageArgs } from '../common/pagination.query.js';
import type { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type {
  DefaultOnboardingOwnerResponse,
  OnboardingOwnerOptionPage,
  OnboardingOwnerOptionsQuery,
} from './dto/onboarding-owner.dto.js';
import {
  DEFAULT_ONBOARDING_ROLES,
  NOT_A_DEFAULT_ONBOARDING_OWNER,
} from './onboarding-owner.js';

type Caller = Pick<SessionUser, 'id' | 'role' | 'agencyId'>;

/**
 * Onboarding owners (T-1715, FLOW-036, D-2191): the agency's default, the people a client's onboarding owner may be,
 * and the check a client write runs. Who is told is `onboardingOwnerOf`, read by the Selected and Joined notice.
 */
@Injectable()
export class OnboardingOwnerService {
  constructor(private readonly prisma: PrismaService) {}

  async getDefault(caller: Caller): Promise<DefaultOnboardingOwnerResponse> {
    const agency = await this.prisma.agency.findUniqueOrThrow({
      where: { id: caller.agencyId },
      select: { onboardingOwner: { select: { id: true, name: true } } },
    });
    return { owner: agency.onboardingOwner };
  }

  /** Sets or clears the default; it must be an active Owner, Manager or Team Lead of the agency. */
  async setDefault(
    caller: Caller,
    userId: string | null,
  ): Promise<DefaultOnboardingOwnerResponse> {
    if (userId !== null) {
      const person = await this.prisma.user.findFirst({
        where: {
          id: userId,
          ...inAgency(caller),
          archivedAt: null,
          role: { in: [...DEFAULT_ONBOARDING_ROLES] },
        },
        select: { id: true },
      });
      if (!person)
        throw new BadRequestException(NOT_A_DEFAULT_ONBOARDING_OWNER);
    }
    // Locked so two changes at once each log the owner they replaced (T-2103, D-2262).
    await this.prisma.$transaction(async (tx) => {
      const [before] = await tx.$queryRaw<
        { onboardingOwnerId: string | null }[]
      >`SELECT "onboardingOwnerId" FROM "agencies" WHERE "id" = ${caller.agencyId} FOR UPDATE`;
      const from = before?.onboardingOwnerId ?? null;
      if (from === userId) return;
      await tx.agency.update({
        where: { id: caller.agencyId },
        data: { onboardingOwnerId: userId },
      });
      await tx.onboardingOwnerChange.create({
        data: {
          agencyId: caller.agencyId,
          fromOwnerId: from,
          toOwnerId: userId,
          changedById: caller.id,
        },
      });
    });
    return this.getDefault(caller);
  }

  /**
   * The people who may own onboarding, by name: for `managerId`, the Owners, that Manager and their Team Leads; with
   * none, every active Owner, Manager and Team Lead (the default's choices). A Manager asks only for themselves.
   */
  async options(
    caller: Caller,
    query: OnboardingOwnerOptionsQuery,
  ): Promise<OnboardingOwnerOptionPage> {
    // Only the Owner, or a Manager asking about themselves (the route is Owner and Manager; this is the second lock).
    const asksForSelf = isManager(caller.role) && query.managerId === caller.id;
    if (!isOwner(caller.role) && !asksForSelf) {
      throw new ForbiddenException(
        'You can only list the people for your own clients.',
      );
    }
    const who: Prisma.UserWhereInput = query.managerId
      ? {
          OR: [
            { role: 'BOSS' },
            { id: query.managerId },
            { role: 'TL', reportsToId: query.managerId },
          ],
        }
      : { role: { in: [...DEFAULT_ONBOARDING_ROLES] } };
    const where: Prisma.UserWhereInput = {
      AND: [
        inAgency(caller),
        { archivedAt: null },
        who,
        query.q ? { name: { contains: query.q, mode: 'insensitive' } } : {},
      ],
    };
    const [items, total] = await this.prisma.$transaction([
      this.prisma.user.findMany({
        where,
        select: { id: true, name: true, role: true },
        orderBy: [{ name: 'asc' }, { id: 'asc' }],
        ...pageArgs(query),
      }),
      this.prisma.user.count({ where }),
    ]);
    return { items, total, page: query.page, pageSize: query.pageSize };
  }
}
