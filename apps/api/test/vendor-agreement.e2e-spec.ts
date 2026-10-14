import { randomInt, randomUUID } from 'node:crypto';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { INestApplication } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { ROLES, type Role } from '@fa/shared';
import request from 'supertest';
import { AppModule } from './../src/app.module.js';
import { configureApp } from './../src/app.setup.js';
import { hashPassword } from './../src/auth/password.js';
import { AGREEMENT_MAX_BYTES } from './../src/vendors/agreement-file.js';
import { PrismaService } from './../src/prisma/prisma.service.js';

const PASSWORD = 'correct-horse-battery';

type TestUser = { id: string; email: string; role: Role };

const PDF = Buffer.from('%PDF-1.7\nDeepa signed agreement\n%%EOF\n');
const DOCX = Buffer.concat([
  Buffer.from([0x50, 0x4b, 0x03, 0x04]),
  Buffer.from('Deepa docx body'),
]);

function randomPhone(): string {
  return `7${String(randomInt(0, 1_000_000_000)).padStart(9, '0')}`;
}

/** Collects a binary response body into a Buffer (supertest only parses text and JSON). */
function binary(
  res: request.Response,
  done: (err: Error | null, body: Buffer) => void,
) {
  const chunks: Buffer[] = [];
  res.on('data', (chunk: Buffer) => chunks.push(chunk));
  res.on('end', () => done(null, Buffer.concat(chunks)));
}

