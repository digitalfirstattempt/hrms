import { BOOTSTRAP_AGENCY_ID } from './../src/common/agency.js';
import { randomUUID } from 'node:crypto';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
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

const PDF = Buffer.from('%PDF-1.7\nDeepa GST certificate\n%%EOF\n');
const PNG = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  Buffer.from('Deepa png body'),
]);
const JPG = Buffer.concat([
  Buffer.from([0xff, 0xd8, 0xff, 0xe0]),
  Buffer.from('Deepa jpg body'),
]);
const DOCX = Buffer.concat([
  Buffer.from([0x50, 0x4b, 0x03, 0x04]),
  Buffer.from('Deepa docx body'),
]);

function binary(
  res: request.Response,
  done: (err: Error | null, body: Buffer) => void,
) {
  const chunks: Buffer[] = [];
  res.on('data', (chunk: Buffer) => chunks.push(chunk));
  res.on('end', () => done(null, Buffer.concat(chunks)));
}

// T-1701 (D-2131): a client's GST certificate, a versioned PDF, JPG or PNG on the client record.
describe('Client GST certificates (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let uploadDir: string;
  const previousUploadDir = process.env.UPLOAD_DIR;

  const http = () => request(app.getHttpServer());
  const storedFiles = () => readdir(uploadDir).catch(() => [] as string[]);

  async function org() {
    const boss = await createDeepa('BOSS');
    const manager = await createDeepa('MANAGER', boss.id);
    const other = await createDeepa('MANAGER', boss.id);
    const tl = await createDeepa('TL', manager.id);
    const accounts = await createDeepa('ACCOUNTS', manager.id);
    const rec = await createDeepa('RECRUITER', tl.id);
    const client = await prisma.client.create({
      data: {
        agencyId: BOOTSTRAP_AGENCY_ID,
        name: `Deepa Textiles ${randomUUID().slice(0, 8)}`,
        managerId: manager.id,
        createdById: manager.id,
      },
      select: { id: true },
    });
    const c = async (u: TestUser) => sessionFor(u);
    return {
      clientId: client.id,
      boss: await c(boss),
      manager: await c(manager),
      other: await c(other),
      tl: await c(tl),
      accounts: await c(accounts),
      rec: await c(rec),
    };
  }

  const base = (clientId: string) =>
    `/api/v1/clients/${clientId}/gst-certificates`;

  const upload = (
    cookie: string,
    clientId: string,
    data: Buffer,
    filename: string,
  ) =>
    http()
      .post(base(clientId))
      .set('Cookie', cookie)
      .set('X-Requested-With', 'fetch')
      .attach('file', data, filename);

  const download = (cookie: string, clientId: string, v: number | string) =>
    http()
      .get(`${base(clientId)}/${v}/file`)
      .set('Cookie', cookie)
      .buffer(true)
      .parse(binary);

  const list = (cookie: string, clientId: string, query = '') =>
    http()
      .get(`${base(clientId)}${query}`)
      .set('Cookie', cookie);

  beforeAll(async () => {
    uploadDir = await mkdtemp(join(tmpdir(), 'fa-t1701-uploads-'));
    process.env.UPLOAD_DIR = uploadDir;
    ({ app, prisma } = await bootApp());
  });

  afterAll(async () => {
    const owned = {
      OR: [{ managerId: { in: userIds } }, { createdById: { in: userIds } }],
    };
    await prisma.clientGstCertificate.deleteMany({ where: { client: owned } });
    await prisma.client.deleteMany({ where: owned });
    for (const role of [...ROLES].reverse()) {
      await prisma.user.deleteMany({
        where: { id: { in: userIds }, role, reportsToId: { not: null } },
      });
    }
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await app.close();
    if (previousUploadDir === undefined) delete process.env.UPLOAD_DIR;
    else process.env.UPLOAD_DIR = previousUploadDir;
    await rm(uploadDir, { recursive: true, force: true });
  });

  it('the Owner and Manager upload versions; every reader lists and downloads any version', async () => {
    const o = await org();
    const v1 = await upload(o.boss, o.clientId, PDF, 'gst cert.pdf');
    expect(v1.status, JSON.stringify(v1.body)).toBe(201);
    expect(v1.body).toMatchObject({
      version: 1,
      fileName: 'gst cert.pdf',
      mimeType: 'application/pdf',
      sizeBytes: PDF.length,
    });
    expect(v1.body).not.toHaveProperty('fileKey');
    const v2 = await upload(o.manager, o.clientId, PNG, 'gst.png');
    expect(v2.body).toMatchObject({ version: 2, mimeType: 'image/png' });
    const v3 = await upload(o.manager, o.clientId, JPG, 'gst.jpeg');
    expect(v3.body).toMatchObject({
      version: 3,
      mimeType: 'image/jpeg',
      fileName: 'gst.jpeg',
    });

    for (const reader of [o.boss, o.manager, o.tl, o.accounts]) {
      const listed = await list(reader, o.clientId);
      expect(listed.status).toBe(200);
      expect(
        listed.body.items.map((v: { version: number }) => v.version),
      ).toEqual([3, 2, 1]);
    }
    const paged = await list(o.manager, o.clientId, '?pageSize=1&page=2');
    expect(paged.body).toMatchObject({ total: 3, items: [{ version: 2 }] });

    const first = await download(o.accounts, o.clientId, 1);
    expect(first.status).toBe(200);
    expect(first.headers['content-type']).toContain('application/pdf');
    expect((first.body as Buffer).equals(PDF)).toBe(true);
    const png = await download(o.tl, o.clientId, 2);
    expect((png.body as Buffer).equals(PNG)).toBe(true);
    expect((await download(o.manager, o.clientId, 4)).status).toBe(404);
    expect((await download(o.manager, o.clientId, 0)).status).toBe(404);
    // A number no Int column can hold has no row.
    expect((await download(o.manager, o.clientId, 99999999999)).status).toBe(
      404,
    );
  });

  it('a Recruiter, another Manager, a TL or Accounts upload nothing; a Recruiter and another Manager read nothing', async () => {
    const o = await org();
    await upload(o.manager, o.clientId, PDF, 'gst.pdf');
    for (const cookie of [o.rec, o.tl, o.accounts]) {
      expect((await upload(cookie, o.clientId, PNG, 'x.png')).status).toBe(
        403,
      );
    }
    expect((await upload(o.other, o.clientId, PNG, 'x.png')).status).toBe(404);
    expect((await list(o.rec, o.clientId)).status).toBe(403);
    expect((await download(o.rec, o.clientId, 1)).status).toBe(403);
    expect((await list(o.other, o.clientId)).status).toBe(404);
    expect((await download(o.other, o.clientId, 1)).status).toBe(404);
  });

  it('refuses a wrong type, an empty file or no file, and leaves nothing stored', async () => {
    const o = await org();
    const before = (await storedFiles()).length;
    const docx = await upload(o.manager, o.clientId, DOCX, 'gst.docx');
    expect(docx.status).toBe(400);
    expect(docx.body.message).toBe(
      'The GST certificate must be a PDF, JPG or PNG file.',
    );
    // A PDF name over PNG bytes is refused: the type comes from the bytes too.
    expect((await upload(o.manager, o.clientId, PNG, 'gst.pdf')).status).toBe(
      400,
    );
    expect(
      (await upload(o.manager, o.clientId, Buffer.alloc(0), 'gst.pdf')).status,
    ).toBe(400);
    expect(
      (
        await http()
          .post(base(o.clientId))
          .set('Cookie', o.manager)
          .set('X-Requested-With', 'fetch')
      ).status,
    ).toBe(400);
    expect(await storedFiles()).toHaveLength(before);
  });

  it('refuses an upload to an archived client but still reads and downloads', async () => {
    const o = await org();
    await upload(o.manager, o.clientId, PDF, 'gst.pdf');
    await prisma.client.update({
      where: { id: o.clientId },
      data: { archivedAt: new Date() },
    });
    expect((await upload(o.manager, o.clientId, PNG, 'x.png')).status).toBe(
      404,
    );
    expect((await list(o.manager, o.clientId)).status).toBe(200);
    expect((await download(o.manager, o.clientId, 1)).status).toBe(200);
  });

  it('numbers two parallel uploads 1 and 2', async () => {
    const o = await org();
    const [a, b] = await Promise.all([
      upload(o.manager, o.clientId, PDF, 'a.pdf'),
      upload(o.boss, o.clientId, PNG, 'b.png'),
    ]);
    expect([a.status, b.status]).toEqual([201, 201]);
    expect([a.body.version, b.body.version].sort()).toEqual([1, 2]);
  });
});
