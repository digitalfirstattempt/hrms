import { workedMinutes } from '../attendance/attendance-day.js';
import { addDays, fromDbDate, toDbDate } from '../common/date-only.js';
import type { Prisma } from '../generated/prisma/client.js';
import { overtimeMinutesIn } from './overtime.js';
import type { UnpaidLeave } from './unpaid-leave.js';

/** Most days one payslip or settlement reads: a cycle that takes over days of the one before it. One request or day each. */
const DAYS_READ_MAX = 62;

/**
 * The first day a payroll month reads leave, overtime and attendance from (T-2507): the day after the last day the month before
 * read, so a person who moves to another cycle has no day read twice or left out.
 * `windowFirst` is `cycleWindow`'s own answer, used for a payslip written before `readThrough` was stored. A month that was paid
 * only by a final settlement was read up to the exit and nothing is paid for the days after it, so the next one starts on its 1st.
 */
export function readFrom(input: {
  windowFirst: string;
  monthStart: string;
  lastPayslip: { readThrough: Date | null } | null;
  settledThrough: string | null;
}): string {
  const { windowFirst, monthStart, lastPayslip, settledThrough } = input;
  if (!lastPayslip) return settledThrough ? monthStart : windowFirst;
  const first = lastPayslip.readThrough
    ? addDays(fromDbDate(lastPayslip.readThrough), 1)
    : windowFirst;
  return settledThrough && settledThrough >= first
    ? addDays(settledThrough, 1)
    : first;
}

/** Per person, their approved leave of an unpaid type that touches the days `first` to `last` (D-084, D-101). */
export async function unpaidLeavesOf(
  db: Pick<Prisma.TransactionClient, 'leaveRequest'>,
  userIds: readonly string[],
  first: string,
  last: string,
): Promise<Map<string, UnpaidLeave[]>> {
  const byPerson = new Map<string, UnpaidLeave[]>();
  if (userIds.length === 0) return byPerson;
  const rows = await db.leaveRequest.findMany({
    where: {
      userId: { in: [...userIds] },
      status: 'APPROVED',
      leaveType: { paid: false },
      startDate: { lte: toDbDate(last) },
      endDate: { gte: toDbDate(first) },
    },
    select: {
      userId: true,
      startDate: true,
      endDate: true,
      startHalf: true,
      endHalf: true,
      halfDays: true,
    },
    take: userIds.length * DAYS_READ_MAX,
  });
  for (const { userId, startDate, endDate, ...rest } of rows) {
    const own = byPerson.get(userId) ?? [];
    own.push({
      ...rest,
      startDate: fromDbDate(startDate),
      endDate: fromDbDate(endDate),
    });
    byPerson.set(userId, own);
  }
  return byPerson;
}

/**
 * Per person, the overtime minutes of their checked-out days from their own `first` to `last` (T-1911, D-1911): worked minutes
 * (breaks out) past the policy's standard day, day by day.
 */
export async function overtimeMinutesOf(
  db: Pick<Prisma.TransactionClient, 'attendanceDay'>,
  people: readonly {
    userId: string;
    standardMinutes: number;
    first: string;
    last: string;
  }[],
): Promise<Map<string, number>> {
  const result = new Map<string, number>();
  if (people.length === 0) return result;
  const byId = new Map(people.map((p) => [p.userId, p]));
  const first = people.map((p) => p.first).sort()[0];
  const last = people.map((p) => p.last).sort()[people.length - 1];
  const days = await db.attendanceDay.findMany({
    where: {
      userId: { in: people.map((p) => p.userId) },
      day: { gte: toDbDate(first), lte: toDbDate(last) },
      checkOutAt: { not: null },
    },
    select: {
      userId: true,
      day: true,
      checkInAt: true,
      checkOutAt: true,
      breaks: { select: { startedAt: true, endedAt: true } },
    },
    take: people.length * DAYS_READ_MAX,
  });
  for (const d of days) {
    const person = byId.get(d.userId);
    const day = fromDbDate(d.day);
    if (!person || day < person.first || day > person.last) continue;
    const worked = workedMinutes(d.checkInAt, d.checkOutAt, d.breaks);
    result.set(
      d.userId,
      (result.get(d.userId) ?? 0) +
        overtimeMinutesIn([worked], person.standardMinutes),
    );
  }
  return result;
}
