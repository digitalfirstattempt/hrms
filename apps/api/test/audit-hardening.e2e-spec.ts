import { randomInt, randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { APPEND_ONLY_TABLES } from './../src/audit/append-only-tables.js';
import { PrismaService } from './../src/prisma/prisma.service.js';
import {
  type TestUser,
  bootApp,
  createDeepa,
  deleteOwnAgency,
  rewriteLog,
  sessionFor,
  useOwnAgency,
  userIds,
} from './helpers.js';

const randomPhone = () =>
  `9${String(randomInt(0, 1_000_000_000)).padStart(9, '0')}`;

const SETTING = 'assistant.questionsPer10Min';

// T-2154 (NEW-058, NEW-013, D-22154 to D-22154c): append-only audit tables, logged reads of personal and pay data, the
// Audit Center export, and change rows that keep the value before.
describe('Audit hardening (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let agencyId: string;
  let owner: TestUser;
  let manager: TestUser;
  let recruiter: TestUser;
  let ownerCookie: string;
  let managerCookie: string;
  const ruleIds: string[] = [];

  const send = (
    method: 'get' | 'post' | 'patch' | 'put',
    path: string,
    cookie: string,
    body?: object,
  ) =>
    request(app.getHttpServer())
      [method](`/api/v1${path}`)
      .set('X-Requested-With', 'fetch')
      .set('Cookie', cookie)
      .send(body);

  beforeAll(async () => {
    ({ app, prisma } = await bootApp());
    agencyId = await useOwnAgency();
    owner = await createDeepa('BOSS');
    manager = await createDeepa('MANAGER', owner.id);
    recruiter = await createDeepa('RECRUITER', manager.id, {
      salaryPaise: 3_000_000,
    });
    ownerCookie = await sessionFor(owner);
    managerCookie = await sessionFor(manager);
  });

  afterAll(async () => {
    await prisma.sensitiveRead.deleteMany({
      where: { actorId: { in: userIds } },
    });
    await prisma.retentionRun.deleteMany({ where: { agencyId } });
    await prisma.appSettingChange.deleteMany({ where: { agencyId } });
    await prisma.appSetting.deleteMany({ where: { agencyId } });
    await prisma.automationRuleChange.deleteMany({
      where: { ruleId: { in: ruleIds } },
    });
    await prisma.automationRule.deleteMany({ where: { id: { in: ruleIds } } });
    await prisma.candidate.deleteMany({ where: { ownerId: { in: userIds } } });
    await prisma.loginRecord.deleteMany({ where: { userId: { in: userIds } } });
    await prisma.user.deleteMany({
      where: { id: { in: userIds }, role: 'RECRUITER' },
    });
    await prisma.user.deleteMany({
      where: { id: { in: userIds }, role: 'MANAGER' },
    });
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await deleteOwnAgency(prisma);
    await app.close();
  });

  /** A setting change row of this file's agency, written straight to the table. */
  const changeRow = () =>
    prisma.appSettingChange.create({
      data: {
        agencyId,
        settingKey: 'audit.hardening.test',
        fromValue: 1,
        toValue: 2,
        changedById: owner.id,
      },
    });

  describe('append-only tables (NEW-058, D-22154)', () => {
    it('has the trigger on every listed table in the database', async () => {
      const rows = await prisma.$queryRaw<{ table: string }[]>`
        SELECT c.relname AS "table" FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid
        WHERE t.tgname = c.relname || '_append_only' AND NOT t.tgisinternal`;
      const found = new Set(rows.map((r) => r.table));
      expect(APPEND_ONLY_TABLES.filter((t) => !found.has(t))).toEqual([]);
    });

    it('refuses to edit a row, through Prisma or raw SQL', async () => {
      const row = await changeRow();
      await expect(
        prisma.appSettingChange.update({
          where: { id: row.id },
          data: { toValue: 3 },
        }),
      ).rejects.toThrow(/append-only/);
      await expect(
        prisma.$executeRaw`UPDATE "app_setting_changes" SET "toValue" = '3'::jsonb WHERE "id" = ${row.id}`,
      ).rejects.toThrow(/append-only/);
      const kept = await prisma.appSettingChange.findUniqueOrThrow({
        where: { id: row.id },
      });
      expect(kept.toValue).toBe(2);
    });

    it("refuses to delete a row on the app's own connections, as in production", async () => {
      const row = await changeRow();
      const appDb = app.get(PrismaService);
      await expect(
        appDb.appSettingChange.delete({ where: { id: row.id } }),
      ).rejects.toThrow(/append-only/);
      await expect(
        appDb.$executeRaw`DELETE FROM "app_setting_changes" WHERE "id" = ${row.id}`,
      ).rejects.toThrow(/append-only/);
      expect(
        await prisma.appSettingChange.count({ where: { id: row.id } }),
      ).toBe(1);
      // Only the spec's own client carries `delete` (`bootApp`, test/helpers.ts), so its cleanup still works.
      await prisma.appSettingChange.delete({ where: { id: row.id } });
      expect(
        await prisma.appSettingChange.count({ where: { id: row.id } }),
      ).toBe(0);
    });
  });

  describe('logged reads (NEW-058, D-22154b)', () => {
    it("records the Owner opening a candidate and someone else's salary, and nothing for a refused or own read", async () => {
      const candidate = await prisma.candidate.create({
        data: {
          agencyId,
          name: 'Deepa',
          phone: randomPhone(),
          ownerId: recruiter.id,
        },
        select: { id: true, code: true },
      });
      await send('get', `/candidates/${candidate.id}`, ownerCookie).expect(200);
      await send('get', `/candidates/${randomUUID()}`, ownerCookie).expect(404);
      await send('get', `/employees/${recruiter.id}`, ownerCookie).expect(200);
      await send('get', `/employees/${owner.id}`, ownerCookie).expect(200);

      const reads = await prisma.sensitiveRead.findMany({
        where: { actorId: owner.id },
        orderBy: { createdAt: 'asc' },
        select: { kind: true, candidateId: true, employeeId: true },
      });
      expect(reads).toEqual([
        {
          kind: 'CANDIDATE_PROFILE',
          candidateId: candidate.id,
          employeeId: null,
        },
        {
          kind: 'EMPLOYEE_SALARY',
          candidateId: null,
          employeeId: recruiter.id,
        },
      ]);

      // A Manager without salary access opening the same person writes no salary read.
      await send('get', `/employees/${recruiter.id}`, managerCookie).expect(
        200,
      );
      expect(
        await prisma.sensitiveRead.count({
          where: { actorId: manager.id, kind: 'EMPLOYEE_SALARY' },
        }),
      ).toBe(0);

      const audit = await send(
        'get',
        `/audit-events?area=ACCESS&actorId=${owner.id}`,
        ownerCookie,
      ).expect(200);
      const actions = audit.body.items.map(
        (i: { action: string; subject: string | null }) => [
          i.action,
          i.subject,
        ],
      );
      expect(actions).toEqual(
        expect.arrayContaining([
          [
            'Candidate profile opened',
            `CAND-${String(candidate.code).padStart(4, '0')}`,
          ],
          ['Salary viewed', 'Deepa'],
        ]),
      );
    });
  });

  describe('read log upkeep (D-22154b)', () => {
    it('writes one profile read per person and candidate in a short window, however often the screen refetches', async () => {
      const candidate = await prisma.candidate.create({
        data: {
          agencyId,
          name: 'Deepa',
          phone: randomPhone(),
          ownerId: recruiter.id,
        },
        select: { id: true },
      });
      await send('get', `/candidates/${candidate.id}`, ownerCookie).expect(200);
      await send('get', `/candidates/${candidate.id}`, ownerCookie).expect(200);
      const profileReads = () =>
        prisma.sensitiveRead.findMany({
          where: {
            actorId: owner.id,
            candidateId: candidate.id,
            kind: 'CANDIDATE_PROFILE',
          },
          select: { id: true },
        });
      const [first, ...more] = await profileReads();
      expect(more).toEqual([]);

      // Past the window, the next open is a new row.
      await rewriteLog(
        prisma,
        (tx) =>
          tx.$executeRaw`UPDATE "sensitive_reads" SET "createdAt" = "createdAt" - interval '11 minutes' WHERE "id" = ${first.id}`,
      );
      await send('get', `/candidates/${candidate.id}`, ownerCookie).expect(200);
      expect(await profileReads()).toHaveLength(2);
    });

    it("the retention job deletes reads past the agency's keep time, and only those", async () => {
      const old = await prisma.sensitiveRead.create({
        data: {
          kind: 'EMPLOYEE_SALARY',
          actorId: manager.id,
          employeeId: recruiter.id,
        },
      });
      const fresh = await prisma.sensitiveRead.create({
        data: {
          kind: 'EMPLOYEE_SALARY',
          actorId: manager.id,
          employeeId: recruiter.id,
        },
      });
      await rewriteLog(
        prisma,
        (tx) =>
          tx.$executeRaw`UPDATE "sensitive_reads" SET "createdAt" = now() - interval '400 days' WHERE "id" = ${old.id}`,
      );
      const res = await send('post', '/retention/purge', ownerCookie).expect(
        200,
      );
      expect(
        res.body.find(
          (r: { dataClass: string }) => r.dataClass === 'SENSITIVE_READS',
        ),
      ).toMatchObject({ deleted: 1 });
      expect(
        await prisma.sensitiveRead.findMany({
          where: { id: { in: [old.id, fresh.id] } },
          select: { id: true },
        }),
      ).toEqual([{ id: fresh.id }]);
    });
  });

  describe('audit export (NEW-058, D-22154a)', () => {
    it('downloads the filtered rows as CSV, Owner only, and records the export', async () => {
      // Read before the export: the export adds its own row.
      const listed = await send(
        'get',
        `/audit-events?area=ACCESS&actorId=${owner.id}&pageSize=100`,
        ownerCookie,
      ).expect(200);
      const res = await send(
        'get',
        `/audit-events/export?area=ACCESS&actorId=${owner.id}`,
        ownerCookie,
      ).expect(200);
      expect(res.headers['content-type']).toBe('text/csv; charset=utf-8');
      expect(res.headers['content-disposition']).toMatch(
        /^attachment; filename="audit-log-\d{4}-\d{2}-\d{2}-to-\d{4}-\d{2}-\d{2}\.csv"/,
      );
      const lines = res.text.replace(/^﻿/, '').trimEnd().split('\r\n');
      expect(lines[0]).toBe(
        'At (India time),Area,Action,Whose,Detail,By,Event id',
      );
      expect(lines.length - 1).toBe(listed.body.total);
      expect(lines.some((l) => l.includes('Candidate profile opened'))).toBe(
        true,
      );
      expect(lines.slice(1).map((l) => l.split(',').at(-1))).toEqual(
        listed.body.items.map((i: { id: string }) => i.id),
      );

      const exports = await prisma.sensitiveRead.findMany({
        where: { actorId: owner.id, kind: 'AUDIT_EXPORT' },
        select: { rowCount: true },
      });
      expect(exports).toEqual([{ rowCount: lines.length - 1 }]);
    });

    it('is refused to anyone but the Owner (403) and for a bad window (400)', async () => {
      await send('get', '/audit-events/export', managerCookie).expect(403);
      await send(
        'get',
        '/audit-events/export?from=2026-01-01&to=2026-12-31',
        ownerCookie,
      ).expect(400);
      await send('get', '/audit-events/export?page=2', ownerCookie).expect(400);
    });
  });

  describe('previous values (NEW-013, D-22154c)', () => {
    it('keeps an automation rule before and after every step', async () => {
      const created = await send('post', '/automation-rules', ownerCookie, {
        name: 'Deepa rule',
        event: 'submission.stage_changed',
        conditions: [{ field: 'stage', op: 'IN', values: ['DROPPED'] }],
        actions: [{ type: 'NOTIFY', userId: recruiter.id, text: 'Look' }],
      }).expect(201);
      const id: string = created.body.id;
      ruleIds.push(id);
      await send('patch', `/automation-rules/${id}`, ownerCookie, {
        name: 'Deepa rule two',
      }).expect(200);
      await send('post', `/automation-rules/${id}/pause`, ownerCookie).expect(
        200,
      );
      await send('post', `/automation-rules/${id}/archive`, ownerCookie).expect(
        200,
      );

      const res = await send(
        'get',
        `/automation-rules/${id}/changes`,
        ownerCookie,
      ).expect(200);
      expect(res.body.total).toBe(4);
      type Snap = { name: string; active: boolean; archived: boolean } | null;
      const steps = res.body.items.map(
        (i: { kind: string; before: Snap; after: Snap }) => ({
          kind: i.kind,
          before: i.before && {
            name: i.before.name,
            active: i.before.active,
            archived: i.before.archived,
          },
          after: i.after && {
            name: i.after.name,
            active: i.after.active,
            archived: i.after.archived,
          },
        }),
      );
      const one = { name: 'Deepa rule', active: true, archived: false };
      const two = { ...one, name: 'Deepa rule two' };
      const paused = { ...two, active: false };
      expect(steps).toEqual([
        {
          kind: 'ARCHIVED',
          before: paused,
          after: { ...paused, archived: true },
        },
        { kind: 'PAUSED', before: two, after: paused },
        { kind: 'UPDATED', before: one, after: two },
        { kind: 'CREATED', before: null, after: one },
      ]);
      expect(res.body.items[3].after.actions).toEqual([
        { type: 'NOTIFY', userId: recruiter.id, text: 'Look', dueInDays: null },
      ]);

      await send(
        'get',
        `/automation-rules/${id}/changes`,
        managerCookie,
      ).expect(403);
      await send(
        'get',
        `/automation-rules/${randomUUID()}/changes`,
        ownerCookie,
      ).expect(404);
    });

    it('lists a setting’s changes with the value before and after', async () => {
      await send('put', `/settings/app/${SETTING}`, ownerCookie, {
        value: 30,
      }).expect(200);
      await send('put', `/settings/app/${SETTING}`, ownerCookie, {
        value: 40,
      }).expect(200);
      const res = await send(
        'get',
        `/settings/app/${SETTING}/changes`,
        ownerCookie,
      ).expect(200);
      expect(res.body.total).toBe(2);
      expect(
        res.body.items.map(
          (i: {
            fromValue: number;
            toValue: number;
            changedBy: { id: string };
          }) => [i.fromValue, i.toValue, i.changedBy.id],
        ),
      ).toEqual([
        [30, 40, owner.id],
        [20, 30, owner.id],
      ]);
      await send(
        'get',
        `/settings/app/${SETTING}/changes`,
        managerCookie,
      ).expect(403);
      await send(
        'get',
        '/settings/app/no.such.key/changes',
        ownerCookie,
      ).expect(404);
    });
  });
});
