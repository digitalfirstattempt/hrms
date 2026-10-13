import { randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { ROLES, type Role } from '@fa/shared';
import request from 'supertest';
import { AppModule } from './../src/app.module.js';
import { configureApp } from './../src/app.setup.js';
import { hashPassword } from './../src/auth/password.js';
import { PrismaService } from './../src/prisma/prisma.service.js';
import {
  COMPANY_GSTIN,
  COMPANY_STATE,
  ensureCompanySettings,
  restoreCompanySettings,
} from './company-settings-fixture.js';

const PASSWORD = 'correct-horse-battery';

type TestUser = { id: string; email: string; role: Role };

// T-501 (D-038): First Attempt's own GSTIN and state. The row is shared with the other finance
// specs running in parallel, so every PUT here writes the fixture values back.
describe('Company settings (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  const userIds: string[] = [];

  async function createDeepa(
    role: Role,
    reportsToId: string | null = null,
  ): Promise<TestUser> {
    const user = await prisma.user.create({
      data: {
        name: 'Deepa',
        email: `deepa+${randomUUID()}@example.test`,
        passwordHash: await hashPassword(PASSWORD),
        role,
        reportsToId,
      },
      select: { id: true, email: true, role: true },
    });
    userIds.push(user.id);
    return user;
  }

  async function sessionFor(user: TestUser) {
    const res = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .set('X-Requested-With', 'fetch')
      .send({ email: user.email, password: PASSWORD })
      .expect(200);
    const header = res.headers['set-cookie'] as unknown as string[];
    return header.find((c) => c.startsWith('fa_session='))!.split(';')[0];
  }

  const http = () => request(app.getHttpServer());
  const get = (cookie: string) =>
    http().get('/api/v1/company-settings').set('Cookie', cookie);
  const put = (cookie: string, body: object) =>
    http()
      .put('/api/v1/company-settings')
      .set('Cookie', cookie)
      .set('X-Requested-With', 'fetch')
      .send(body);

  let cookies: Record<Role, string>;
  let boss: TestUser;

  beforeAll(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleFixture.createNestApplication();
    configureApp(app);
    await app.listen(0, '127.0.0.1');
    prisma = app.get(PrismaService);

    await ensureCompanySettings(prisma);
    boss = await createDeepa('BOSS');
    const manager = await createDeepa('MANAGER', boss.id);
    const tl = await createDeepa('TL', manager.id);
    const recruiter = await createDeepa('RECRUITER', tl.id);
    const accounts = await createDeepa('ACCOUNTS', manager.id);
    cookies = {
      BOSS: await sessionFor(boss),
      MANAGER: await sessionFor(manager),
      TL: await sessionFor(tl),
      RECRUITER: await sessionFor(recruiter),
      ACCOUNTS: await sessionFor(accounts),
    };
  });

  afterAll(async () => {
    await restoreCompanySettings(prisma);
    for (const role of [...ROLES].reverse()) {
      await prisma.user.deleteMany({
        where: { id: { in: userIds }, role, reportsToId: { not: null } },
      });
    }
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await app.close();
  });

  it('is read by the Owner and Accounts (200) and refused to Manager, TL and Recruiter (403)', async () => {
    for (const role of ['BOSS', 'ACCOUNTS'] as const) {
      const res = await get(cookies[role]).expect(200);
      expect(res.body).toMatchObject({
        gstin: COMPANY_GSTIN,
        state: COMPANY_STATE,
      });
    }
    for (const role of ['MANAGER', 'TL', 'RECRUITER'] as const) {
      await get(cookies[role]).expect(403);
    }
  });

  it('is set by the Owner: trims the state, upper-cases the GSTIN and records who set it (200)', async () => {
    const res = await put(cookies.BOSS, {
      gstin: COMPANY_GSTIN.toLowerCase(),
      state: `  ${COMPANY_STATE}  `,
    });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body).toMatchObject({
      gstin: COMPANY_GSTIN,
      state: COMPANY_STATE,
    });
    const row = await prisma.companySettings.findFirstOrThrow({
      select: { updatedById: true },
    });
    expect(row.updatedById).toBe(boss.id);
    expect(await prisma.companySettings.count()).toBe(1);
  });

  it('keeps one row when two Owners set it at once (200 and 200)', async () => {
    const results = await Promise.all([
      put(cookies.BOSS, { gstin: COMPANY_GSTIN, state: COMPANY_STATE }),
      put(cookies.BOSS, { gstin: COMPANY_GSTIN, state: COMPANY_STATE }),
    ]);
    expect(results.map((r) => r.status)).toEqual([200, 200]);
    expect(await prisma.companySettings.count()).toBe(1);
  });

  it('validates the GSTIN format and a missing state (400)', async () => {
    const before = await get(cookies.BOSS).expect(200);
    for (const body of [
      { gstin: 'NOT-A-GSTIN', state: COMPANY_STATE },
      { gstin: '27AAPFU0939F1Z', state: COMPANY_STATE },
      { gstin: COMPANY_GSTIN, state: '   ' },
      { gstin: COMPANY_GSTIN },
      { state: COMPANY_STATE },
      { gstin: COMPANY_GSTIN, state: COMPANY_STATE, updatedById: boss.id },
    ]) {
      await put(cookies.BOSS, body).expect(400);
    }
    const after = await get(cookies.BOSS).expect(200);
    expect(after.body).toEqual(before.body);
  });

  it('is changed by nobody but the Owner: Accounts, Manager, TL and Recruiter get 403', async () => {
    for (const role of ['ACCOUNTS', 'MANAGER', 'TL', 'RECRUITER'] as const) {
      await put(cookies[role], {
        gstin: '29AAPFU0939F1ZT',
        state: 'Karnataka',
      }).expect(403);
    }
    const res = await get(cookies.BOSS).expect(200);
    expect(res.body.gstin).toBe(COMPANY_GSTIN);
  });
});
