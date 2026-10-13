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
import { RESUME_MAX_BYTES } from './../src/candidates/resume-file.js';
import { PrismaService } from './../src/prisma/prisma.service.js';

const PASSWORD = 'correct-horse-battery';

/** A random Indian mobile number in its stored form (10 digits, D-025, CHECK candidates_phone_mobile). */
function randomPhone(): string {
  return `9${String(randomInt(0, 1_000_000_000)).padStart(9, '0')}`;
}

type TestUser = { id: string; email: string; role: Role };

const PDF = Buffer.from('%PDF-1.7\nDeepa resume\n%%EOF\n');
const DOCX = Buffer.concat([
  Buffer.from([0x50, 0x4b, 0x03, 0x04]),
  Buffer.from('Deepa docx body'),
]);
const DOCX_TYPE =
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document';

/** Collects a binary response body into a Buffer (supertest only parses text and JSON). */
function binary(
  res: request.Response,
  done: (err: Error | null, body: Buffer) => void,
) {
  const chunks: Buffer[] = [];
  res.on('data', (chunk: Buffer) => chunks.push(chunk));
  res.on('end', () => done(null, Buffer.concat(chunks)));
}

// T-301 (D-023): resume upload and download. There is no candidates CRUD API yet (T-302),
// so candidates are created through Prisma.
describe('Candidate resume (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let uploadDir: string;
  const previousUploadDir = process.env.UPLOAD_DIR;
  const userIds: string[] = [];
  const candidateIds: string[] = [];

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

  async function createCandidate(ownerId: string, archived = false) {
    const candidate = await prisma.candidate.create({
      data: {
        name: 'Deepa',
        phone: randomPhone(),
        ownerId,
        archivedAt: archived ? new Date() : null,
      },
      select: { id: true },
    });
    candidateIds.push(candidate.id);
    return candidate;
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

  function upload(
    cookie: string,
    candidateId: string,
    data: Buffer,
    filename: string,
  ) {
    return http()
      .put(`/api/v1/candidates/${candidateId}/resume`)
      .set('Cookie', cookie)
      .set('X-Requested-With', 'fetch')
      .attach('file', data, filename);
  }

  function download(cookie: string, candidateId: string) {
    return http()
      .get(`/api/v1/candidates/${candidateId}/resume`)
      .set('Cookie', cookie)
      .buffer(true)
      .parse(binary);
  }

  /** A TL with one recruiter, the recruiter's candidate, and an unrelated recruiter. */
  async function team() {
    const boss = await createDeepa('BOSS');
    const manager = await createDeepa('MANAGER', boss.id);
    const tl = await createDeepa('TL', manager.id);
    const rec = await createDeepa('RECRUITER', tl.id);
    const otherRec = await createDeepa('RECRUITER', tl.id);
    const candidate = await createCandidate(rec.id);
    return { boss, manager, tl, rec, otherRec, candidate };
  }

  const storedFiles = () => readdir(uploadDir).catch(() => [] as string[]);

  beforeAll(async () => {
    uploadDir = await mkdtemp(join(tmpdir(), 'fa-t301-uploads-'));
    process.env.UPLOAD_DIR = uploadDir;
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleFixture.createNestApplication();
    configureApp(app);
    // Listening once keeps the server up when the API answers before it has read the whole
    // upload (a refused upload); supertest otherwise closes it per request. Bound to
    // 127.0.0.1 so no other process on a shared port answers instead (T-025).
    await app.listen(0, '127.0.0.1');
    prisma = app.get(PrismaService);
  });

  afterAll(async () => {
    await prisma.candidate.deleteMany({ where: { id: { in: candidateIds } } });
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

  it('the owner uploads a PDF (200) and downloads the same bytes', async () => {
    const { rec, candidate } = await team();
    const cookie = await sessionFor(rec);

    const res = await upload(
      cookie,
      candidate.id,
      PDF,
      'Deepa résumé.pdf',
    ).expect(200);
    expect(res.body).toEqual({
      fileName: 'Deepa résumé.pdf',
      mimeType: 'application/pdf',
      sizeBytes: PDF.length,
      uploadedAt: expect.any(String),
    });

    const row = await prisma.candidate.findUniqueOrThrow({
      where: { id: candidate.id },
      select: { resumeKey: true, resumeSizeBytes: true },
    });
    expect(row.resumeKey).toMatch(/^[0-9a-f-]{36}\.pdf$/);
    expect(row.resumeSizeBytes).toBe(PDF.length);
    expect(await storedFiles()).toContain(row.resumeKey);

    const file = await download(cookie, candidate.id).expect(200);
    expect(file.headers['content-type']).toBe('application/pdf');
    expect(file.headers['content-disposition']).toBe(
      `attachment; filename="Deepa r_sum_.pdf"; filename*=UTF-8''Deepa%20r%C3%A9sum%C3%A9.pdf`,
    );
    expect(Buffer.compare(file.body as Buffer, PDF)).toBe(0);
  });

  it('a new upload replaces the resume and deletes the old file', async () => {
    const { rec, candidate } = await team();
    const cookie = await sessionFor(rec);
    await upload(cookie, candidate.id, PDF, 'Deepa.pdf').expect(200);
    const first = await prisma.candidate.findUniqueOrThrow({
      where: { id: candidate.id },
      select: { resumeKey: true },
    });

    const res = await upload(cookie, candidate.id, DOCX, 'Deepa.docx').expect(
      200,
    );
    expect(res.body).toMatchObject({
      fileName: 'Deepa.docx',
      mimeType: DOCX_TYPE,
    });
    const second = await prisma.candidate.findUniqueOrThrow({
      where: { id: candidate.id },
      select: { resumeKey: true },
    });
    const files = await storedFiles();
    expect(files).toContain(second.resumeKey);
    expect(files).not.toContain(first.resumeKey);

    const file = await download(cookie, candidate.id).expect(200);
    expect(file.headers['content-type']).toBe(DOCX_TYPE);
    expect(Buffer.compare(file.body as Buffer, DOCX)).toBe(0);
  });

  it('the TL of the owner may download, and the Owner may upload', async () => {
    const { boss, tl, candidate } = await team();
    await upload(await sessionFor(boss), candidate.id, PDF, 'Deepa.pdf').expect(
      200,
    );
    await download(await sessionFor(tl), candidate.id).expect(200);
  });

  it.each([
    ['a text file', Buffer.from('Deepa'), 'Deepa.txt'],
    ['a .pdf name with other bytes', Buffer.from('<html>Deepa'), 'Deepa.pdf'],
    ['a .docx name with PDF bytes', PDF, 'Deepa.docx'],
  ])('refuses %s (400) and keeps no file', async (_case, data, filename) => {
    const { rec, candidate } = await team();
    const before = await storedFiles();
    const res = await upload(
      await sessionFor(rec),
      candidate.id,
      data,
      filename,
    ).expect(400);
    expect(res.body.message).toBe(
      'The resume must be a PDF, DOC or DOCX file.',
    );
    expect(await storedFiles()).toEqual(before);
  });

  it('refuses a file over 2 MB (400)', async () => {
    const { rec, candidate } = await team();
    const big = Buffer.concat([PDF, Buffer.alloc(RESUME_MAX_BYTES)]);
    const before = await storedFiles();
    const res = await upload(
      await sessionFor(rec),
      candidate.id,
      big,
      'Deepa.pdf',
    ).expect(400);
    expect(res.body.message).toBe('The resume must be 2 MB or smaller.');
    expect(await storedFiles()).toEqual(before);
  });

  it('accepts a file of exactly 2 MB', async () => {
    const { rec, candidate } = await team();
    const exact = Buffer.concat([
      PDF,
      Buffer.alloc(RESUME_MAX_BYTES - PDF.length),
    ]);
    await upload(
      await sessionFor(rec),
      candidate.id,
      exact,
      'Deepa.pdf',
    ).expect(200);
  });

  it('refuses a request without a file (400)', async () => {
    const { rec, candidate } = await team();
    const cookie = await sessionFor(rec);
    const res = await http()
      .put(`/api/v1/candidates/${candidate.id}/resume`)
      .set('Cookie', cookie)
      .set('X-Requested-With', 'fetch')
      .field('note', 'Deepa')
      .expect(400);
    expect(res.body.message).toBe('Send one resume file in the "file" field.');

    const empty = await http()
      .put(`/api/v1/candidates/${candidate.id}/resume`)
      .set('Cookie', cookie)
      .set('X-Requested-With', 'fetch')
      .expect(400);
    expect(empty.body.message).toBe('Choose a resume file to upload.');
  });

  it('refuses a file in another field (400)', async () => {
    const { rec, candidate } = await team();
    const res = await http()
      .put(`/api/v1/candidates/${candidate.id}/resume`)
      .set('Cookie', await sessionFor(rec))
      .set('X-Requested-With', 'fetch')
      .attach('resume', PDF, 'Deepa.pdf')
      .expect(400);
    expect(res.body.message).toBe('Send one resume file in the "file" field.');
  });

  it('a recruiter outside the scope gets 404 on both routes', async () => {
    const { rec, otherRec, candidate } = await team();
    await upload(await sessionFor(rec), candidate.id, PDF, 'Deepa.pdf').expect(
      200,
    );
    const cookie = await sessionFor(otherRec);
    await upload(cookie, candidate.id, PDF, 'Deepa.pdf').expect(404);
    await download(cookie, candidate.id).expect(404);
  });

  it('Accounts has no access to candidates (403)', async () => {
    const { boss, candidate } = await team();
    const accounts = await createDeepa('ACCOUNTS', boss.id);
    const cookie = await sessionFor(accounts);
    await upload(cookie, candidate.id, PDF, 'Deepa.pdf').expect(403);
    await download(cookie, candidate.id).expect(403);
  });

  it('an archived candidate is not found (404)', async () => {
    const { rec } = await team();
    const archived = await createCandidate(rec.id, true);
    const cookie = await sessionFor(rec);
    await upload(cookie, archived.id, PDF, 'Deepa.pdf').expect(404);
    await download(cookie, archived.id).expect(404);
  });

  it('a candidate without a resume has nothing to download (404)', async () => {
    const { rec, candidate } = await team();
    const res = await download(await sessionFor(rec), candidate.id).expect(404);
    expect(JSON.parse((res.body as Buffer).toString()).message).toBe(
      'This candidate has no resume yet.',
    );
  });

  it('an upload without X-Requested-With is refused (403)', async () => {
    const { rec, candidate } = await team();
    await http()
      .put(`/api/v1/candidates/${candidate.id}/resume`)
      .set('Cookie', await sessionFor(rec))
      .attach('file', PDF, 'Deepa.pdf')
      .expect(403);
    const row = await prisma.candidate.findUniqueOrThrow({
      where: { id: candidate.id },
      select: { resumeKey: true },
    });
    expect(row.resumeKey).toBeNull();
  });

  it('needs a session (401) and a UUID id (400)', async () => {
    const { rec, candidate } = await team();
    await http().get(`/api/v1/candidates/${candidate.id}/resume`).expect(401);
    await download(await sessionFor(rec), 'not-a-uuid').expect(400);
  });
});
