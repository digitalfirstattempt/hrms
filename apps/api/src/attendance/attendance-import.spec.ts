import { BadRequestException } from '@nestjs/common';
import { ATTENDANCE_IMPORT_MAX_ROWS, type Role } from '@fa/shared';
import { describe, expect, it, vi } from 'vitest';
import { attendancePeopleScope } from '../common/data-scope.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import type { AttendanceService } from './attendance.service.js';
import {
  ATTENDANCE_IMPORT_EMPTY,
  ATTENDANCE_IMPORT_TOO_MANY,
  AttendanceCsvError,
  parseAttendanceCsv,
} from './attendance-import.js';
import {
  ATTENDANCE_IMPORT_NO_FILE,
  AttendanceImportService,
  type UploadedCsv,
} from './attendance-import.service.js';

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

describe('parseAttendanceCsv: columns, boundaries and refusals (r2-04)', () => {
  const parse = (text: string, today = TODAY) =>
    parseAttendanceCsv(csv(text), today);
  const messages = (text: string, today = TODAY) =>
    parse(text, today).problems.map((p) => [p.line, p.message]);

  it('reads columns in any order, any case, with spaces or hyphens in the header', () => {
    const { rows, problems } = parse(
      'Check-In, Email ,DATE,Check Out\n09:30,A@Example.test,2026-11-10,18:00\n',
    );
    expect(problems).toEqual([]);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      line: 2,
      email: 'a@example.test',
      day: '2026-11-10',
    });
    expect(rows[0]?.checkInAt.toISOString()).toBe('2026-11-10T04:00:00.000Z');
    expect(rows[0]?.checkOutAt?.toISOString()).toBe('2026-11-10T12:30:00.000Z');
  });

  it('uses the first of two columns with the same name and ignores unknown ones', () => {
    const { rows } = parse(
      'email,notes,email,date,check_in\nfirst@example.test,hello,second@example.test,2026-11-10,09:00\n',
    );
    expect(rows.map((r) => r.email)).toEqual(['first@example.test']);
  });

  it('treats a file with no check_out column as having no check-out', () => {
    const { rows } = parse(
      'email,date,check_in\na@example.test,2026-11-10,09:00\n',
    );
    expect(rows[0]?.checkOutAt).toBeNull();
  });

  it('names every missing column, plural for several', () => {
    expect(() => parse('email\na@example.test\n')).toThrow(
      'The first row must name the columns. Add the missing columns: date, check_in.',
    );
    expect(() => parse('email,date\na@example.test,2026-11-10\n')).toThrow(
      'Add the missing column: check_in.',
    );
  });

  it('refuses an empty file and a header with no rows with the same sentence', () => {
    expect(() => parse('')).toThrow(ATTENDANCE_IMPORT_EMPTY);
    expect(() => parse('email,date,check_in\n')).toThrow(
      ATTENDANCE_IMPORT_EMPTY,
    );
    expect(() => parse('email,date,check_in')).toThrow(AttendanceCsvError);
  });

  it('accepts exactly the row limit and refuses one more', () => {
    const body = (count: number) =>
      Array.from(
        { length: count },
        (_, i) => `p${i}@example.test,2026-11-10,09:00\n`,
      ).join('');
    const head = 'email,date,check_in\n';
    expect(parse(head + body(ATTENDANCE_IMPORT_MAX_ROWS)).rows).toHaveLength(
      ATTENDANCE_IMPORT_MAX_ROWS,
    );
    expect(() => parse(head + body(ATTENDANCE_IMPORT_MAX_ROWS + 1))).toThrow(
      ATTENDANCE_IMPORT_TOO_MANY,
    );
  });

  it('turns a quote that never closes into an AttendanceCsvError, not a stray error', () => {
    expect(() =>
      parse('email,date,check_in\n"a@example.test,2026-11-10,09:00\n'),
    ).toThrow(AttendanceCsvError);
    expect(() =>
      parse('email,date,check_in\n"a@example.test,2026-11-10,09:00\n'),
    ).toThrow('quoted value that never closes');
  });

  it('refuses a file with NUL bytes with the not-text sentence', () => {
    expect(() => parseAttendanceCsv(Buffer.from([0x61, 0x00]), TODAY)).toThrow(
      AttendanceCsvError,
    );
  });

  it('rejects a date that is not YYYY-MM-DD or not a real day, with the same sentence', () => {
    expect(
      messages(
        'email,date,check_in\n' +
          'a@example.test,2026-2-3,09:00\n' +
          'a@example.test,2026-02-30,09:00\n' +
          'a@example.test,10/11/2026,09:00\n' +
          'a@example.test,,09:00\n',
      ),
    ).toEqual([
      [2, 'Enter the date as YYYY-MM-DD.'],
      [3, 'Enter the date as YYYY-MM-DD.'],
      [4, 'Enter the date as YYYY-MM-DD.'],
      [5, 'Enter the date as YYYY-MM-DD.'],
    ]);
  });

  it('rejects a blank email with its own sentence and keeps the line', () => {
    const { rows, problems } = parse(
      'email,date,check_in\n,2026-11-10,09:00\n  ,2026-11-10,09:00\n',
    );
    expect(rows).toEqual([]);
    expect(problems).toEqual([
      { line: 2, email: '', message: 'Add the person’s email.' },
      { line: 3, email: '', message: 'Add the person’s email.' },
    ]);
  });

  it('accepts check-in HH:MM from 0:00 to 23:59 and rejects the rest', () => {
    const ok = parse(
      'email,date,check_in\na@example.test,2026-11-10,9:05\nb@example.test,2026-11-10,00:00\nc@example.test,2026-11-10,23:59\n',
    );
    expect(ok.problems).toEqual([]);
    expect(ok.rows[0]?.checkInAt.toISOString()).toBe(
      '2026-11-10T03:35:00.000Z',
    );
    expect(ok.rows[1]?.checkInAt.toISOString()).toBe(
      '2026-11-09T18:30:00.000Z',
    );
    const bad = messages(
      'email,date,check_in\n' +
        'a@example.test,2026-11-10,9:5\n' +
        'a@example.test,2026-11-10,24:00\n' +
        'a@example.test,2026-11-10,10:60\n' +
        'a@example.test,2026-11-10,\n',
    );
    expect(bad.map(([, m]) => m)).toEqual(
      Array(4).fill('Enter the check-in as HH:MM (24 hour, India time).'),
    );
  });

  it('rejects an invalid check-out but accepts a blank one', () => {
    const { rows, problems } = parse(
      'email,date,check_in,check_out\n' +
        'a@example.test,2026-11-10,09:00,25:00\n' +
        'b@example.test,2026-11-10,09:00,\n' +
        'c@example.test,2026-11-10,09:00,6pm\n',
    );
    expect(problems.map((p) => [p.line, p.message])).toEqual([
      [2, 'Enter the check-out as HH:MM (24 hour, India time).'],
      [4, 'Enter the check-out as HH:MM (24 hour, India time).'],
    ]);
    expect(rows.map((r) => [r.line, r.checkOutAt])).toEqual([[3, null]]);
  });

  it('refuses a check-out equal to the check-in and accepts one a minute later', () => {
    const { rows, problems } = parse(
      'email,date,check_in,check_out\n' +
        'a@example.test,2026-11-10,10:00,10:00\n' +
        'b@example.test,2026-11-10,10:00,10:01\n',
    );
    expect(problems).toEqual([
      {
        line: 2,
        email: 'a@example.test',
        message: 'Check-out must be after check-in.',
      },
    ]);
    expect(rows.map((r) => r.line)).toEqual([3]);
  });

  it('moves a night-shift check-out to the next India morning with an exact instant', () => {
    const { rows } = parse(
      'email,date,check_in,check_out\n' +
        'a@example.test,2026-11-30,22:00,06:00\n' +
        'b@example.test,2026-12-31,23:00,00:30\n',
      '2027-01-05',
    );
    // 22:00 IST on 30 Nov is 16:30Z; 06:00 IST on 1 Dec is 00:30Z on 1 Dec (month end).
    expect(rows[0]?.checkInAt.toISOString()).toBe('2026-11-30T16:30:00.000Z');
    expect(rows[0]?.checkOutAt?.toISOString()).toBe('2026-12-01T00:30:00.000Z');
    // Year end: 00:30 IST on 1 Jan is 19:00Z on 31 Dec.
    expect(rows[1]?.checkOutAt?.toISOString()).toBe('2026-12-31T19:00:00.000Z');
  });

  it('accepts today in India and refuses tomorrow', () => {
    const rows =
      'email,date,check_in\na@example.test,2026-12-06,09:00\nb@example.test,2026-12-07,09:00\n';
    const out = parse(rows, '2026-12-06');
    expect(out.rows.map((r) => r.day)).toEqual(['2026-12-06']);
    expect(out.problems).toEqual([
      {
        line: 3,
        email: 'b@example.test',
        message: 'That day has not happened yet.',
      },
    ]);
  });

  it('reports a future day before a bad time, and a bad day before a blank email is not needed', () => {
    expect(
      messages('email,date,check_in\na@example.test,2026-11-30,bad\n'),
    ).toEqual([[2, 'That day has not happened yet.']]);
  });

  it('flags the second row of the same person and day even when the case differs, but not another day', () => {
    const { rows, problems } = parse(
      'email,date,check_in\n' +
        'a@example.test,2026-11-10,09:00\n' +
        'A@Example.test,2026-11-10,10:00\n' +
        'a@example.test,2026-11-11,09:00\n',
    );
    expect(rows.map((r) => r.line)).toEqual([2, 4]);
    expect(problems).toEqual([
      {
        line: 3,
        email: 'a@example.test',
        message: 'This person and day appear twice in the file.',
      },
    ]);
  });

  it('does not count a bad row as the first of a pair', () => {
    const { rows, problems } = parse(
      'email,date,check_in\n' +
        'a@example.test,2026-11-10,bad\n' +
        'a@example.test,2026-11-10,09:00\n',
    );
    expect(problems.map((p) => p.line)).toEqual([2]);
    expect(rows.map((r) => r.line)).toEqual([3]);
  });

  it('reads on after a bad row and reports the line the record starts on', () => {
    const { rows, problems } = parse(
      'email,date,check_in\n\n"a@example.test",2026-11-31,09:00\nb@example.test,2026-11-10,09:00\n',
    );
    expect(problems.map((p) => p.line)).toEqual([3]);
    expect(rows.map((r) => r.line)).toEqual([4]);
  });

  it('reads a file with a byte-order mark and CRLF line ends', () => {
    const { rows } = parseAttendanceCsv(
      Buffer.from(
        '\ufeffemail,date,check_in\r\na@example.test,2026-11-10,09:00\r\n',
      ),
      TODAY,
    );
    expect(rows).toHaveLength(1);
  });
});

