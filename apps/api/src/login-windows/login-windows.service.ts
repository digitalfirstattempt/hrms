import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { LOGIN_WINDOW_MAX_DAYS } from '@fa/shared';
import type { SessionUser } from '../auth/dto/session-user.response.js';
import { userEditScope } from '../common/data-scope.js';
import {
  daysBetween,
  fromDbDate,
  indiaDay,
  toDbDate,
} from '../common/date-only.js';
import { pageArgs } from '../common/pagination.query.js';
import { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type { CreateLoginWindowDto } from './dto/create-login-window.dto.js';
import type { ListLoginWindowsQuery } from './dto/list-login-windows.query.js';
import type {
  LoginWindowPage,
  LoginWindowResponse,
} from './dto/login-window.response.js';

const SELECT = {
  id: true,
  startDate: true,
  endDate: true,
  reason: true,
  revokedAt: true,
  user: { select: { id: true, name: true } },
  grantedBy: { select: { id: true, name: true } },
} satisfies Prisma.LoginWindowSelect;

type Row = Prisma.LoginWindowGetPayload<{ select: typeof SELECT }>;

type Caller = Pick<SessionUser, 'id' | 'role' | 'agencyId' | 'reportsToId'>;

/** The most live (not revoked, not yet ended) windows one person may hold at once. */
export const LOGIN_WINDOW_MAX_LIVE = 10;

const NOT_FOUND = 'This sign-in window was not found.';

function toResponse(row: Row, today: string): LoginWindowResponse {
  const startDate = fromDbDate(row.startDate);
  const endDate = fromDbDate(row.endDate);
  return {
    id: row.id,
    user: row.user,
    grantedBy: row.grantedBy,
    startDate,
    endDate,
    reason: row.reason,
    revokedAt: row.revokedAt ? row.revokedAt.toISOString() : null,
    active: row.revokedAt === null && startDate <= today && today <= endDate,
  };
}

/**
 * Temporary sign-in windows (T-1635, D-1642). A Manager (for the people in their chain) or the
 * Owner approves a date window in which a person may use the app outside their shift or on approved
 * leave; the login gate (`assertMayUse`) is the only reader. People are found with `userEditScope`,
 * so a person outside the caller's reach is a 404. A window is never edited: a wrong one is
 * revoked and another made, and the rows stay as the record. The approval, the revoke (with who) and the first
 * sign-in it let through are read by the audit centre from the row itself (T-2044, D-2163).
 */
@Injectable()
export class LoginWindowsService {
  constructor(private readonly prisma: PrismaService) {}

  async list(
    caller: Caller,
    query: ListLoginWindowsQuery,
    now = new Date(),
  ): Promise<LoginWindowPage> {
    const today = indiaDay(now);
    const where: Prisma.LoginWindowWhereInput = {
      AND: [
        { user: userEditScope(caller) },
        query.userId ? { userId: query.userId } : {},
        query.live
          ? { revokedAt: null, endDate: { gte: toDbDate(today) } }
          : {},
      ],
    };
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.loginWindow.findMany({
        where,
        select: SELECT,
        orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
        ...pageArgs(query),
      }),
      this.prisma.loginWindow.count({ where }),
    ]);
    return {
      items: rows.map((r) => toResponse(r, today)),
      total,
      page: query.page,
      pageSize: query.pageSize,
    };
  }

  async create(
    caller: Caller,
    dto: CreateLoginWindowDto,
    now = new Date(),
  ): Promise<LoginWindowResponse> {
    const today = indiaDay(now);
    if (dto.startDate < today) {
      throw new BadRequestException('The window cannot start in the past.');
    }
    if (dto.endDate < dto.startDate) {
      throw new BadRequestException(
        'The end date must be on or after the start date.',
      );
    }
    if (daysBetween(dto.startDate, dto.endDate) + 1 > LOGIN_WINDOW_MAX_DAYS) {
      throw new BadRequestException(
        `A window can last at most ${LOGIN_WINDOW_MAX_DAYS} days.`,
      );
    }
    const person = await this.prisma.user.findFirst({
      where: { AND: [{ id: dto.userId }, userEditScope(caller)] },
      select: { id: true, archivedAt: true },
    });
    if (!person || person.archivedAt) {
      throw new NotFoundException('This person was not found.');
    }
    const startDate = toDbDate(dto.startDate);
    const endDate = toDbDate(dto.endDate);
    const row = await this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`login_windows:${person.id}`}))`;
      const live: Prisma.LoginWindowWhereInput = {
        userId: person.id,
        revokedAt: null,
        endDate: { gte: toDbDate(today) },
      };
      const same = await tx.loginWindow.findFirst({
        where: { ...live, startDate, endDate },
        select: { id: true },
      });
      if (same) {
        throw new ConflictException(
          'This person already has a sign-in window for these dates.',
        );
      }
      const liveCount = await tx.loginWindow.count({ where: live });
      if (liveCount >= LOGIN_WINDOW_MAX_LIVE) {
        throw new ConflictException(
          `A person can have at most ${LOGIN_WINDOW_MAX_LIVE} live sign-in windows. Revoke one first.`,
        );
      }
      return tx.loginWindow.create({
        data: {
          userId: person.id,
          startDate,
          endDate,
          reason: dto.reason,
          grantedById: caller.id,
        },
        select: SELECT,
      });
    });
    return toResponse(row, today);
  }

  /** Withdraws a window that is still standing. 404 outside the caller's reach, 409 when already withdrawn. */
  async revoke(
    caller: Caller,
    id: string,
    now = new Date(),
  ): Promise<LoginWindowResponse> {
    const current = await this.prisma.loginWindow.findFirst({
      where: { AND: [{ id }, { user: userEditScope(caller) }] },
      select: { id: true },
    });
    if (!current) throw new NotFoundException(NOT_FOUND);
    const { count } = await this.prisma.loginWindow.updateMany({
      where: { id, revokedAt: null },
      data: { revokedAt: now, revokedById: caller.id },
    });
    if (count === 0) {
      throw new ConflictException('This sign-in window was already revoked.');
    }
    const row = await this.prisma.loginWindow.findFirstOrThrow({
      where: { id },
      select: SELECT,
    });
    return toResponse(row, indiaDay(now));
  }
}
