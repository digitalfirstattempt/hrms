import { describe, expect, it } from 'vitest';
import { AttendanceCsvError, parseAttendanceCsv } from './attendance-import.js';

const csv = (text: string) => Buffer.from(text, 'utf8');
const TODAY = '2026-11-16';

describe('parseAttendanceCsv', () => {
  it('reads rows in India time, with a night shift ending the next morning', () => {
    const { rows, problems } = parseAttendanceCsv(
      csv(
        'Email,Date,Check In,Check Out\n' +
          'deepa@example.test,2026-11-10,09:00,18:30\n' +
          'DEEPA@example.test,2026-11-11,22:00,06:00\n' +
          'deepa@example.test,2026-11-12,09:00,\n',
      ),
      TODAY,
    );
    expect(problems).toEqual([]);
    expect(rows.map((r) => r.email)).toEqual([
      'deepa@example.test',
      'deepa@example.test',
      'deepa@example.test',
    ]);
    // 09:00 IST is 03:30 UTC.
    expect(rows[0]?.checkInAt.toISOString()).toBe('2026-11-10T03:30:00.000Z');
    expect(rows[0]?.checkOutAt?.toISOString()).toBe('2026-11-10T13:00:00.000Z');
    expect(rows[1]?.checkOutAt?.toISOString()).toBe('2026-11-12T00:30:00.000Z');
    expect(rows[2]?.checkOutAt).toBeNull();
  });

  it('reports a bad row with its line and keeps the good ones', () => {
    const { rows, problems } = parseAttendanceCsv(
      csv(
        'email,date,check_in,check_out\n' +
          'a@example.test,2026-11-10,09:00,17:00\n' +
          'a@example.test,2026-11-31,09:00,17:00\n' +
          'a@example.test,2026-11-11,9am,17:00\n' +
          'a@example.test,2026-11-17,09:00,17:00\n' +
          'a@example.test,2026-11-10,10:00,17:00\n' +
          'a@example.test,2026-11-12,09:00,09:00\n',
      ),
      TODAY,
    );
    expect(rows).toHaveLength(1);
    expect(problems.map((p) => [p.line, p.message])).toEqual([
      [3, 'Enter the date as YYYY-MM-DD.'],
      [4, 'Enter the check-in as HH:MM (24 hour, India time).'],
      [5, 'That day has not happened yet.'],
      [6, 'This person and day appear twice in the file.'],
      [7, 'Check-out must be after check-in.'],
    ]);
  });

  it('refuses a file with no header row, a missing column, no rows or binary content', () => {
    expect(() => parseAttendanceCsv(csv(''), TODAY)).toThrow(
      AttendanceCsvError,
    );
    expect(() =>
      parseAttendanceCsv(csv('email,date\na@example.test,2026-11-10\n'), TODAY),
    ).toThrow('Add the missing column: check_in.');
    expect(() =>
      parseAttendanceCsv(csv('email,date,check_in\n'), TODAY),
    ).toThrow(AttendanceCsvError);
    expect(() =>
      parseAttendanceCsv(Buffer.from([0x50, 0x4b, 0x00, 0x04]), TODAY),
    ).toThrow(AttendanceCsvError);
  });
});
