import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { inAgency, isPlatformOperator } from '../common/agency.js';
import type { Prisma } from '../generated/prisma/client.js';
import { pageArgs, type PaginationQuery } from '../common/pagination.query.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type { SessionUser } from './dto/session-user.response.js';
import type {
  DeviceSessionPage,
  ListLoginRecordsQuery,
  LoginRecordPage,
} from './dto/session-security.dto.js';

export const END_THIS_DEVICE = 'Use Sign out to end this device.';
export const SESSION_NOT_FOUND = 'That device is not signed in.';

/**
 * The caller's own devices and sign-in history, plus the Owner's company-wide history
 * (T-867, D-174, D-175). A person only ever reaches their own `user_sessions` rows: every query
 * filters on the caller's id, so another person's device id is a 404.
 */
@Injectable()
export class SessionSecurityService {
  constructor(private readonly prisma: PrismaService) {}

  async listSessions(
    caller: SessionUser,
    currentSessionId: string,
    query: PaginationQuery,
  ): Promise<DeviceSessionPage> {
    const where: Prisma.UserSessionWhereInput = {
      userId: caller.id,
      revokedAt: null,
      expiresAt: { gt: new Date() },
    };
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.userSession.findMany({
        where,
        select: {
          id: true,
          ip: true,
          userAgent: true,
          createdAt: true,
          lastSeenAt: true,
          expiresAt: true,
        },
        orderBy: [{ lastSeenAt: 'desc' }, { id: 'asc' }],
        ...pageArgs(query),
      }),
      this.prisma.userSession.count({ where }),
    ]);
    return {
      items: rows.map((row) => ({
        id: row.id,
        ip: row.ip,
        userAgent: row.userAgent,
        createdAt: row.createdAt.toISOString(),
        lastSeenAt: row.lastSeenAt.toISOString(),
        expiresAt: row.expiresAt.toISOString(),
        current: row.id === currentSessionId,
      })),
      total,
      page: query.page,
      pageSize: query.pageSize,
    };
  }

  /** Signs one of the caller's other devices out. The request's own device signs out through `POST /auth/logout`. */
  async revoke(
    caller: SessionUser,
    currentSessionId: string,
    id: string,
  ): Promise<void> {
    if (id === currentSessionId) throw new BadRequestException(END_THIS_DEVICE);
    const { count } = await this.prisma.userSession.updateMany({
      where: {
        id,
        userId: caller.id,
        revokedAt: null,
        expiresAt: { gt: new Date() },
      },
      data: { revokedAt: new Date() },
    });
    if (count === 0) throw new NotFoundException(SESSION_NOT_FOUND);
  }

  /** Signs every device out except the one making the request. */
  async revokeOthers(
    caller: SessionUser,
    currentSessionId: string,
  ): Promise<void> {
    await this.prisma.userSession.updateMany({
      where: {
        userId: caller.id,
        id: { not: currentSessionId },
        revokedAt: null,
      },
      data: { revokedAt: new Date() },
    });
  }

  /** The caller's own attempts: right and wrong passwords typed for their login. */
  ownRecords(
    caller: SessionUser,
    query: ListLoginRecordsQuery,
  ): Promise<LoginRecordPage> {
    return this.records({ userId: caller.id }, query);
  }

  /**
   * The attempts on the caller's agency's people. The controller limits this to the Owner. An attempt for an email no
   * person has belongs to no agency, so only the platform operator's Owner sees those (T-1501, D-790).
   */
  allRecords(
    caller: SessionUser,
    query: ListLoginRecordsQuery,
  ): Promise<LoginRecordPage> {
    return this.records(
      isPlatformOperator(caller)
        ? { OR: [{ user: inAgency(caller) }, { userId: null }] }
        : { user: inAgency(caller) },
      query,
    );
  }

  private async records(
    scope: Prisma.LoginRecordWhereInput,
    query: ListLoginRecordsQuery,
  ): Promise<LoginRecordPage> {
    const where: Prisma.LoginRecordWhereInput = {
      ...scope,
      ...(query.result ? { result: query.result } : {}),
    };
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.loginRecord.findMany({
        where,
        select: {
          id: true,
          email: true,
          result: true,
          ip: true,
          userAgent: true,
          createdAt: true,
          user: { select: { name: true } },
        },
        orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
        ...pageArgs(query),
      }),
      this.prisma.loginRecord.count({ where }),
    ]);
    return {
      items: rows.map(({ user, createdAt, ...row }) => ({
        ...row,
        userName: user?.name ?? null,
        createdAt: createdAt.toISOString(),
      })),
      total,
      page: query.page,
      pageSize: query.pageSize,
    };
  }
}