// T-704 (D-048): the vendor's signed agreement (a PDF, resume file rules) and replacement period.
describe('Vendor agreement (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let uploadDir: string;
  const previousUploadDir = process.env.UPLOAD_DIR;
  const userIds: string[] = [];
  const vendorIds: string[] = [];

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

  function upload(cookie: string, id: string, data: Buffer, filename: string) {
    return http()
      .put(`/api/v1/vendors/${id}/agreement`)
      .set('Cookie', cookie)
      .set('X-Requested-With', 'fetch')
      .attach('file', data, filename);
  }

  function download(cookie: string, id: string) {
    return http()
      .get(`/api/v1/vendors/${id}/agreement`)
      .set('Cookie', cookie)
      .buffer(true)
      .parse(binary);
  }

  async function addVendor(cookie: string, body: object = {}) {
    const res = await http()
      .post('/api/v1/vendors')
      .set('Cookie', cookie)
      .set('X-Requested-With', 'fetch')
      .send({
        name: `Deepa Staffing ${randomUUID().slice(0, 8)}`,
        city: 'Pune',
        contactName: 'Deepa',
        contactPhone: randomPhone(),
        ...body,
      });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    vendorIds.push(res.body.id as string);
    return res.body as {
      id: string;
      replacementDays: number | null;
      agreement: { fileName: string; sizeBytes: number } | null;
    };
  }

  /** Owner, a Manager (who manages the vendor), another Manager, Accounts, a TL and a Recruiter. */
  async function org() {
    const boss = await createDeepa('BOSS');
    const manager = await createDeepa('MANAGER', boss.id);
    const other = await createDeepa('MANAGER', boss.id);
    const accounts = await createDeepa('ACCOUNTS', manager.id);
    const tl = await createDeepa('TL', manager.id);
    const rec = await createDeepa('RECRUITER', tl.id);
    const cookies = {
      boss: await sessionFor(boss),
      manager: await sessionFor(manager),
      other: await sessionFor(other),
      accounts: await sessionFor(accounts),
      tl: await sessionFor(tl),
      rec: await sessionFor(rec),
    };
    const vendor = await addVendor(cookies.manager);
    return { ...cookies, vendor };
  }

  const storedFiles = () => readdir(uploadDir).catch(() => [] as string[]);

  beforeAll(async () => {
    uploadDir = await mkdtemp(join(tmpdir(), 'fa-t704-uploads-'));
    process.env.UPLOAD_DIR = uploadDir;
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleFixture.createNestApplication();
    configureApp(app);
    // Listening once keeps the server up when the API answers before it has read the whole
    // upload (a refused upload); bound to 127.0.0.1 (T-025).
    await app.listen(0, '127.0.0.1');
    prisma = app.get(PrismaService);
  });

  afterAll(async () => {
    await prisma.vendorUser.deleteMany({
      where: { vendorId: { in: vendorIds } },
    });
    await prisma.vendor.deleteMany({ where: { id: { in: vendorIds } } });
    for (const role of [...ROLES].reverse()) {
      await prisma.user.deleteMany({
        where: { id: { in: userIds }, role, reportsToId: { not: null } },
      });
    }
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await app.close();
    await rm(uploadDir, { recursive: true, force: true });
    if (previousUploadDir === undefined) delete process.env.UPLOAD_DIR;
    else process.env.UPLOAD_DIR = previousUploadDir;
  });

  it('the vendor starts with no agreement; the download is 404', async () => {
    const { manager, vendor } = await org();
    expect(vendor.agreement).toBeNull();
    const res = await download(manager, vendor.id).expect(404);
    expect(res.body).toBeDefined();
  });

  it('a Manager uploads a PDF for their vendor and Owner, Manager and Accounts download the same bytes', async () => {
    const { boss, manager, accounts, vendor } = await org();
    const res = await upload(
      manager,
      vendor.id,
      PDF,
      'Deepa agreement.pdf',
    ).expect(200);
    expect(res.body).toEqual({
      fileName: 'Deepa agreement.pdf',
      mimeType: 'application/pdf',
      sizeBytes: PDF.length,
      uploadedAt: expect.any(String),
    });
    const row = await prisma.vendor.findUniqueOrThrow({
      where: { id: vendor.id },
      select: { agreementKey: true },
    });
    expect(row.agreementKey).toMatch(/^[0-9a-f-]{36}\.pdf$/);
    expect(await storedFiles()).toContain(row.agreementKey);

    for (const cookie of [boss, manager, accounts]) {
      const file = await download(cookie, vendor.id).expect(200);
      expect(file.headers['content-type']).toBe('application/pdf');
      expect(file.headers['content-disposition']).toBe(
        'attachment; filename="Deepa agreement.pdf"; filename*=UTF-8\'\'Deepa%20agreement.pdf',
      );
      expect(Buffer.compare(file.body as Buffer, PDF)).toBe(0);
    }

    // The vendor response now shows the file (never its key).
    const shown = await http()
      .get(`/api/v1/vendors/${vendor.id}`)
      .set('Cookie', boss)
      .expect(200);
    expect(shown.body.agreement).toEqual({
      fileName: 'Deepa agreement.pdf',
      mimeType: 'application/pdf',
      sizeBytes: PDF.length,
      uploadedAt: expect.any(String),
    });
    expect(JSON.stringify(shown.body)).not.toContain('agreementKey');
  });

  it('the Owner may upload for any vendor; a new upload replaces the file and deletes the old one', async () => {
    const { boss, vendor } = await org();
    await upload(boss, vendor.id, PDF, 'First.pdf').expect(200);
    const first = await prisma.vendor.findUniqueOrThrow({
      where: { id: vendor.id },
      select: { agreementKey: true },
    });
    const second = Buffer.from('%PDF-1.4\nsecond version\n%%EOF\n');
    await upload(boss, vendor.id, second, 'Second.pdf').expect(200);
    const row = await prisma.vendor.findUniqueOrThrow({
      where: { id: vendor.id },
      select: { agreementKey: true, agreementFileName: true },
    });
    const files = await storedFiles();
    expect(files).toContain(row.agreementKey);
    expect(files).not.toContain(first.agreementKey);
    expect(row.agreementFileName).toBe('Second.pdf');
    const file = await download(boss, vendor.id).expect(200);
    expect(Buffer.compare(file.body as Buffer, second)).toBe(0);
  });

  it('another Manager gets 404 on both routes; TL and Recruiter 403; Accounts may not upload (403)', async () => {
    const { manager, other, accounts, tl, rec, vendor } = await org();
    await upload(manager, vendor.id, PDF, 'Deepa.pdf').expect(200);
    await upload(other, vendor.id, PDF, 'Deepa.pdf').expect(404);
    await download(other, vendor.id).expect(404);
    for (const cookie of [tl, rec]) {
      await upload(cookie, vendor.id, PDF, 'Deepa.pdf').expect(403);
      await download(cookie, vendor.id).expect(403);
    }
    await upload(accounts, vendor.id, PDF, 'Deepa.pdf').expect(403);
  });

  it('needs a staff session: none is 401, and a vendor portal session is 401 too', async () => {
    const { manager, vendor } = await org();
    await upload(manager, vendor.id, PDF, 'Deepa.pdf').expect(200);
    await http().get(`/api/v1/vendors/${vendor.id}/agreement`).expect(401);
    await http()
      .put(`/api/v1/vendors/${vendor.id}/agreement`)
      .set('X-Requested-With', 'fetch')
      .attach('file', PDF, 'Deepa.pdf')
      .expect(401);

    const email = `deepa.vendor.${randomUUID().slice(0, 8)}@agency.test`;
    await http()
      .post(`/api/v1/vendors/${vendor.id}/login`)
      .set('Cookie', manager)
      .set('X-Requested-With', 'fetch')
      .send({ email, password: PASSWORD })
      .expect(201);
    const login = await http()
      .post('/api/v1/vendor-portal/auth/login')
      .set('X-Requested-With', 'fetch')
      .send({ email, password: PASSWORD })
      .expect(200);
    const header = login.headers['set-cookie'] as unknown as string[];
    const vendorCookie = header
      .find((c) => c.startsWith('fa_vendor_session='))!
      .split(';')[0];
    await download(vendorCookie, vendor.id).expect(401);
    await upload(vendorCookie, vendor.id, PDF, 'Deepa.pdf').expect(401);
  });

  it.each([
    ['a text file', Buffer.from('Deepa'), 'Deepa.txt'],
    ['a .pdf name with other bytes', Buffer.from('<html>Deepa'), 'Deepa.pdf'],
    ['a DOCX (allowed for resumes, not here)', DOCX, 'Deepa.docx'],
  ])('refuses %s (400) and keeps no file', async (_case, data, filename) => {
    const { manager, vendor } = await org();
    const before = await storedFiles();
    const res = await upload(manager, vendor.id, data, filename).expect(400);
    expect(res.body.message).toBe('The agreement must be a PDF file.');
    expect(await storedFiles()).toEqual(before);
  });

  it('refuses a file over 2 MB and accepts exactly 2 MB', async () => {
    const { manager, vendor } = await org();
    const big = Buffer.concat([PDF, Buffer.alloc(AGREEMENT_MAX_BYTES)]);
    const before = await storedFiles();
    const res = await upload(manager, vendor.id, big, 'Deepa.pdf').expect(400);
    expect(res.body.message).toBe('The agreement must be 2 MB or smaller.');
    expect(await storedFiles()).toEqual(before);
    const exact = Buffer.concat([
      PDF,
      Buffer.alloc(AGREEMENT_MAX_BYTES - PDF.length),
    ]);
    await upload(manager, vendor.id, exact, 'Deepa.pdf').expect(200);
  });

  it('refuses a request without a file, or with the file in another field (400)', async () => {
    const { manager, vendor } = await org();
    const none = await http()
      .put(`/api/v1/vendors/${vendor.id}/agreement`)
      .set('Cookie', manager)
      .set('X-Requested-With', 'fetch')
      .expect(400);
    expect(none.body.message).toBe('Choose the signed agreement to upload.');
    const wrong = await http()
      .put(`/api/v1/vendors/${vendor.id}/agreement`)
      .set('Cookie', manager)
      .set('X-Requested-With', 'fetch')
      .attach('agreement', PDF, 'Deepa.pdf')
      .expect(400);
    expect(wrong.body.message).toBe(
      'Send one agreement file in the "file" field.',
    );
  });

  it('an archived vendor takes no upload (404) but its agreement still downloads', async () => {
    const { boss, manager, vendor } = await org();
    await upload(manager, vendor.id, PDF, 'Deepa.pdf').expect(200);
    await http()
      .post(`/api/v1/vendors/${vendor.id}/archive`)
      .set('Cookie', manager)
      .set('X-Requested-With', 'fetch')
      .expect(200);
    await upload(boss, vendor.id, PDF, 'Again.pdf').expect(404);
    const file = await download(boss, vendor.id).expect(200);
    expect(Buffer.compare(file.body as Buffer, PDF)).toBe(0);
  });

  it('answers 404 when the stored file has gone missing, without a 500', async () => {
    const { manager, vendor } = await org();
    await upload(manager, vendor.id, PDF, 'Deepa.pdf').expect(200);
    const row = await prisma.vendor.findUniqueOrThrow({
      where: { id: vendor.id },
      select: { agreementKey: true },
    });
    await rm(join(uploadDir, row.agreementKey!));
    await download(manager, vendor.id).expect(404);
  });

  describe('replacement period', () => {
    it('is set on create and edit, cleared with null, and starts empty', async () => {
      const { manager, vendor } = await org();
      expect(vendor.replacementDays).toBeNull();
      const created = await addVendor(manager, { replacementDays: 90 });
      expect(created.replacementDays).toBe(90);
      const patch = (body: object) =>
        http()
          .patch(`/api/v1/vendors/${created.id}`)
          .set('Cookie', manager)
          .set('X-Requested-With', 'fetch')
          .send(body);
      expect(
        (await patch({ replacementDays: 0 }).expect(200)).body,
      ).toMatchObject({ replacementDays: 0 });
      expect(
        (await patch({ replacementDays: 3650 }).expect(200)).body,
      ).toMatchObject({ replacementDays: 3650 });
      // Leaving it out changes nothing; null clears it.
      expect((await patch({ city: 'Pune' }).expect(200)).body).toMatchObject({
        replacementDays: 3650,
      });
      expect(
        (await patch({ replacementDays: null }).expect(200)).body,
      ).toMatchObject({ replacementDays: null });
    });

    it.each([-1, 3651, 1.5, 'ninety'])('refuses %s (400)', async (value) => {
      const { manager, vendor } = await org();
      const res = await http()
        .patch(`/api/v1/vendors/${vendor.id}`)
        .set('Cookie', manager)
        .set('X-Requested-With', 'fetch')
        .send({ replacementDays: value })
        .expect(400);
      expect(res.body.fields.replacementDays.length).toBeGreaterThan(0);
    });

    it('the database holds the same limits and the agreement columns together', async () => {
      const { vendor } = await org();
      await expect(
        prisma.$executeRaw`UPDATE "vendors" SET "replacementDays" = -1 WHERE "id" = ${vendor.id}`,
      ).rejects.toThrow();
      await expect(
        prisma.$executeRaw`UPDATE "vendors" SET "agreementKey" = 'x.pdf' WHERE "id" = ${vendor.id}`,
      ).rejects.toThrow();
    });
  });
});
