import { isShiftExempt, type Role } from '@fa/shared';
import { onFullLeave } from '../attendance/attendance-day.js';
import { indiaDay, toDbDate } from '../common/date-only.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { approvedLeaveOn, LEAVE_COVER_SELECT } from './leave-cover.js';
import {
  OnLeaveException,
  OutsideShiftException,
  assertWithinShift,
  type ShiftMinutes,
} from './shift.js';

/** What the gate reads. A narrow slice of `PrismaService`, so a unit test passes fakes. */
export type LoginGateDb = Pick<PrismaService, 'loginWindow' | 'leaveRequest'>;

/**
 * The one gate for "may this person use the app now" (D-028, T-1635, D-1642, T-2330, D-22330):
 * inside the shift and not on a full day of approved leave, or else a live `login_windows` row
 * that a Manager or the Owner approved covers today (India day, both ends included, not revoked).
 * The window is the one exception for both refusals. Half-day and pending leave do not block. The
 * Owner is exempt. The window is read only when something would refuse. Returns the id of the
 * window that let the person through, or null when no window was needed, so sign-in can record
 * its first use (T-2044, D-2163).
 */
export async function assertMayUse(
  db: LoginGateDb,
  user: ShiftMinutes & { id: string; role: Role },
  now: Date,
): Promise<string | null> {
  if (isShiftExempt(user.role)) return null;
  const day = toDbDate(indiaDay(now));
  let refusal: OutsideShiftException | OnLeaveException | null = null;
  try {
    assertWithinShift(user, now);
  } catch (error) {
    if (!(error instanceof OutsideShiftException)) throw error;
    refusal = error;
  }
  const leave = await db.leaveRequest.findFirst({
    where: { AND: [{ userId: user.id }, approvedLeaveOn(day)] },
    select: LEAVE_COVER_SELECT,
  });
  if (onFullLeave(leave, day)) refusal = new OnLeaveException();
  if (!refusal) return null;
  const window = await db.loginWindow.findFirst({
    where: {
      userId: user.id,
      revokedAt: null,
      startDate: { lte: day },
      endDate: { gte: day },
    },
    select: { id: true },
  });
  if (!window) throw refusal;
  return window.id;
}
