import {
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { PLATFORM_AGENCY_ID } from '@fa/shared';
import { SessionUser } from '../auth/dto/session-user.response.js';
import { isPlatformOperator } from '../common/agency.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { pageArgs, type PaginationQuery } from '../common/pagination.query.js';
import {
  PlatformAdminChangePage,
  PlatformAdminListResponse,
  PlatformAdminResponse,
  SetPlatformAdminDto,
} from './dto/platform-admin.dto.js';

type Caller = Pick<SessionUser, 'id' | 'role' | 'agencyId' | 'platformAdmin'>;

const NOT_PLATFORM = 'You do not have permission to do this.';
const NO_PERSON = 'This person was not found.';
const NOT_OWNER =
  'Only an active Owner of the platform agency can be a platform admin.';
const LAST_ADMIN = 'There must be at least one platform admin.';

const SELECT = {
  id: true,
  name: true,
  email: true,
  platformAdmin: true,
} as const;

/**
 * Who runs the platform (T-1510, D-770). Only a platform admin reads or changes the flag, and the target must be an
 * active Owner of the platform agency. No agency API, registration or employee DTO ever writes `platformAdmin`. The
 * last admin cannot be removed: the admin rows are locked `FOR UPDATE`, counted, then changed, with the audit row in
 * the same transaction.
 */
@Injectable()
export class PlatformAdminsService {
  constructor(private readonly prisma: PrismaService) {}

  async list(caller: Caller): Promise<PlatformAdminListResponse> {
    assertPlatform(caller);
    const items = await this.prisma.user.findMany({
      where: { agencyId: PLATFORM_AGENCY_ID, role: 'BOSS', archivedAt: null },
      select: SELECT,
      orderBy: [{ name: 'asc' }, { id: 'asc' }],
      take: 100,
    });
    return { items };
  }

  /** Every grant and revoke, newest first (the platform audit view). */
  async changes(
    caller: Caller,
    query: PaginationQuery,
  ): Promise<PlatformAdminChangePage> {
    assertPlatform(caller);
    const [rows, total] = await Promise.all([
      this.prisma.platformAdminChange.findMany({
        ...pageArgs(query),
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        select: {
          id: true,
          userId: true,
          granted: true,
          note: true,
          createdAt: true,
          user: { select: { name: true } },
          actor: { select: { name: true } },
        },
      }),
      this.prisma.platformAdminChange.count(),
    ]);
    return {
      items: rows.map((r) => ({
        id: r.id,
        userId: r.userId,
        userName: r.user.name,
        actorName: r.actor?.name ?? null,
        granted: r.granted,
        note: r.note,
        createdAt: r.createdAt.toISOString(),
      })),
      total,
      page: query.page,
      pageSize: query.pageSize,
    };
  }

  async set(
    caller: Caller,
    userId: string,
    body: SetPlatformAdminDto,
  ): Promise<PlatformAdminResponse> {
    assertPlatform(caller);
    return this.prisma.$transaction(async (tx) => {
      const admins = await tx.$queryRaw<
        { id: string; archivedAt: Date | null }[]
      >`
        SELECT "id", "archivedAt" FROM "users" WHERE "platformAdmin" = true ORDER BY "id" FOR UPDATE`;
      const target = await tx.user.findFirst({
        where: { id: userId, agencyId: PLATFORM_AGENCY_ID },
        select: { ...SELECT, role: true, archivedAt: true },
      });
      if (!target) throw new NotFoundException(NO_PERSON);
      if (target.platformAdmin === body.platformAdmin) {
        throw new ConflictException(
          body.platformAdmin
            ? 'This person is already a platform admin.'
            : 'This person is not a platform admin.',
        );
      }
      if (body.platformAdmin) {
        if (target.role !== 'BOSS' || target.archivedAt)
          throw new ConflictException(NOT_OWNER);
      } else if (!admins.some((a) => a.id !== userId && !a.archivedAt)) {
        // An archived admin cannot operate the platform, so only another active admin counts as "one remains".
        throw new ConflictException(LAST_ADMIN);
      }
      await tx.user.update({
        where: { id: userId },
        data: { platformAdmin: body.platformAdmin },
      });
      await tx.platformAdminChange.create({
        data: {
          userId,
          actorId: caller.id,
          granted: body.platformAdmin,
          note: body.note ?? null,
        },
      });
      return {
        id: target.id,
        name: target.name,
        email: target.email,
        platformAdmin: body.platformAdmin,
      };
    });
  }
}

function assertPlatform(caller: Caller): void {
  if (!isPlatformOperator(caller)) throw new ForbiddenException(NOT_PLATFORM);
}
