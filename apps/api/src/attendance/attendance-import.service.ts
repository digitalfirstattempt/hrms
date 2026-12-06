import { BadRequestException, Injectable } from '@nestjs/common';
import type { SessionUser } from '../auth/dto/session-user.response.js';
import { attendancePeopleScope } from '../common/data-scope.js';
import { indiaDay, toDbDate } from '../common/date-only.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { AttendanceService } from './attendance.service.js';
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

/**
 * Bulk attendance from a CSV (T-1911, NEW-087, D-1911). Each row becomes one `attendance_days` row for a person inside the
 * caller's `attendancePeopleScope` (the Owner everyone, a Manager their chain); a row for someone outside it, an archived
 * person, an unknown email or a day that already has attendance is left out and named in `rejected`, so an import never
 * changes a day a person checked in for themselves. The caller is stored as `importedById`. With `dryRun` (T-2319, D-22319)
 * every check runs the same way and only the write is skipped; `created` is then the count that would be added.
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
    const created = await this.prisma.$transaction(async (tx) => {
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
        select: { userId: true, day: true },
      });
      const taken = new Set(
        existing.map((e) => `${e.userId}|${e.day.toISOString().slice(0, 10)}`),
      );
      const data = [];
      for (const row of known) {
        const userId = idByEmail.get(row.email) as string;
        if (taken.has(`${userId}|${row.day}`)) {
          rejected.push({
            line: row.line,
            email: row.email,
            message: 'This person already has attendance for that day.',
          });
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
      if (dryRun) return data.length;
      // A row written between the read and now is skipped rather than failing the whole file.
      const result = await tx.attendanceDay.createMany({
        data,
        skipDuplicates: true,
      });
      return result.count;
    });
    // Holiday work earns comp-off like a live check-out (T-2318, D-22318); never fails the import. A dry run writes
    // nothing, so it credits nothing either.
    if (!dryRun) await this.attendance.creditImportedCompOff(written);
    rejected.sort((a, b) => a.line - b.line);
    return { created, dryRun, rejected };
  }
}
