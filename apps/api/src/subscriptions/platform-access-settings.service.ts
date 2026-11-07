import { ForbiddenException, Injectable } from '@nestjs/common';
import { PLATFORM_AGENCY_ID } from '@fa/shared';
import type { SessionUser } from '../auth/dto/session-user.response.js';
import { isPlatformOperator } from '../common/agency.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { DEFAULT_ACCESS_LENGTHS, type AccessLengths } from './access-rules.js';
import type {
  AccessSettingsResponse,
  UpdateAccessSettingsDto,
} from './dto/platform-access-settings.dto.js';

type Caller = Pick<SessionUser, 'id' | 'role' | 'agencyId' | 'platformAdmin'>;

/** How long a read is reused: the guard asks on every request, and a change reaches other instances within this. */
const CACHE_MS = 30_000;

/**
 * The platform's grace and read-only lengths (T-1591, D-823), one row of the platform agency. No row means the
 * `@fa/shared` defaults. `lengths()` is what `accessOf` callers pass in; the operator edits through `update`.
 */
@Injectable()
export class PlatformAccessSettingsService {
  private cached: { at: number; value: AccessLengths } | null = null;

  constructor(private readonly prisma: PrismaService) {}

  /** The cache runs on the real clock; callers pass no time, so a test or backdated `now` cannot pin a stale value. */
  async lengths(): Promise<AccessLengths> {
    const at = Date.now();
    if (this.cached && at - this.cached.at < CACHE_MS) {
      return this.cached.value;
    }
    const row = await this.stored();
    const value = row ?? DEFAULT_ACCESS_LENGTHS;
    this.cached = { at, value };
    return value;
  }

  async read(caller: Caller): Promise<AccessSettingsResponse> {
    assertPlatform(caller);
    const row = await this.stored();
    return { ...(row ?? DEFAULT_ACCESS_LENGTHS), custom: row !== null };
  }

  async update(
    caller: Caller,
    dto: UpdateAccessSettingsDto,
  ): Promise<AccessSettingsResponse> {
    assertPlatform(caller);
    const data = {
      graceDays: dto.graceDays,
      restrictedDays: dto.restrictedDays,
      updatedById: caller.id,
    };
    await this.prisma.platformAccessSetting.upsert({
      where: { agencyId: PLATFORM_AGENCY_ID },
      create: { agencyId: PLATFORM_AGENCY_ID, ...data },
      update: data,
    });
    this.cached = null;
    return this.read(caller);
  }

  private stored() {
    return this.prisma.platformAccessSetting.findUnique({
      where: { agencyId: PLATFORM_AGENCY_ID },
      select: { graceDays: true, restrictedDays: true },
    });
  }
}

function assertPlatform(caller: Caller): void {
  if (!isPlatformOperator(caller)) {
    throw new ForbiddenException('Only the platform owner can do this.');
  }
}
