import { ATTENDANCE_IMPORT_MAX_ROWS } from '@fa/shared';
import { addDays, indiaDayStart, isRealDay } from '../common/date-only.js';
import { decodeCsv, LeadCsvError, parseCsv } from '../leads/lead-csv.js';

/** The sentence for a file as a whole that cannot be read (T-1911, D-1911). */
export class AttendanceCsvError extends Error {}

export const ATTENDANCE_IMPORT_EMPTY =
  'This file has no attendance rows. Add a header row and at least one day below it.';
export const ATTENDANCE_IMPORT_TOO_MANY = `Import at most ${ATTENDANCE_IMPORT_MAX_ROWS} attendance rows at a time.`;

const REQUIRED = ['email', 'date', 'check_in'] as const;
const OPTIONAL = ['check_out'] as const;

/** One valid row: who, which India day, and the check-in and check-out instants. */
export type AttendanceImportRow = {
  line: number;
  email: string;
  day: string;
  checkInAt: Date;
  checkOutAt: Date | null;
};

/** A row the file got wrong; the rest of the file is still read. */
export type AttendanceImportProblem = {
  line: number;
  email: string;
  message: string;
};

const TIME = /^([01]?\d|2[0-3]):([0-5]\d)$/;
const DAY = /^\d{4}-\d{2}-\d{2}$/;

const normalizeHeader = (header: string) =>
  header
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, '_');

/** India clock time `H:MM` on `day` as an instant. */
function at(day: string, time: string): Date {
  const [h, m] = time.split(':').map(Number) as [number, number];
  return new Date(indiaDayStart(day).getTime() + (h * 60 + m) * 60_000);
}

/**
 * Reads an attendance CSV (T-1911, D-1911): columns `email`, `date` (`YYYY-MM-DD`), `check_in` and optional `check_out`
 * (`HH:MM`, India time; a check-out earlier than the check-in is the next morning, as a night shift). Throws
 * `AttendanceCsvError` for a file that is not text, has no header or rows, lacks a column or is too long; a bad row is
 * returned in `problems` with its line. `today` (India day) refuses a day that has not happened.
 */
export function parseAttendanceCsv(
  buffer: Buffer,
  today: string,
): { rows: AttendanceImportRow[]; problems: AttendanceImportProblem[] } {
  let records: ReturnType<typeof parseCsv>;
  try {
    // Reading the text and splitting it into records both refuse a file as a whole (not text, a quote that never closes).
    records = parseCsv(decodeCsv(buffer));
  } catch (error) {
    if (error instanceof LeadCsvError) {
      throw new AttendanceCsvError(error.message);
    }
    throw error;
  }
  if (records.length === 0)
    throw new AttendanceCsvError(ATTENDANCE_IMPORT_EMPTY);
  const [header, ...body] = records;
  const index = new Map<string, number>();
  header.fields.forEach((name, position) => {
    const key = normalizeHeader(name);
    if (
      ([...REQUIRED, ...OPTIONAL] as string[]).includes(key) &&
      !index.has(key)
    ) {
      index.set(key, position);
    }
  });
  const missing = REQUIRED.filter((column) => !index.has(column));
  if (missing.length > 0) {
    throw new AttendanceCsvError(
      `The first row must name the columns. Add the missing column${missing.length > 1 ? 's' : ''}: ${missing.join(', ')}.`,
    );
  }
  if (body.length === 0) throw new AttendanceCsvError(ATTENDANCE_IMPORT_EMPTY);
  if (body.length > ATTENDANCE_IMPORT_MAX_ROWS) {
    throw new AttendanceCsvError(ATTENDANCE_IMPORT_TOO_MANY);
  }

  const rows: AttendanceImportRow[] = [];
  const problems: AttendanceImportProblem[] = [];
  const seen = new Set<string>();
  for (const record of body) {
    const cell = (column: string) => {
      const position = index.get(column);
      return (
        position === undefined ? '' : (record.fields[position] ?? '')
      ).trim();
    };
    const email = cell('email').toLowerCase();
    const fail = (message: string) =>
      problems.push({ line: record.line, email, message });
    const day = cell('date');
    const checkIn = cell('check_in');
    const checkOut = cell('check_out');
    if (!email) {
      fail('Add the person’s email.');
    } else if (!DAY.test(day) || !isRealDay(day)) {
      fail('Enter the date as YYYY-MM-DD.');
    } else if (day > today) {
      fail('That day has not happened yet.');
    } else if (!TIME.test(checkIn)) {
      fail('Enter the check-in as HH:MM (24 hour, India time).');
    } else if (checkOut && !TIME.test(checkOut)) {
      fail('Enter the check-out as HH:MM (24 hour, India time).');
    } else if (seen.has(`${email}|${day}`)) {
      fail('This person and day appear twice in the file.');
    } else {
      const checkInAt = at(day, checkIn);
      let checkOutAt: Date | null = null;
      if (checkOut) {
        checkOutAt = at(day, checkOut);
        if (checkOutAt.getTime() < checkInAt.getTime()) {
          // A night shift: the check-out is the next morning.
          checkOutAt = at(addDays(day, 1), checkOut);
        }
      }
      if (checkOutAt && checkOutAt.getTime() === checkInAt.getTime()) {
        fail('Check-out must be after check-in.');
      } else {
        seen.add(`${email}|${day}`);
        rows.push({ line: record.line, email, day, checkInAt, checkOutAt });
      }
    }
  }
  return { rows, problems };
}