describe('AttendanceImportService.run (T-1911, T-2318, T-2319)', () => {
  const ME = '6f1c2a4e-0b7d-4c1e-9a55-2d3f4b5c6d7e';
  const U1 = '11111111-1111-4111-8111-111111111111';
  const U2 = '22222222-2222-4222-8222-222222222222';
  const AGENCY = '00000000-0000-4000-8000-000000000001';
  const NOW = new Date('2026-11-16T10:00:00Z');
  const caller = (role: Role = 'MANAGER') => ({
    id: ME,
    role,
    agencyId: AGENCY,
    reportsToId: null,
  });
  const upload = (text: string): UploadedCsv => ({
    originalname: 'attendance.csv',
    size: text.length,
    buffer: Buffer.from(text, 'utf8'),
  });
  const HEAD = 'email,date,check_in,check_out\n';

  function build(
    people: { id: string; email: string }[],
    existing: { userId: string; day: Date }[] = [],
  ) {
    const tx = {
      attendanceDay: {
        findMany: vi.fn().mockResolvedValue(existing),
        createMany: vi
          .fn()
          .mockImplementation((args: { data: unknown[] }) =>
            Promise.resolve({ count: args.data.length }),
          ),
      },
    };
    const prisma = {
      user: { findMany: vi.fn().mockResolvedValue(people) },
      $transaction: vi.fn((fn: (t: typeof tx) => unknown) => fn(tx)),
    };
    const attendance = {
      creditImportedCompOff: vi.fn().mockResolvedValue(0),
    };
    return {
      tx,
      prisma,
      attendance,
      service: new AttendanceImportService(
        prisma as unknown as PrismaService,
        attendance as unknown as AttendanceService,
      ),
    };
  }

  it('refuses a call with no file (400) and touches nothing', async () => {
    const { service, prisma, attendance } = build([]);
    const error = await service
      .run(caller(), undefined)
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(BadRequestException);
    expect((error as BadRequestException).message).toBe(
      ATTENDANCE_IMPORT_NO_FILE,
    );
    expect(ATTENDANCE_IMPORT_NO_FILE).toBe('Choose a CSV file.');
    expect(prisma.user.findMany).not.toHaveBeenCalled();
    expect(prisma.$transaction).not.toHaveBeenCalled();
    expect(attendance.creditImportedCompOff).not.toHaveBeenCalled();
  });

  it.each([
    ['a header with no rows', 'email,date,check_in\n', ATTENDANCE_IMPORT_EMPTY],
    [
      'a missing column',
      'email,date\na@example.test,2026-11-10\n',
      'Add the missing column: check_in.',
    ],
    [
      'a quote that never closes',
      'email,date,check_in\n"a@example.test,2026-11-10,09:00\n',
      'quoted value that never closes',
    ],
  ])(
    'turns %s into a 400 with the parser sentence, before any database call',
    async (_n, text, message) => {
      const { service, prisma } = build([]);
      const error = await service
        .run(caller(), upload(text), false, NOW)
        .catch((e: unknown) => e);
      expect(error).toBeInstanceOf(BadRequestException);
      expect((error as BadRequestException).message).toContain(message);
      expect(prisma.user.findMany).not.toHaveBeenCalled();
      expect(prisma.$transaction).not.toHaveBeenCalled();
    },
  );

  it('turns binary content into a 400', async () => {
    const { service } = build([]);
    await expect(
      service.run(
        caller(),
        {
          originalname: 'x.csv',
          size: 4,
          buffer: Buffer.from([0x50, 0x4b, 0, 4]),
        },
        false,
        NOW,
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('looks people up inside the caller scope, active only, by the emails in the file', async () => {
    const { service, prisma } = build([{ id: U1, email: 'a@example.test' }]);
    await service.run(
      caller('MANAGER'),
      upload(
        HEAD +
          'a@example.test,2026-11-10,09:00,\nA@example.test,2026-11-11,09:00,\nb@example.test,2026-11-10,09:00,\n',
      ),
      false,
      NOW,
    );
    expect(prisma.user.findMany).toHaveBeenCalledWith({
      where: {
        AND: [
          attendancePeopleScope(caller('MANAGER')),
          {
            archivedAt: null,
            email: { in: ['a@example.test', 'b@example.test'] },
          },
        ],
      },
      select: { id: true, email: true },
    });
    expect(attendancePeopleScope(caller('MANAGER'))).toEqual({
      OR: [{ id: ME }, { reportsToId: ME }, { reportsTo: { reportsToId: ME } }],
    });
  });

  it('binds the Owner to their own agency in that lookup', async () => {
    const { service, prisma } = build([]);
    await service.run(
      caller('BOSS'),
      upload(HEAD + 'a@example.test,2026-11-10,09:00,\n'),
      false,
      NOW,
    );
    const where = prisma.user.findMany.mock.calls[0]?.[0] as {
      where: { AND: unknown[] };
    };
    expect(where.where.AND[0]).toEqual({ agencyId: AGENCY });
    expect(where.where.AND[1]).toMatchObject({ archivedAt: null });
  });

  it('rejects an email outside the scope with the scope sentence and writes nothing', async () => {
    const { service, tx, attendance } = build([]);
    const res = await service.run(
      caller(),
      upload(HEAD + 'x@example.test,2026-11-10,09:00,18:00\n'),
      false,
      NOW,
    );
    expect(res).toEqual({
      created: 0,
      dryRun: false,
      rejected: [
        {
          line: 2,
          email: 'x@example.test',
          message: 'No one with this email is in your attendance scope.',
        },
      ],
    });
    expect(tx.attendanceDay.findMany).toHaveBeenCalledWith({
      where: { userId: { in: [] }, day: { in: [] } },
      select: { userId: true, day: true },
    });
    expect(tx.attendanceDay.createMany).toHaveBeenCalledWith({
      data: [],
      skipDuplicates: true,
    });
    expect(attendance.creditImportedCompOff).toHaveBeenCalledWith([]);
  });

  it('rejects a day that already has attendance and writes only the others', async () => {
    const { service, tx, attendance } = build(
      [
        { id: U1, email: 'a@example.test' },
        { id: U2, email: 'b@example.test' },
      ],
      [{ userId: U1, day: new Date('2026-11-10T00:00:00.000Z') }],
    );
    const res = await service.run(
      caller(),
      upload(
        HEAD +
          'a@example.test,2026-11-10,09:00,18:00\n' +
          'a@example.test,2026-11-11,09:00,18:00\n' +
          'b@example.test,2026-11-10,09:00,\n',
      ),
      false,
      NOW,
    );
    expect(res.created).toBe(2);
    expect(res.rejected).toEqual([
      {
        line: 2,
        email: 'a@example.test',
        message: 'This person already has attendance for that day.',
      },
    ]);
    expect(tx.attendanceDay.findMany).toHaveBeenCalledWith({
      where: {
        userId: { in: [U1, U2] },
        day: {
          in: [
            new Date('2026-11-10T00:00:00.000Z'),
            new Date('2026-11-11T00:00:00.000Z'),
          ],
        },
      },
      select: { userId: true, day: true },
    });
    expect(tx.attendanceDay.createMany).toHaveBeenCalledWith({
      data: [
        {
          userId: U1,
          day: new Date('2026-11-11T00:00:00.000Z'),
          checkInAt: new Date('2026-11-11T03:30:00.000Z'),
          checkOutAt: new Date('2026-11-11T12:30:00.000Z'),
          importedById: ME,
        },
        {
          userId: U2,
          day: new Date('2026-11-10T00:00:00.000Z'),
          checkInAt: new Date('2026-11-10T03:30:00.000Z'),
          checkOutAt: null,
          importedById: ME,
        },
      ],
      skipDuplicates: true,
    });
    // comp-off is asked for the written rows only, never the rejected one
    expect(attendance.creditImportedCompOff).toHaveBeenCalledTimes(1);
    expect(attendance.creditImportedCompOff).toHaveBeenCalledWith([
      { userId: U1, day: '2026-11-11' },
      { userId: U2, day: '2026-11-10' },
    ]);
  });

  it('reports the count createMany really wrote when a row was skipped as a duplicate', async () => {
    const { service, tx } = build([
      { id: U1, email: 'a@example.test' },
      { id: U2, email: 'b@example.test' },
    ]);
    tx.attendanceDay.createMany.mockResolvedValue({ count: 1 });
    const res = await service.run(
      caller(),
      upload(
        HEAD +
          'a@example.test,2026-11-10,09:00,\nb@example.test,2026-11-10,09:00,\n',
      ),
      false,
      NOW,
    );
    expect(res.created).toBe(1);
  });

  it('a dry run counts the rows it would add, never writes and never credits comp-off', async () => {
    const { service, tx, attendance } = build([
      { id: U1, email: 'a@example.test' },
      { id: U2, email: 'b@example.test' },
    ]);
    const res = await service.run(
      caller(),
      upload(
        HEAD +
          'a@example.test,2026-11-10,09:00,18:00\nb@example.test,2026-11-10,09:00,18:00\nc@example.test,2026-11-10,09:00,\n',
      ),
      true,
      NOW,
    );
    expect(res.dryRun).toBe(true);
    expect(res.created).toBe(2);
    expect(res.rejected.map((r) => r.line)).toEqual([4]);
    expect(tx.attendanceDay.createMany).not.toHaveBeenCalled();
    expect(attendance.creditImportedCompOff).not.toHaveBeenCalled();
  });

  it('a dry run runs the same checks as a real one', async () => {
    const people = [{ id: U1, email: 'a@example.test' }];
    const existing = [
      { userId: U1, day: new Date('2026-11-10T00:00:00.000Z') },
    ];
    const text =
      HEAD +
      'a@example.test,2026-11-10,09:00,\nz@example.test,2026-11-10,09:00,\n';
    const dry = await build(people, existing).service.run(
      caller(),
      upload(text),
      true,
      NOW,
    );
    const real = await build(people, existing).service.run(
      caller(),
      upload(text),
      false,
      NOW,
    );
    expect(dry.rejected).toEqual(real.rejected);
    expect(dry.created).toBe(real.created);
  });

  it('sorts rejected rows by line across parser problems and scope or duplicate rejections', async () => {
    const { service } = build(
      [{ id: U1, email: 'a@example.test' }],
      [{ userId: U1, day: new Date('2026-11-10T00:00:00.000Z') }],
    );
    const res = await service.run(
      caller(),
      upload(
        HEAD +
          'a@example.test,2026-11-10,09:00,\n' + // line 2: already there
          'z@example.test,2026-11-10,09:00,\n' + // line 3: out of scope
          'a@example.test,2026-11-10,nope,\n' + // line 4: parser problem
          'y@example.test,2026-11-10,09:00,\n', // line 5: out of scope
      ),
      false,
      NOW,
    );
    expect(res.rejected.map((r) => r.line)).toEqual([2, 3, 4, 5]);
  });

  it('rethrows an error that is not a CSV problem instead of answering 400', async () => {
    const { service, prisma } = build([]);
    // a buffer-less upload cannot be decoded: a TypeError, not an AttendanceCsvError
    const broken = { originalname: 'x.csv', size: 0 } as unknown as UploadedCsv;
    const error = await service
      .run(caller(), broken, false, NOW)
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(TypeError);
    expect(error).not.toBeInstanceOf(BadRequestException);
    expect(prisma.user.findMany).not.toHaveBeenCalled();
  });

  it('a Recruiter can import only their own row; another person is rejected with the scope sentence', async () => {
    // attendancePeopleScope for a Recruiter is the caller alone, so the lookup returns only them
    const { service, prisma, tx } = build([
      { id: ME, email: 'me@example.test' },
    ]);
    const res = await service.run(
      caller('RECRUITER'),
      upload(
        HEAD +
          'me@example.test,2026-11-10,09:00,18:00\nother@example.test,2026-11-10,09:00,18:00\n',
      ),
      false,
      NOW,
    );
    const call = prisma.user.findMany.mock.calls[0]?.[0] as {
      where: { AND: unknown[] };
    };
    expect(call.where.AND[0]).toEqual(
      attendancePeopleScope(caller('RECRUITER')),
    );
    expect(res.created).toBe(1);
    expect(res.rejected).toEqual([
      {
        line: 3,
        email: 'other@example.test',
        message: 'No one with this email is in your attendance scope.',
      },
    ]);
    const written = tx.attendanceDay.createMany.mock.calls[0]?.[0] as {
      data: { userId: string }[];
    };
    expect(written.data.map((d) => d.userId)).toEqual([ME]);
  });

  it('bounds the existing-day read to the scoped people and the days of known rows only', async () => {
    const { service, tx } = build([{ id: U1, email: 'a@example.test' }]);
    await service.run(
      caller(),
      upload(
        HEAD +
          'a@example.test,2026-11-10,09:00,\nzzz@example.test,2026-11-01,09:00,\n',
      ),
      false,
      NOW,
    );
    expect(tx.attendanceDay.findMany).toHaveBeenCalledWith({
      where: {
        userId: { in: [U1] },
        day: { in: [new Date('2026-11-10T00:00:00.000Z')] },
      },
      select: { userId: true, day: true },
    });
  });

  it('credits comp-off after the rows are written, not before', async () => {
    const { service, tx, attendance } = build([
      { id: U1, email: 'a@example.test' },
    ]);
    const order: string[] = [];
    tx.attendanceDay.createMany.mockImplementation(() => {
      order.push('write');
      return Promise.resolve({ count: 1 });
    });
    attendance.creditImportedCompOff.mockImplementation(() => {
      order.push('credit');
      return Promise.resolve(0);
    });
    await service.run(
      caller(),
      upload(HEAD + 'a@example.test,2026-11-10,09:00,18:00\n'),
      false,
      NOW,
    );
    expect(order).toEqual(['write', 'credit']);
  });

  it('judges "not yet happened" by the India day of now, not the UTC day', async () => {
    const people = [{ id: U1, email: 'a@example.test' }];
    const text =
      HEAD +
      'a@example.test,2026-12-06,09:00,\na@example.test,2026-12-07,09:00,\n';
    // 20:00Z on 5 Dec is 01:30 on 6 Dec in India: 6 Dec is today, 7 Dec is not.
    const late = await build(people).service.run(
      caller(),
      upload(text),
      false,
      new Date('2026-12-05T20:00:00Z'),
    );
    expect(late.created).toBe(1);
    expect(late.rejected).toEqual([
      {
        line: 3,
        email: 'a@example.test',
        message: 'That day has not happened yet.',
      },
    ]);
    // 12:00Z on 6 Dec is 17:30 in India: still 6 Dec.
    const noon = await build(people).service.run(
      caller(),
      upload(text),
      false,
      new Date('2026-12-06T12:00:00Z'),
    );
    expect(noon.created).toBe(1);
    // 19:00Z on 6 Dec is 00:30 on 7 Dec in India: both days have happened.
    const next = await build(people).service.run(
      caller(),
      upload(text),
      false,
      new Date('2026-12-06T19:00:00Z'),
    );
    expect(next.created).toBe(2);
    expect(next.rejected).toEqual([]);
  });
});

describe('parseAttendanceCsv: short rows, leap day, foreign errors (r2-04)', () => {
  const parse = (text: string) => parseAttendanceCsv(csv(text), TODAY);

  it('rethrows an error that is not a CSV problem unchanged', () => {
    expect(() => parseAttendanceCsv({} as unknown as Buffer, TODAY)).toThrow(
      TypeError,
    );
    expect(() =>
      parseAttendanceCsv({} as unknown as Buffer, TODAY),
    ).not.toThrow(AttendanceCsvError);
  });

  it('reads the missing cells of a row shorter than the header as blank', () => {
    const { rows, problems } = parse(
      'email,date,check_in,check_out\na@example.test,2026-11-10,09:00\n',
    );
    expect(problems).toEqual([]);
    expect(rows).toHaveLength(1);
    expect(rows[0]?.checkOutAt).toBeNull();
  });

  it('a row that stops before check_in is refused with the check-in sentence', () => {
    const { rows, problems } = parse(
      'email,date,check_in\na@example.test,2026-11-10\n',
    );
    expect(rows).toEqual([]);
    expect(problems).toEqual([
      {
        line: 2,
        email: 'a@example.test',
        message: 'Enter the check-in as HH:MM (24 hour, India time).',
      },
    ]);
  });

  it('accepts a real leap day and refuses a 29 February that does not exist', () => {
    const { rows, problems } = parseAttendanceCsv(
      csv(
        'email,date,check_in\na@example.test,2028-02-29,09:00\nb@example.test,2027-02-29,09:00\n',
      ),
      '2030-01-01',
    );
    expect(rows.map((r) => r.day)).toEqual(['2028-02-29']);
    expect(problems).toEqual([
      {
        line: 3,
        email: 'b@example.test',
        message: 'Enter the date as YYYY-MM-DD.',
      },
    ]);
  });

  it('a 23:59 check-in with a 00:00 check-out is a one-minute night shift', () => {
    const { rows } = parse(
      'email,date,check_in,check_out\na@example.test,2026-11-10,23:59,00:00\n',
    );
    const row = rows[0];
    expect(row?.checkOutAt?.getTime()).toBe(
      (row?.checkInAt.getTime() ?? 0) + 60_000,
    );
  });

  it('accepts a one-digit hour and refuses a one-digit minute', () => {
    const { rows, problems } = parse(
      'email,date,check_in\na@example.test,2026-11-10,9:05\nb@example.test,2026-11-10,9:5\n',
    );
    expect(rows).toHaveLength(1);
    expect(problems.map((p) => p.line)).toEqual([3]);
  });
});
