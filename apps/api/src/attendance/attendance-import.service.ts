import { BadRequestException, Injectable } from '@nestjs/common';
import type { SessionUser } from '../auth/dto/session-user.response.js';
import { attendancePeopleScope } from '../common/data-scope.js';
import {
  addDays,
  fromDbDate,
  indiaDay,
  toDbDate,
} from '../common/date-only.js';
import { BULK_WRITE_TRANSACTION } from '../common/transaction-options.js';
import type { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { AttendanceService, SWEEP_DAYS_BACK } from './attendance.service.js';
import {
  AttendanceCsvError,
  parseAttendanceCsv,
  type AttendanceImportProblem,
} from './attendance-import.js';
import type { AttendanceImportResponse } from './dto/attendance-import.response.js';

type Caller = Pick<SessionUser, 'id' | 'role' | 'agencyId' | 'reportsToId'>;

export type UploadedCsv = {
  originalname: string;
  size: number;
  buffer: Buffer;
};

export const ATTENDANCE_IMPORT_NO_FILE = 'Choose a CSV file.';

const DAY_MS = 24 * 60 * 60 * 1000;

const HAS_DAY = 'This person already has attendance for that day.';

/** What completing a day left open needs of it (T-2190b). */
interface StoredDay {
  id: string;
  checkInAt: Date;
  checkOutAt: Date | null;
  breaks: { id: string; startedAt: Date; endedAt: Date | null }[];
}

/**
 * Why `checkOutAt` cannot complete `stored`, or null when it can (T-2190b, D-22190b). Only a day still open and older than
 * the shift-end sweep's window is completed: before that the person's own check-out decides. The check-out is after the
 * recorded check-in, at most a day later, and not inside or before a break the person came back from.
 */
function whyNotCompleted(
  stored: StoredDay,
  day: string,
  checkOutAt: Date | null,
  today: string,
): string | null {
  if (
    stored.checkOutAt !== null ||
    checkOutAt === null ||
    day >= addDays(today, -SWEEP_DAYS_BACK)
  ) {
    return HAS_DAY;
  }
  if (checkOutAt <= stored.checkInAt) {
    return 'The check-out must be after the check-in recorded for that day.';
  }
  // The file's own check-in decided that the check-out is the next morning; against the recorded one it is over a day.
  if (checkOutAt.getTime() - stored.checkInAt.getTime() > DAY_MS) {
    return 'The check-out reads as the next morning, more than 24 hours after the check-in recorded for that day. Put the recorded check-in in the file.';
  }
  if (stored.breaks.some((b) => b.endedAt !== null && b.endedAt > checkOutAt)) {
    return 'The check-out is before the end of a break recorded for that day.';
  }
  return null;
}

/**
 * Bulk attendance from a CSV (T-1911, NEW-087, D-1911). Each row becomes one `attendance_days` row for a person inside the
 * caller's `attendancePeopleScope` (the Owner everyone, a Manager their chain); a row for someone outside it, an archived
 * person, an unknown email or a day that already has attendance is left out and named in `rejected`, so an import never
 * changes a time that is recorded. One thing is filled in: a day left open and past the shift-end sweep's window takes the
 * file's check-out (T-2190b, D-22190b; its own check-in stays), which makes its hours final and earns holiday comp-off.
 * The caller is stored as `importedById`. With `dryRun` (T-2319, D-22319) every check runs the same way and only the writes
 * are skipped; `created` and `completed` are then the counts that would be written.
 */
@Injectable()
export class AttendanceImportService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly attendance: AttendanceService,
  ) {}

  async run(
    caller: Caller,
    file: UploadedCsv | undefined,
    dryRun = false,
    now: Date = new Date(),
  ): Promise<AttendanceImportResponse> {
    if (!file) throw new BadRequestException(ATTENDANCE_IMPORT_NO_FILE);
    let parsed: ReturnType<typeof parseAttendanceCsv>;
    try {
      parsed = parseAttendanceCsv(file.buffer, indiaDay(now));
    } catch (error) {
      if (error instanceof AttendanceCsvError) {
        throw new BadRequestException(error.message);
      }
      throw error;
    }
    const rejected: AttendanceImportProblem[] = [...parsed.problems];
    const emails = [...new Set(parsed.rows.map((r) => r.email))];
    const people = await this.prisma.user.findMany({
      where: {
        AND: [
          attendancePeopleScope(caller),
          { archivedAt: null, email: { in: emails } },
        ],
      },
      select: { id: true, email: true },
    });
    const idByEmail = new Map(people.map((p) => [p.email, p.id]));

    const written: { userId: string; day: string }[] = [];
    const { created, completed } = await this.prisma.$transaction(
      async (tx) => {
        const known = parsed.rows.filter((r) => idByEmail.has(r.email));
        for (const row of parsed.rows) {
          if (!idByEmail.has(row.email)) {
            rejected.push({
              line: row.line,
              email: row.email,
              message: 'No one with this email is in your attendance scope.',
            });
          }
        }
        const existing = await tx.attendanceDay.findMany({
          where: {
            userId: { in: [...idByEmail.values()] },
            day: {
              in: [...new Set(known.map((r) => r.day))].map((d) => toDbDate(d)),
            },
          },
          select: {
            id: true,
            userId: true,
            day: true,
            checkInAt: true,
            checkOutAt: true,
            breaks: { select: { id: true, startedAt: true, endedAt: true } },
          },
        });
        const taken = new Map(
          existing.map((e) => [`${e.userId}|${fromDbDate(e.day)}`, e]),
        );
        const data = [];
        let done = 0;
        for (const row of known) {
          const userId = idByEmail.get(row.email) as string;
          const stored = taken.get(`${userId}|${row.day}`);
          if (stored) {
            let message = whyNotCompleted(
              stored,
              row.day,
              row.checkOutAt,
              indiaDay(now),
            );
            if (message === null && row.checkOutAt && !dryRun) {
              const wrote = await this.complete(
                tx,
                caller,
                stored,
                row.checkOutAt,
              );
              // Completed by someone else since the read.
              if (wrote) written.push({ userId, day: row.day });
              else message = HAS_DAY;
            }
            if (message === null) done += 1;
            else rejected.push({ line: row.line, email: row.email, message });
            continue;
          }
          written.push({ userId, day: row.day });
          data.push({
            userId,
            day: toDbDate(row.day),
            checkInAt: row.checkInAt,
            checkOutAt: row.checkOutAt,
            importedById: caller.id,
          });
        }
        if (dryRun) return { created: data.length, completed: done };
        // A row written between the read and now is skipped rather than failing the whole file.
        const result = await tx.attendanceDay.createMany({
          data,
          skipDuplicates: true,
        });
        return { created: result.count, completed: done };
      },
      BULK_WRITE_TRANSACTION,
    );
    // Holiday work earns comp-off like a live check-out (T-2318, D-22318); never fails the import. A dry run writes
    // nothing, so it credits nothing either.
    if (!dryRun) await this.attendance.creditImportedCompOff(written);
    rejected.sort((a, b) => a.line - b.line);
    return { created, completed, dryRun, rejected };
  }

  /**
   * Closes `stored` at `checkOutAt`, by `caller` (`importedById`), and its open break with it, as a check-out does; a break that
   * started after the check-out ends as it starts, so it takes no time. False when the day was closed meanwhile.
   */
  private async complete(
    tx: Prisma.TransactionClient,
    caller: Caller,
    stored: StoredDay,
    checkOutAt: Date,
  ): Promise<boolean> {
    const { count } = await tx.attendanceDay.updateMany({
      where: { id: stored.id, checkOutAt: null },
      data: { checkOutAt, importedById: caller.id },
    });
    if (count === 0) return false;
    for (const open of stored.breaks.filter((b) => b.endedAt === null)) {
      await tx.attendanceBreak.updateMany({
        where: { id: open.id, endedAt: null },
        data: {
          endedAt: open.startedAt > checkOutAt ? open.startedAt : checkOutAt,
        },
      });
    }
    return true;
  }
}
