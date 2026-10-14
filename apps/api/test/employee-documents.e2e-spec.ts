import { randomUUID } from 'node:crypto';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { INestApplication } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import {
  canManageEmployeeDocuments,
  EMPLOYEE_DOCUMENT_MAX_BYTES,
  ROLES,
  type Role,
} from '@fa/shared';
import request from 'supertest';
import { AppModule } from './../src/app.module.js';
import { configureApp } from './../src/app.setup.js';
import { hashPassword } from './../src/auth/password.js';
import { PrismaService } from './../src/prisma/prisma.service.js';

const PASSWORD = 'correct-horse-battery';

type TestUser = { id: string; email: string; role: Role };

const PDF = Buffer.from('%PDF-1.7\nDeepa document\n%%EOF\n');
const PNG = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  Buffer.from('Deepa png body'),
]);
const JPEG = Buffer.concat([
  Buffer.from([0xff, 0xd8, 0xff, 0xe0]),
  Buffer.from('Deepa jpeg body'),
]);

/** Collects a binary response body into a Buffer (supertest only parses text and JSON). */
function binary(
  res: request.Response,
  done: (err: Error | null, body: Buffer) => void,
) {
  const chunks: Buffer[] = [];
  res.on('data', (chunk: Buffer) => chunks.push(chunk));
  res.on('end', () => done(null, Buffer.concat(chunks)));
}

