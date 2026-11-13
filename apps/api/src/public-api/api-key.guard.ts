import {
  CanActivate,
  ExecutionContext,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import type { Request } from 'express';
import { LimitsService } from '../limits/limits.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import {
  AgencyAccessService,
  AgencyRestrictedException,
  AgencySuspendedException,
} from '../subscriptions/agency-access.js';
import { hashApiKey } from './api-keys.service.js';

export type PublicApiRequest = Request & {
  apiAgencyId?: string;
};

const BEARER = /^Bearer\s+(\S+)$/i;
const LAST_USED_WINDOW_MS = 5 * 60_000;
const REFUSED = 'Send a live API key as `Authorization: Bearer <key>`.';

/**
 * Guards every public API route (T-1571, D-1100). The routes are `@Public()` (no session); this guard takes the key from
 * `Authorization: Bearer` (or `X-API-Key`), finds its live row by hash, refuses a suspended agency (and any write while read only), then counts the
 * call: `LimitsService.consume(agencyId, 'API_CALLS')` raises the month's counter and throws the 402 past the plan's
 * quota. A call with no or a wrong key is not counted. The agency on `request.apiAgencyId` is the key's, never a request value.
 */
@Injectable()
export class ApiKeyGuard implements CanActivate {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: AgencyAccessService,
    private readonly limits: LimitsService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<PublicApiRequest>();
    const key = this.keyOf(request);
    if (!key) throw new UnauthorizedException(REFUSED);
    const row = await this.prisma.apiKey.findUnique({
      where: { keyHash: hashApiKey(key) },
      select: { id: true, agencyId: true, revokedAt: true, lastUsedAt: true },
    });
    if (!row || row.revokedAt) throw new UnauthorizedException(REFUSED);
    const { state, notice } = await this.access.of(row.agencyId);
    if (state === 'SUSPENDED') {
      throw new AgencySuspendedException(notice === 'SUSPENDED_BY_PLATFORM');
    }
    if (
      state === 'RESTRICTED' &&
      request.method !== 'GET' &&
      request.method !== 'HEAD'
    ) {
      throw new AgencyRestrictedException();
    }
    await this.limits.consume(row.agencyId, 'API_CALLS');
    const now = new Date();
    if (
      !row.lastUsedAt ||
      row.lastUsedAt.getTime() < now.getTime() - LAST_USED_WINDOW_MS
    ) {
      // Throttled: a busy key writes at most once per window; the where clause also keeps racing calls to one write.
      await this.prisma.apiKey.updateMany({
        where: {
          id: row.id,
          OR: [
            { lastUsedAt: null },
            {
              lastUsedAt: { lt: new Date(now.getTime() - LAST_USED_WINDOW_MS) },
            },
          ],
        },
        data: { lastUsedAt: now },
      });
    }
    request.apiAgencyId = row.agencyId;
    return true;
  }

  private keyOf(request: Request): string | null {
    const header = request.headers.authorization;
    const bearer = header ? BEARER.exec(header)?.[1] : undefined;
    if (bearer) return bearer;
    const direct = request.headers['x-api-key'];
    return typeof direct === 'string' && direct.length > 0 ? direct : null;
  }
}
