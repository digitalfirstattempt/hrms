import { Injectable } from '@nestjs/common';
import {
  LIMIT_KINDS,
  isOwner,
  limitNoticeLevel,
  limitNoticeMessage,
  type LimitKind,
  type Role,
} from '@fa/shared';
import type { SessionUser } from '../auth/dto/session-user.response.js';
import { createNotifications } from '../common/create-notifications.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { LimitsService, usagePeriod } from '../limits/limits.service.js';

type Caller = Pick<SessionUser, 'id' | 'agencyId'> & { role: Role };

/** A person's bell is polled often; their agency's limits are looked at most once in this time. */
const CHECK_EVERY_MS = 60 * 1000;

/** The once-per-limit, level and month key kept in `notifications.documentKey`. */
export function limitNoticeKey(
  kind: LimitKind,
  level: number,
  month: string,
): string {
  return `limit:${kind}:${level}:${month}`;
}

const CAP_OF: Record<
  LimitKind,
  (l: {
    seats: number | null;
    branches: number | null;
    storageBytes: number | null;
    aiCalls: number | null;
    apiCalls: number | null;
  }) => number | null
> = {
  SEATS: (l) => l.seats,
  BRANCHES: (l) => l.branches,
  STORAGE_BYTES: (l) => l.storageBytes,
  AI_CALLS: (l) => l.aiCalls,
  API_CALLS: (l) => l.apiCalls,
};

/**
 * Raises plan limit notices (T-1574, D-814, follow-up of T-824). Usage grows with ordinary writes in many modules and
 * the API has no scheduler, so the Owner's own bell check calls `raiseFor` first (the pattern of the overdue invoice
 * notices). Per limit the highest level reached is told: 100 at the cap, else 80 from four fifths of it. The unique
 * index `(userId, documentKey)` with the key `limit:<kind>:<level>:<YYYY-MM>` makes it once per limit, level and month.
 * Only the Owner is told (the Subscription page is theirs); the agency is the caller's own.
 */
@Injectable()
export class PlanLimitNoticesService {
  constructor(
    private readonly limits: LimitsService,
    private readonly prisma: PrismaService,
  ) {}

  /** When each person was last checked, so a polling bell costs one lookup. Lost on restart, which only means one extra check. */
  private readonly checkedAt = new Map<string, number>();

  async raiseFor(caller: Caller, now: Date = new Date()): Promise<void> {
    if (!isOwner(caller.role)) return;
    const last = this.checkedAt.get(caller.id);
    if (last !== undefined && now.getTime() - last < CHECK_EVERY_MS) return;
    // Set before the first await so two polls at once run one check; a failed check clears it, so the next poll retries.
    this.checkedAt.set(caller.id, now.getTime());
    try {
      await this.raise(caller, now);
    } catch (error) {
      this.checkedAt.delete(caller.id);
      throw error;
    }
  }

  private async raise(caller: Caller, now: Date): Promise<void> {
    const snap = await this.limits.snapshot(caller.agencyId, now);
    const month = usagePeriod(now).toISOString().slice(0, 7);
    const used: Record<LimitKind, number> = {
      SEATS: snap.usage.seats,
      BRANCHES: snap.usage.branches,
      STORAGE_BYTES: snap.usage.storageBytes,
      AI_CALLS: snap.usage.aiCalls,
      API_CALLS: snap.usage.apiCalls,
    };
    const rows = LIMIT_KINDS.flatMap((kind) => {
      const limit = CAP_OF[kind](snap.limits);
      const level = limitNoticeLevel(used[kind], limit);
      if (level === null || limit === null) return [];
      return [
        {
          userId: caller.id,
          kind: 'PLAN_LIMIT_NOTICE' as const,
          documentKey: limitNoticeKey(kind, level, month),
          message: limitNoticeMessage(kind, level, used[kind], limit),
        },
      ];
    });
    await createNotifications(this.prisma, rows, {
      skipDuplicates: true,
    });
  }
}