// T-408 (D-056): employee documents. The Owner and Accounts upload, list, download and archive the
// documents of any employee; an employee reads (list, download) their own; Manager, TL and Recruiter
// get 403 on another person's. Archive hides and keeps the file. Files go through FileStorageService (D-023).
describe('Employee documents (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let uploadDir: string;
  const previousUploadDir = process.env.UPLOAD_DIR;
  const userIds: string[] = [];

  let boss: TestUser;
  let manager: TestUser;
  let tl: TestUser;
  let recruiter: TestUser;
  let otherRecruiter: TestUser;
  let accounts: TestUser;
  let cookies: Record<string, string>;
  const byRole = (role: Role) =>
    ({
      BOSS: boss,
      MANAGER: manager,
      TL: tl,
      RECRUITER: recruiter,
      ACCOUNTS: accounts,
    })[role];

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

  const http = () => request(app.getHttpServer());
  const url = (employeeId: string, tail = '') =>
    `/api/v1/employees/${employeeId}/documents${tail}`;

  function upload(
    cookie: string,
    employeeId: string,
    data: Buffer,
    filename: string,
  ) {
    return http()
      .post(url(employeeId))
      .set('Cookie', cookie)
      .set('X-Requested-With', 'fetch')
      .attach('file', data, filename);
  }

  const list = (cookie: string, employeeId: string, query = '') =>
    http()
      .get(url(employeeId) + query)
      .set('Cookie', cookie);

  const download = (cookie: string, employeeId: string, documentId: string) =>
    http()
      .get(url(employeeId, `/${documentId}`))
      .set('Cookie', cookie)
      .buffer(true)
      .parse(binary);

  const archive = (cookie: string, employeeId: string, documentId: string) =>
    http()
      .post(url(employeeId, `/${documentId}/archive`))
      .set('Cookie', cookie)
      .set('X-Requested-With', 'fetch');

  /** A document uploaded by the Owner, returned as its id. */
  async function ownerUploads(employeeId: string, name = 'Deepa.pdf') {
    const res = await upload(cookies.BOSS, employeeId, PDF, name).expect(201);
    return (res.body as { id: string }).id;
  }

  const storedFiles = () => readdir(uploadDir).catch(() => [] as string[]);

  beforeAll(async () => {
    uploadDir = await mkdtemp(join(tmpdir(), 'fa-t408-uploads-'));
    process.env.UPLOAD_DIR = uploadDir;
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleFixture.createNestApplication();
    configureApp(app);
    // Listening once keeps the server up when the API answers before it has read the whole
    // upload (a refused upload). Bound to 127.0.0.1 (T-025).
    await app.listen(0, '127.0.0.1');
    prisma = app.get(PrismaService);

    boss = await createDeepa('BOSS');
    manager = await createDeepa('MANAGER', boss.id);
    tl = await createDeepa('TL', manager.id);
    recruiter = await createDeepa('RECRUITER', tl.id);
    otherRecruiter = await createDeepa('RECRUITER', tl.id);
    accounts = await createDeepa('ACCOUNTS', manager.id);
    cookies = {
      BOSS: await sessionFor(boss),
      MANAGER: await sessionFor(manager),
      TL: await sessionFor(tl),
      RECRUITER: await sessionFor(recruiter),
      ACCOUNTS: await sessionFor(accounts),
    };
  });

  afterAll(async () => {
    await prisma.employeeDocument.deleteMany({
      where: { employeeId: { in: userIds } },
    });
    // Lowest rung first: reportsToId restricts deletes.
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

  it('the Owner uploads a PDF (201) and it downloads again as the same bytes', async () => {
    const res = await upload(
      cookies.BOSS,
      recruiter.id,
      PDF,
      'Deepa résumé.pdf',
    ).expect(201);
    expect(res.body).toEqual({
      id: expect.any(String),
      fileName: 'Deepa résumé.pdf',
      mimeType: 'application/pdf',
      sizeBytes: PDF.length,
      uploadedAt: expect.any(String),
      uploadedBy: { id: boss.id, name: 'Deepa' },
    });
    // The storage key never reaches the client.
    expect(res.body).not.toHaveProperty('key');

    const row = await prisma.employeeDocument.findUniqueOrThrow({
      where: { id: res.body.id },
    });
    expect(row.key).toMatch(/^[0-9a-f-]{36}\.pdf$/);
    expect(row.uploadedById).toBe(boss.id);
    expect(row.employeeId).toBe(recruiter.id);
    expect(await storedFiles()).toContain(row.key);

    const file = await download(cookies.BOSS, recruiter.id, res.body.id).expect(
      200,
    );
    expect(file.headers['content-type']).toBe('application/pdf');
    expect(file.headers['content-disposition']).toBe(
      `attachment; filename="Deepa r_sum_.pdf"; filename*=UTF-8''Deepa%20r%C3%A9sum%C3%A9.pdf`,
    );
    expect(Buffer.compare(file.body as Buffer, PDF)).toBe(0);
  });

  it('Accounts uploads a PNG and a JPG; the type comes from the bytes', async () => {
    const png = await upload(
      cookies.ACCOUNTS,
      recruiter.id,
      PNG,
      'id.PNG',
    ).expect(201);
    expect(png.body.mimeType).toBe('image/png');
    expect(png.body.uploadedBy.id).toBe(accounts.id);
    const jpg = await upload(
      cookies.ACCOUNTS,
      recruiter.id,
      JPEG,
      'photo.jpeg',
    ).expect(201);
    expect(jpg.body.mimeType).toBe('image/jpeg');
    expect(jpg.body.fileName).toBe('photo.jpeg');
    const row = await prisma.employeeDocument.findUniqueOrThrow({
      where: { id: jpg.body.id },
    });
    expect(row.key).toMatch(/\.jpg$/);
    const file = await download(
      cookies.ACCOUNTS,
      recruiter.id,
      jpg.body.id,
    ).expect(200);
    expect(file.headers['content-type']).toBe('image/jpeg');
    expect(Buffer.compare(file.body as Buffer, JPEG)).toBe(0);
  });

  // The role matrix: every role against another person's documents and against their own.
  describe.each([...ROLES])('as %s', (role) => {
    const manages = canManageEmployeeDocuments(role);

    it(`${manages ? 'uploads, lists, downloads and archives' : 'is refused (403) on'} another person's documents`, async () => {
      const cookie = cookies[role];
      const target = otherRecruiter; // not the caller, not in anyone's "own"
      const docId = await ownerUploads(target.id);
      const files = Object.keys(await storedFilesMap());

      const listed = await list(cookie, target.id);
      const downloaded = await download(cookie, target.id, docId);
      const uploaded = await upload(cookie, target.id, PDF, 'mine.pdf');
      const archived = await archive(cookie, target.id, docId);

      if (manages) {
        expect(listed.status).toBe(200);
        expect(listed.body.items.map((d: { id: string }) => d.id)).toContain(
          docId,
        );
        expect(downloaded.status).toBe(200);
        expect(Buffer.compare(downloaded.body as Buffer, PDF)).toBe(0);
        expect(uploaded.status).toBe(201);
        expect(archived.status).toBe(204);
      } else {
        expect(listed.status).toBe(403);
        expect(downloaded.status).toBe(403);
        expect(uploaded.status).toBe(403);
        expect(archived.status).toBe(403);
        // Nothing was written or hidden.
        expect(Object.keys(await storedFilesMap())).toEqual(files);
        const row = await prisma.employeeDocument.findUniqueOrThrow({
          where: { id: docId },
        });
        expect(row.archivedAt).toBeNull();
      }
    });

    it('reads its own documents; only the Owner and Accounts may change them', async () => {
      const cookie = cookies[role];
      const me = byRole(role);
      const docId = await ownerUploads(me.id);

      const listed = await list(cookie, me.id).expect(200);
      expect(listed.body.items.map((d: { id: string }) => d.id)).toContain(
        docId,
      );
      const downloaded = await download(cookie, me.id, docId).expect(200);
      expect(Buffer.compare(downloaded.body as Buffer, PDF)).toBe(0);

      const uploaded = await upload(cookie, me.id, PDF, 'self.pdf');
      const archived = await archive(cookie, me.id, docId);
      expect(uploaded.status).toBe(manages ? 201 : 403);
      expect(archived.status).toBe(manages ? 204 : 403);
    });
  });

  async function storedFilesMap() {
    return Object.fromEntries((await storedFiles()).map((f) => [f, true]));
  }

  it("a recruiter cannot read another recruiter's documents (403, same team)", async () => {
    const docId = await ownerUploads(otherRecruiter.id);
    await list(cookies.RECRUITER, otherRecruiter.id).expect(403);
    await download(cookies.RECRUITER, otherRecruiter.id, docId).expect(403);
  });

  it('a caller without access learns nothing about who exists (403, not 404)', async () => {
    await list(cookies.MANAGER, randomUUID()).expect(403);
    await download(cookies.TL, randomUUID(), randomUUID()).expect(403);
  });

  it('an unknown person or document is 404 for the Owner and Accounts', async () => {
    await list(cookies.BOSS, randomUUID()).expect(404);
    await upload(cookies.ACCOUNTS, randomUUID(), PDF, 'x.pdf').expect(404);
    await download(cookies.BOSS, recruiter.id, randomUUID()).expect(404);
    await archive(cookies.ACCOUNTS, recruiter.id, randomUUID()).expect(404);
  });

  it("a document is only reachable through its own employee's path (404)", async () => {
    const docId = await ownerUploads(recruiter.id);
    await download(cookies.BOSS, otherRecruiter.id, docId).expect(404);
    await archive(cookies.BOSS, otherRecruiter.id, docId).expect(404);
    await download(cookies.BOSS, recruiter.id, docId).expect(200);
  });

  it('archive hides the document, keeps the file, and logs who and when', async () => {
    const docId = await ownerUploads(tl.id, 'to-archive.pdf');
    const before = await prisma.employeeDocument.findUniqueOrThrow({
      where: { id: docId },
    });
    expect(before.archivedAt).toBeNull();

    await archive(cookies.ACCOUNTS, tl.id, docId).expect(204);

    const row = await prisma.employeeDocument.findUniqueOrThrow({
      where: { id: docId },
    });
    expect(row.archivedAt).toBeInstanceOf(Date);
    expect(row.archivedById).toBe(accounts.id);
    expect(row.uploadedById).toBe(boss.id);
    // Archived, not deleted: the file stays on disk.
    expect(await storedFiles()).toContain(row.key);

    const listed = await list(cookies.BOSS, tl.id).expect(200);
    expect(listed.body.items.map((d: { id: string }) => d.id)).not.toContain(
      docId,
    );
    // The employee can no longer download it, and a second archive finds nothing.
    await download(cookies.TL, tl.id, docId).expect(404);
    await download(cookies.BOSS, tl.id, docId).expect(404);
    await archive(cookies.BOSS, tl.id, docId).expect(404);
  });

  it("an archived employee's documents stay with the Owner and Accounts", async () => {
    const gone = await createDeepa('RECRUITER', tl.id);
    const docId = await ownerUploads(gone.id);
    await prisma.user.update({
      where: { id: gone.id },
      data: { archivedAt: new Date() },
    });
    const listed = await list(cookies.ACCOUNTS, gone.id).expect(200);
    expect(listed.body.total).toBe(1);
    await download(cookies.BOSS, gone.id, docId).expect(200);
  });

  it('lists newest first, paginated on the server, with a file name search', async () => {
    const person = await createDeepa('RECRUITER', tl.id);
    for (const name of ['a-offer.pdf', 'b-id.pdf', 'c-offer.pdf']) {
      await ownerUploads(person.id, name);
    }
    const first = await list(cookies.BOSS, person.id, '?pageSize=2').expect(
      200,
    );
    expect(first.body).toMatchObject({ total: 3, page: 1, pageSize: 2 });
    expect(
      first.body.items.map((d: { fileName: string }) => d.fileName),
    ).toEqual(['c-offer.pdf', 'b-id.pdf']);
    const second = await list(
      cookies.BOSS,
      person.id,
      '?pageSize=2&page=2',
    ).expect(200);
    expect(
      second.body.items.map((d: { fileName: string }) => d.fileName),
    ).toEqual(['a-offer.pdf']);
    const found = await list(cookies.BOSS, person.id, '?q=OFFER').expect(200);
    expect(found.body.total).toBe(2);
    await list(cookies.BOSS, person.id, '?pageSize=1000').expect(400);
  });

  it('never trusts the client file name: a path in it is cut to a base name, the key is made by the API', async () => {
    const res = await upload(
      cookies.BOSS,
      recruiter.id,
      PDF,
      '../../etc/passwd\r\n.pdf',
    ).expect(201);
    expect(res.body.fileName).toBe('passwd.pdf');
    const row = await prisma.employeeDocument.findUniqueOrThrow({
      where: { id: res.body.id },
    });
    expect(row.key).toMatch(/^[0-9a-f-]{36}\.pdf$/);
    expect(row.key).not.toContain('passwd');
    const file = await download(cookies.BOSS, recruiter.id, res.body.id).expect(
      200,
    );
    expect(file.headers['content-disposition']).toMatch(
      /^attachment; filename="passwd\.pdf"/,
    );
  });

  it.each([
    [
      'a Word file',
      'Deepa.docx',
      Buffer.concat([Buffer.from([0x50, 0x4b, 0x03, 0x04]), Buffer.from('x')]),
    ],
    ['a PDF name with other bytes', 'Deepa.pdf', Buffer.from('<html>')],
    ['a PNG with JPEG bytes', 'Deepa.png', JPEG],
    ['an executable named .pdf.exe', 'Deepa.pdf.exe', PDF],
    ['an SVG', 'Deepa.svg', Buffer.from('<svg onload="alert(1)"/>')],
  ])('refuses %s (400)', async (_case, name, data) => {
    const before = await storedFiles();
    const res = await upload(cookies.BOSS, recruiter.id, data, name).expect(
      400,
    );
    expect(res.body.message).toBe(
      'The document must be a PDF, JPG or PNG file.',
    );
    expect(await storedFiles()).toEqual(before);
  });

  it('refuses an empty file, a file over 2 MB, a missing file and another field (400)', async () => {
    const before = await storedFiles();
    const empty = await upload(
      cookies.BOSS,
      recruiter.id,
      Buffer.alloc(0),
      'a.pdf',
    ).expect(400);
    expect(empty.body.message).toBe('The document is empty.');

    const big = Buffer.concat([
      Buffer.from('%PDF-'),
      Buffer.alloc(EMPLOYEE_DOCUMENT_MAX_BYTES),
    ]);
    const over = await upload(
      cookies.BOSS,
      recruiter.id,
      big,
      'big.pdf',
    ).expect(400);
    expect(over.body.message).toBe('The document must be 2 MB or smaller.');

    const none = await http()
      .post(url(recruiter.id))
      .set('Cookie', cookies.BOSS)
      .set('X-Requested-With', 'fetch')
      .expect(400);
    expect(none.body.message).toBeDefined();

    await http()
      .post(url(recruiter.id))
      .set('Cookie', cookies.BOSS)
      .set('X-Requested-With', 'fetch')
      .attach('document', PDF, 'a.pdf')
      .expect(400);
    expect(await storedFiles()).toEqual(before);
  });

  it('accepts a file of exactly 2 MB', async () => {
    const exact = Buffer.concat([
      Buffer.from('%PDF-'),
      Buffer.alloc(EMPLOYEE_DOCUMENT_MAX_BYTES - 5),
    ]);
    const res = await upload(
      cookies.BOSS,
      recruiter.id,
      exact,
      'exact.pdf',
    ).expect(201);
    expect(res.body.sizeBytes).toBe(EMPLOYEE_DOCUMENT_MAX_BYTES);
  });

  it('a download whose file is gone from disk is 404, not a crash', async () => {
    const docId = await ownerUploads(recruiter.id);
    const row = await prisma.employeeDocument.findUniqueOrThrow({
      where: { id: docId },
    });
    await rm(join(uploadDir, row.key));
    await download(cookies.BOSS, recruiter.id, docId).expect(404);
  });

  it('needs a session (401), X-Requested-With on writes (403) and UUID ids (400)', async () => {
    await http().get(url(recruiter.id)).expect(401);
    await http()
      .post(url(recruiter.id))
      .set('Cookie', cookies.BOSS)
      .attach('file', PDF, 'a.pdf')
      .expect(403);
    const docId = await ownerUploads(recruiter.id);
    await http()
      .post(url(recruiter.id, `/${docId}/archive`))
      .set('Cookie', cookies.BOSS)
      .expect(403);
    await list(cookies.BOSS, 'not-a-uuid').expect(400);
    await download(cookies.BOSS, recruiter.id, 'not-a-uuid').expect(400);
  });
});
