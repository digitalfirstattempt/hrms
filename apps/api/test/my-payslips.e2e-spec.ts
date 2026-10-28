import { randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { ROLES } from '@fa/shared';
import request from 'supertest';
import { PrismaService } from './../src/prisma/prisma.service.js';
import {
  type TestUser,
  bootApp,
  createDeepa,
  sessionFor,
  userIds,
} from './helpers.js';

// T-508 (D-072): staff open their own payslips while `payslip.selfService` is on; off by default.
const KEY = 'payslip.selfService';
/** A month no other spec file runs payroll for: payroll.e2e-spec deletes other people's payslips in every month it uses (2001 and 2002). */
const MONTH_DATE = new Date('2003-05-01T00:00:00.000Z');

describe('My payslips (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;

  const http = () => request(app.getHttpServer());
  const get = async (user: TestUser, path: string) =>
    http()
      .get(`/api/v1/my-payslips${path}`)
      .set('Cookie', await sessionFor(user));
  const setting = async (value: boolean) =>
    http()
      .put(`/api/v1/settings/app/${KEY}`)
      .set('Cookie', await sessionFor(boss))
      .set('X-Requested-With', 'fetch')
      .send({ value });
  const changeRows = () =>
    prisma.appSettingChange.count({ where: { settingKey: KEY } });
  const clean = async () => {
    await prisma.appSettingChange.deleteMany({ where: { settingKey: KEY } });
    await prisma.appSetting.deleteMany({ where: { key: KEY } });
  };

  let boss: TestUser;
  let manager: TestUser;
  let accounts: TestUser;
  let recruiter: TestUser;
  let colleague: TestUser;
  let ownId: string;
  let otherId: string;
  let voidedId: string;

  beforeAll(async () => {
    ({ app, prisma } = await bootApp());
    await clean();
    boss = await createDeepa('BOSS');
    manager = await createDeepa('MANAGER', boss.id);
    accounts = await createDeepa('ACCOUNTS', manager.id);
    recruiter = await createDeepa('RECRUITER', manager.id);
    colleague = await createDeepa('RECRUITER', manager.id);
    const make = (userId: string, extra: object = {}) =>
      prisma.payslip.create({
        data: {
          userId,
          month: MONTH_DATE,
          grossPaise: 2_500_000,
          generatedById: accounts.id,
          ...extra,
        },
        select: { id: true },
      });
    ownId = (await make(recruiter.id)).id;
    otherId = (await make(colleague.id)).id;
    // A voided payslip of the recruiter's own, for another month so the in-force one stays unique.
    voidedId = (
      await make(recruiter.id, {
        month: new Date('2003-06-01T00:00:00.000Z'),
        archivedAt: new Date(),
      })
    ).id;
  });

  afterAll(async () => {
    await clean();
    await prisma.payslip.deleteMany({
      where: {
        OR: [{ userId: { in: userIds } }, { generatedById: { in: userIds } }],
      },
    });
    for (const role of [...ROLES].reverse()) {
      await prisma.user.deleteMany({
        where: { id: { in: userIds }, role, reportsToId: { not: null } },
      });
    }
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await app.close();
  });

  it('is closed by default: a recruiter gets 403 on the list and the PDF', async () => {
    expect((await get(recruiter, '/status')).body).toEqual({ enabled: false });
    for (const path of ['', `/${ownId}/pdf`]) {
      const res = await get(recruiter, path);
      expect(res.status, path).toBe(403);
      expect(res.body.message).toBe('Payslips are not open to staff.');
    }
    expect((await get(manager, '')).status).toBe(403);
  });

  it('needs a session (401)', async () => {
    expect((await http().get('/api/v1/my-payslips')).status).toBe(401);
  });

  it('lets the Owner and Accounts through with the setting off', async () => {
    for (const user of [boss, accounts]) {
      expect((await get(user, '/status')).body).toEqual({ enabled: true });
      const res = await get(user, '');
      expect(res.status).toBe(200);
      expect(res.body.total).toBe(0);
    }
  });

  it('writes exactly one change row when the Owner turns it on, and none for the same value', async () => {
    expect(await changeRows()).toBe(0);
    expect((await setting(true)).status).toBe(200);
    expect(await changeRows()).toBe(1);
    expect((await setting(true)).status).toBe(200);
    expect(await changeRows()).toBe(1);
  });

  it("on: lists only the recruiter's own payslips in force", async () => {
    expect((await get(recruiter, '/status')).body).toEqual({ enabled: true });
    const res = await get(recruiter, '');
    expect(res.status).toBe(200);
    expect(res.body.items.map((p: { id: string }) => p.id)).toEqual([ownId]);
    expect(res.body.total).toBe(1);
    expect(res.body.totalGrossPaise).toBe(2_500_000);
    const filtered = await get(recruiter, '?month=2001-09');
    expect(filtered.body.total).toBe(0);
  });

  it('on: the recruiter downloads their own payslip as a PDF', async () => {
    const cookie = await sessionFor(recruiter);
    const res = await http()
      .get(`/api/v1/my-payslips/${ownId}/pdf`)
      .set('Cookie', cookie)
      .buffer(true)
      .parse((r, done) => {
        const chunks: Buffer[] = [];
        r.on('data', (c: Buffer) => chunks.push(c));
        r.on('end', () => done(null, Buffer.concat(chunks)));
      });
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toContain('application/pdf');
    expect(res.headers['content-disposition']).toContain('attachment');
    expect((res.body as Buffer).subarray(0, 5).toString()).toBe('%PDF-');
  });

  it("on: someone else's, a voided and an unknown payslip are 404", async () => {
    for (const id of [otherId, voidedId, randomUUID()]) {
      expect((await get(recruiter, `/${id}/pdf`)).status, id).toBe(404);
    }
    expect((await get(recruiter, '/not-a-uuid/pdf')).status).toBe(400);
    // Another role's own-payslip route does not widen to the whole agency.
    expect((await get(manager, `/${ownId}/pdf`)).status).toBe(404);
    expect((await get(boss, `/${ownId}/pdf`)).status).toBe(404);
  });

  it('turning it off again closes it and writes one more change row', async () => {
    expect((await setting(false)).status).toBe(200);
    expect(await changeRows()).toBe(2);
    expect((await get(recruiter, '')).status).toBe(403);
    expect((await get(recruiter, `/${ownId}/pdf`)).status).toBe(403);
  });
});
