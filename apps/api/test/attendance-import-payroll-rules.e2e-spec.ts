import { randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { toDbDate } from './../src/common/date-only.js';
import { PrismaService } from './../src/prisma/prisma.service.js';
import { type TestUser, bootApp, createDeepa, sessionFor } from './helpers.js';

const SALARY = 2_600_000;

describe('Attendance CSV import (e2e, T-1911)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let boss: TestUser;
  let manager: TestUser;
  let otherManager: TestUser;
  let accounts: TestUser;
  let recruiter: TestUser;
  let mine: TestUser;
  let stranger: TestUser;

  const http = () => request(app.getHttpServer());
  const importCsv = async (user: TestUser, csv: string | null) => {
    const req = http()
      .post('/api/v1/attendance/import')
      .set('Cookie', await sessionFor(user))
      .set('X-Requested-With', 'fetch');
    return csv === null
      ? req
      : req.attach('file', Buffer.from(csv, 'utf8'), 'attendance.csv');
  };
  beforeAll(async () => {
    ({ app, prisma } = await bootApp());
    boss = await createDeepa('BOSS');
    manager = await createDeepa('MANAGER', boss.id);
    otherManager = await createDeepa('MANAGER', boss.id);
    accounts = await createDeepa('ACCOUNTS', manager.id);
    recruiter = await createDeepa('RECRUITER', manager.id);
    mine = await createDeepa('RECRUITER', manager.id, {
      salaryPaise: SALARY,
      joiningDate: toDbDate('2000-01-01'),
    });
    stranger = await createDeepa('RECRUITER', otherManager.id, {
      salaryPaise: SALARY,
      joiningDate: toDbDate('2000-01-01'),
    });
  });

  // Users are deleted with their attendance days by the shared helpers.

  describe('POST /attendance/import', () => {
    it('is for the Owner and Manager only (403), and needs a file (400)', async () => {
      const csv = 'email,date,check_in\nx@example.test,2006-03-01,09:00\n';
      expect((await importCsv(recruiter, csv)).status).toBe(403);
      expect((await importCsv(accounts, csv)).status).toBe(403);
      expect((await importCsv(manager, null)).status).toBe(400);
    });

    it('refuses a file without the required columns and one that is not text (400)', async () => {
      const res = await importCsv(
        manager,
        'email,date\na@example.test,2006-03-01\n',
      );
      expect(res.status).toBe(400);
      expect(JSON.stringify(res.body)).toContain('check_in');
    });

    it('creates one attendance day per row for the manager’s own people and names every row it leaves out', async () => {
      const csv =
        'email,date,check_in,check_out\n' +
        `${mine.email},2006-03-07,09:00,19:00\n` +
        `${mine.email},2006-03-08,09:00,16:00\n` +
        `${mine.email},2006-03-09,09:30,\n` +
        `${stranger.email},2006-03-07,09:00,17:00\n` +
        `nobody-${randomUUID()}@example.test,2006-03-07,09:00,17:00\n` +
        `${mine.email},2006-03-10,25:00,17:00\n`;
      const res = await importCsv(manager, csv);
      expect(res.status, JSON.stringify(res.body)).toBe(200);
      expect(res.body.created).toBe(3);
      expect(res.body.rejected.map((r: { line: number }) => r.line)).toEqual([
        5, 6, 7,
      ]);
      expect(res.body.rejected[0].message).toContain('attendance scope');

      const days = await prisma.attendanceDay.findMany({
        where: { userId: mine.id },
        orderBy: { day: 'asc' },
        select: {
          day: true,
          checkInAt: true,
          checkOutAt: true,
          importedById: true,
        },
      });
      expect(days).toHaveLength(3);
      // 09:00 IST is 03:30 UTC; the open day has no check-out.
      expect(days[0]?.checkInAt.toISOString()).toBe('2006-03-07T03:30:00.000Z');
      expect(days[0]?.checkOutAt?.toISOString()).toBe(
        '2006-03-07T13:30:00.000Z',
      );
      expect(days[2]?.checkOutAt).toBeNull();
      expect(days.every((d) => d.importedById === manager.id)).toBe(true);
      expect(
        await prisma.attendanceDay.count({ where: { userId: stranger.id } }),
      ).toBe(0);
    });

    it('never changes a day that already has attendance, and the Owner reaches everyone', async () => {
      const csv =
        'email,date,check_in,check_out\n' +
        `${mine.email},2006-03-07,08:00,20:00\n` +
        `${stranger.email},2006-03-07,09:00,17:00\n`;
      const res = await importCsv(boss, csv);
      expect(res.status, JSON.stringify(res.body)).toBe(200);
      expect(res.body.created).toBe(1);
      expect(res.body.rejected).toEqual([
        {
          line: 2,
          email: mine.email,
          message: 'This person already has attendance for that day.',
        },
      ]);
      const day = await prisma.attendanceDay.findFirstOrThrow({
        where: { userId: mine.id, day: toDbDate('2006-03-07') },
        select: { checkOutAt: true },
      });
      expect(day.checkOutAt?.toISOString()).toBe('2006-03-07T13:30:00.000Z');
    });

    describe('?dryRun=true (T-2319)', () => {
      const dryImport = async (
        user: TestUser,
        csv: string | null,
        query = 'dryRun=true',
      ) => {
        const req = http()
          .post(`/api/v1/attendance/import?${query}`)
          .set('Cookie', await sessionFor(user))
          .set('X-Requested-With', 'fetch');
        return csv === null
          ? req
          : req.attach('file', Buffer.from(csv, 'utf8'), 'attendance.csv');
      };

      it('gives the same rejected list as the real import and writes no row', async () => {
        const archived = await createDeepa('RECRUITER', manager.id);
        await prisma.user.update({
          where: { id: archived.id },
          data: { archivedAt: new Date() },
        });
        // 2006-04-03 is taken for `mine` before the check.
        await prisma.attendanceDay.create({
          data: {
            userId: mine.id,
            day: toDbDate('2006-04-03'),
            checkInAt: new Date('2006-04-03T04:00:00.000Z'),
            importedById: manager.id,
          },
        });
        const csv =
          'email,date,check_in,check_out\n' +
          `${mine.email},2006-04-04,09:00,19:00\n` +
          `${mine.email},2006-04-03,09:00,19:00\n` +
          `${stranger.email},2006-04-04,09:00,17:00\n` +
          `${archived.email},2006-04-04,09:00,17:00\n` +
          `nobody-${randomUUID()}@example.test,2006-04-04,09:00,17:00\n` +
          `${mine.email},2006-04-05,25:00,17:00\n`;
        const ids = [mine.id, stranger.id, archived.id];
        const before = await prisma.attendanceDay.count({
          where: { userId: { in: ids } },
        });

        const dry = await dryImport(manager, csv);
        expect(dry.status, JSON.stringify(dry.body)).toBe(200);
        expect(dry.body.dryRun).toBe(true);
        expect(dry.body.created).toBe(1);
        expect(dry.body.rejected.map((r: { line: number }) => r.line)).toEqual([
          3, 4, 5, 6, 7,
        ]);
        expect(
          await prisma.attendanceDay.count({ where: { userId: { in: ids } } }),
        ).toBe(before);

        const real = await dryImport(manager, csv, 'dryRun=false');
        expect(real.status, JSON.stringify(real.body)).toBe(200);
        expect(real.body.dryRun).toBe(false);
        expect(real.body.created).toBe(dry.body.created);
        expect(real.body.rejected).toEqual(dry.body.rejected);
        expect(
          await prisma.attendanceDay.count({ where: { userId: { in: ids } } }),
        ).toBe(before + 1);
      });

      it('refuses a dryRun that is not true or false (400), keeps the roles (403) and needs a file (400)', async () => {
        const csv = 'email,date,check_in\nx@example.test,2006-05-01,09:00\n';
        expect((await dryImport(manager, csv, 'dryRun=maybe')).status).toBe(
          400,
        );
        expect((await dryImport(recruiter, csv)).status).toBe(403);
        expect((await dryImport(accounts, csv)).status).toBe(403);
        expect((await dryImport(manager, null)).status).toBe(400);
      });
    });
  });

  describe('comp-off for imported holiday work (T-2318, D-22318)', () => {
    const HOLIDAY = '2006-04-11';
    const PLAIN = '2006-04-12';
    const OPEN_HOLIDAY = '2006-04-13';
    let worker: TestUser;
    let holidayId: string;

    beforeAll(async () => {
      worker = await createDeepa('RECRUITER', manager.id, {
        salaryPaise: SALARY,
        joiningDate: toDbDate('2000-01-01'),
      });
      for (const [date, name] of [
        [HOLIDAY, 'Import day'],
        [OPEN_HOLIDAY, 'Open import day'],
      ] as const) {
        const res = await http()
          .post('/api/v1/leave-policy/holidays')
          .set('Cookie', await sessionFor(boss))
          .set('X-Requested-With', 'fetch')
          .send({ date, name, departments: [] });
        expect(res.status, JSON.stringify(res.body)).toBe(201);
        if (date === HOLIDAY) holidayId = res.body.id;
      }
    });

    afterAll(async () => {
      await prisma.compOffCredit.deleteMany({ where: { userId: worker.id } });
      const holidays = await prisma.holiday.findMany({
        where: {
          date: { in: [HOLIDAY, OPEN_HOLIDAY].map((d) => toDbDate(d)) },
        },
        select: { id: true },
      });
      const ids = holidays.map((h) => h.id);
      await prisma.leavePolicyChange.deleteMany({
        where: { subjectId: { in: ids } },
      });
      await prisma.holiday.deleteMany({ where: { id: { in: ids } } });
    });

    it('writes one credit for a holiday day with check-in and check-out, none for a plain day or one with no check-out, and none on re-import', async () => {
      const csv =
        'email,date,check_in,check_out\n' +
        `${worker.email},${HOLIDAY},09:00,19:00\n` +
        `${worker.email},${PLAIN},09:00,19:00\n` +
        `${worker.email},${OPEN_HOLIDAY},09:00,\n`;
      const first = await importCsv(manager, csv);
      expect(first.status, JSON.stringify(first.body)).toBe(200);
      expect(first.body.created).toBe(3);
      const credits = await prisma.compOffCredit.findMany({
        where: { userId: worker.id },
        select: { day: true, holidayName: true, halfDays: true },
      });
      expect(credits).toHaveLength(1);
      expect(credits[0]?.day.toISOString().slice(0, 10)).toBe(HOLIDAY);
      expect(credits[0]?.holidayName).toBe('Import day');
      expect(credits[0]?.halfDays).toBe(2);

      const again = await importCsv(manager, csv);
      expect(again.status).toBe(200);
      expect(again.body.created).toBe(0);
      expect(again.body.rejected).toHaveLength(3);
      expect(
        await prisma.compOffCredit.count({ where: { userId: worker.id } }),
      ).toBe(1);
      expect(holidayId).toBeTruthy();
    });
  });
});
