import { isShiftExempt, type Role } from '@fa/shared';
import { indiaDay, toDbDate } from '../common/date-only.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import {
  OutsideShiftException,
  assertWithinShift,
  type ShiftMinutes,
} from './shift.js';

/** What the gate reads. A narrow slice of `PrismaService`, so a unit test passes two fakes. */
export type LoginGateDb = Pick<PrismaService, 'loginWindow'>;

/**
 * The one gate for "may this person use the app now" (D-028, T-1635, D-1642): inside the shift, or
 * else a live `login_windows` row that a Manager or the Owner approved covers today (India day,
 * both ends included, not revoked). The Owner is exempt. The window is read only when the shift
 * would refuse. Approved leave does not close the app: signing in on leave is allowed by design
 * (T-818, D-156), so a leave gate waits for an Owner decision (T-1695). Returns the id of the window that let the
 * person through outside their shift, or null when no window was needed, so sign-in can record its first use
 * (T-2044, D-2163).
 */
export async function assertMayUse(
  db: LoginGateDb,
  user: ShiftMinutes & { id: string; role: Role },
  now: Date,
): Promise<string | null> {
  if (isShiftExempt(user.role)) return null;
  try {
    assertWithinShift(user, now);
    return null;
  } catch (error) {
    if (!(error instanceof OutsideShiftException)) throw error;
    const day = toDbDate(indiaDay(now));
    const window = await db.loginWindow.findFirst({
      where: {
        userId: user.id,
        revokedAt: null,
        startDate: { lte: day },
        endDate: { gte: day },
      },
      select: { id: true },
    });
    if (!window) throw error;
    return window.id;
  }
}
