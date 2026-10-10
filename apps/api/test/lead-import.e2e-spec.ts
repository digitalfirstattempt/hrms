import { randomInt, randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { ROLES, type Role } from '@fa/shared';
import request from 'supertest';
import { AppModule } from './../src/app.module.js';
import { configureApp } from './../src/app.setup.js';
import { hashPassword } from './../src/auth/password.js';
import { LEAD_IMPORT_MAX_BYTES } from './../src/leads/lead-csv.js';
import { PrismaService } from './../src/prisma/prisma.service.js';

const PASSWORD = 'correct-horse-battery';

type TestUser = { id: string; email: string; role: Role };

const LEAD_PHONE_TAKEN = 'A lead with this phone number already exists.';
const PHONE_MESSAGE = 'Enter a 10-digit mobile number, with or without +91.';
const HEADER = 'name,phone,source';

/** A random Indian mobile number in its stored form (10 digits). */
function randomPhone(): string {
  return `8${String(randomInt(0, 1_000_000_000)).padStart(9, '0')}`;
}

type Imported = {
  imported: number;
  rejected: {
    row: number;
    name: string;
    phone: string;
    reason: string;
    code?: string;
  }[];
};

// T-308 (D-034): CSV import of leads; bad or taken phones are reported, not imported.
describe('Lead import (e2e)', () => {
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

  /** Signs in as this user and returns the `fa_session=...` cookie. */
  async function sessionFor(user: TestUser) {
    const res = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .set('X-Requested-With', 'fetch')
      .send({ email: user.email, password: PASSWORD })
      .expect(200);
    const header = res.headers['set-cookie'] as unknown as string[];
    return header.find((c) => c.startsWith('fa_session='))!.split(';')[0];
  }

  function importCsv(
    cookie: string,
    content: string | Buffer,
    filename = 'leads.csv',
  ) {
    return request(app.getHttpServer())
      .post('/api/v1/leads/import')
      .set('Cookie', cookie)
      .set('X-Requested-With', 'fetch')
      .attach('file', Buffer.from(content), filename);
  }

  async function org() {
    const boss = await createDeepa('BOSS');
    const manager = await createDeepa('MANAGER', boss.id);
    const tl = await createDeepa('TL', manager.id);
    const rec = await createDeepa('RECRUITER', tl.id);
    const accounts = await createDeepa('ACCOUNTS', manager.id);
    return {
      boss,
      manager,
      tl,
      bossCookie: await sessionFor(boss),
      managerCookie: await sessionFor(manager),
      tlCookie: await sessionFor(tl),
      recCookie: await sessionFor(rec),
      accountsCookie: await sessionFor(accounts),
    };
  }

  beforeAll(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleFixture.createNestApplication();
    configureApp(app);
    // Listening once keeps the server up when the API answers before it has read the whole
    // upload (a refused one); bound to 127.0.0.1 (T-025).
    await app.listen(0, '127.0.0.1');
    prisma = app.get(PrismaService);
  });

  afterAll(async () => {
    await prisma.lead.deleteMany({ where: { ownerId: { in: userIds } } });
    // Lowest rung first: reportsToId restricts deletes.
    for (const role of [...ROLES].reverse()) {
      await prisma.user.deleteMany({
        where: { id: { in: userIds }, role, reportsToId: { not: null } },
      });
    }
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await app.close();
  });

  it('adds 3 good rows and reports the duplicate phone (200)', async () => {
    const { tl, tlCookie } = await org();
    const [a, b, c, taken] = [
      randomPhone(),
      randomPhone(),
      randomPhone(),
      randomPhone(),
    ];
    await prisma.lead.create({
      data: { name: 'Deepa', phone: taken, source: 'NAUKRI', ownerId: tl.id },
    });
    const res = await importCsv(
      tlCookie,
      [
        'Name,Phone,Source,Email,Skills,Experience_Months,Location,Notes,Extra',
        `Deepa,${a},Naukri,Deepa@Example.TEST,"Sales, BFSI",30,Pune,"Line one`,
        `line two",ignored`,
        `Deepa,${b},LINKEDIN,,,,,,`,
        `Deepa,${taken},walk-in,,,,,,`,
        `Deepa,${c},Walk-in,,,,,,`,
      ].join('\r\n'),
    );
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const body = res.body as Imported;
    expect(body.imported).toBe(3);
    expect(body.rejected).toEqual([
      {
        row: 5,
        name: 'Deepa',
        phone: taken,
        reason: LEAD_PHONE_TAKEN,
        code: 'PHONE_TAKEN',
      },
    ]);
    const leads = await prisma.lead.findMany({
      where: { phone: { in: [a, b, c] } },
      orderBy: { createdAt: 'asc' },
    });
    expect(leads).toHaveLength(3);
    expect(leads.every((lead) => lead.ownerId === tl.id)).toBe(true);
    const first = leads.find((lead) => lead.phone === a);
    expect(first).toMatchObject({
      email: 'deepa@example.test',
      source: 'NAUKRI',
      skills: 'Sales, BFSI',
      experienceMonths: 30,
      location: 'Pune',
      notes: 'Line one\r\nline two',
    });
    expect(leads.find((lead) => lead.phone === c)?.source).toBe('WALK_IN');
  });

  it('reports bad phone, source, experience and name rows without importing them', async () => {
    const { bossCookie } = await org();
    const good = randomPhone();
    const res = await importCsv(
      bossCookie,
      [
        '﻿' + HEADER + ',experience_months',
        `Deepa,12345,Naukri,`,
        `Deepa,${randomPhone()},Carrier pigeon,`,
        `Deepa,${randomPhone()},,`,
        `Deepa,${randomPhone()},Naukri,twelve`,
        `,${randomPhone()},Naukri,`,
        `Deepa,${good},Naukri,6`,
      ].join('\n'),
    );
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const body = res.body as Imported;
    expect(body.imported).toBe(1);
    expect(body.rejected.map((r) => r.row)).toEqual([2, 3, 4, 5, 6]);
    expect(body.rejected[0]).toMatchObject({
      phone: '12345',
      reason: PHONE_MESSAGE,
      code: 'INVALID_PHONE',
    });
    expect(body.rejected[1].reason).toContain('Carrier pigeon');
    expect(body.rejected[2].reason).toContain('source is empty');
    expect(body.rejected[3].reason).toBe(
      'Enter the experience in whole months.',
    );
    expect(body.rejected[4].reason).toBe('Enter the full name.');
    expect(await prisma.lead.count({ where: { phone: good } })).toBe(1);
  });

  it('keeps the first of a phone repeated in the file, even written differently', async () => {
    const { managerCookie, manager } = await org();
    const phone = randomPhone();
    const spaced = `+91 ${phone.slice(0, 5)} ${phone.slice(5)}`;
    const res = await importCsv(
      managerCookie,
      [HEADER, `Deepa,${spaced},Naukri`, `Deepa,${phone},Indeed`].join('\n'),
    );
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const body = res.body as Imported;
    expect(body.imported).toBe(1);
    expect(body.rejected).toHaveLength(1);
    expect(body.rejected[0]).toMatchObject({
      row: 3,
      phone,
      code: 'PHONE_TAKEN',
    });
    expect(body.rejected[0].reason).toContain('row 2');
    const stored = await prisma.lead.findMany({ where: { phone } });
    expect(stored).toHaveLength(1);
    expect(stored[0]).toMatchObject({ source: 'NAUKRI', ownerId: manager.id });
  });

  it('treats a phone on an archived lead as taken', async () => {
    const { boss, bossCookie } = await org();
    const phone = randomPhone();
    await prisma.lead.create({
      data: {
        name: 'Deepa',
        phone,
        source: 'NAUKRI',
        ownerId: boss.id,
        archivedAt: new Date(),
      },
    });
    const res = await importCsv(bossCookie, `${HEADER}\nDeepa,${phone},Naukri`);
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ imported: 0 });
    expect((res.body as Imported).rejected[0].reason).toBe(LEAD_PHONE_TAKEN);
  });

  it('refuses a file without a required column (400)', async () => {
    const { bossCookie } = await org();
    const res = await importCsv(bossCookie, 'name,phone\nDeepa,9876543210');
    expect(res.status).toBe(400);
    expect(res.body.message).toContain('source');
  });

  it('refuses a file with no rows, binary content and a missing file (400)', async () => {
    const { bossCookie } = await org();
    expect((await importCsv(bossCookie, `${HEADER}\n`)).status).toBe(400);
    const xlsx = Buffer.concat([
      Buffer.from([0x50, 0x4b, 0x03, 0x04, 0x14, 0x00]),
      Buffer.from('[Content_Types].xml'),
    ]);
    const binary = await importCsv(bossCookie, xlsx, 'leads.xlsx');
    expect(binary.status).toBe(400);
    expect(binary.body.message).toContain('not a CSV text file');
    const none = await request(app.getHttpServer())
      .post('/api/v1/leads/import')
      .set('Cookie', bossCookie)
      .set('X-Requested-With', 'fetch');
    expect(none.status).toBe(400);
  });

  it('refuses more than 500 rows and a file over 1 MB (400)', async () => {
    const { bossCookie } = await org();
    const many = [HEADER]
      .concat(Array.from({ length: 501 }, () => 'Deepa,1,Naukri'))
      .join('\n');
    const tooMany = await importCsv(bossCookie, many);
    expect(tooMany.status).toBe(400);
    expect(tooMany.body.message).toBe('Import at most 500 leads at a time.');
    const big = await importCsv(
      bossCookie,
      `${HEADER}\n${'x'.repeat(LEAD_IMPORT_MAX_BYTES + 1)}`,
    );
    expect(big.status).toBe(400);
    expect(big.body.message).toBe('The CSV file must be 1 MB or smaller.');
  });

  it('is closed to a Recruiter and Accounts (403) and needs a session (401)', async () => {
    const { recCookie, accountsCookie } = await org();
    const phone = randomPhone();
    for (const cookie of [recCookie, accountsCookie]) {
      const res = await importCsv(cookie, `${HEADER}\nDeepa,${phone},Naukri`);
      expect(res.status).toBe(403);
    }
    expect(await prisma.lead.count({ where: { phone } })).toBe(0);
    const anonymous = await request(app.getHttpServer())
      .post('/api/v1/leads/import')
      .set('X-Requested-With', 'fetch')
      .attach('file', Buffer.from(HEADER), 'leads.csv');
    expect(anonymous.status).toBe(401);
  });
});
