import { BOOTSTRAP_AGENCY_ID } from './../src/common/agency.js';
import { randomUUID } from 'node:crypto';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { INestApplication } from '@nestjs/common';
import { EMPLOYEE_DOCUMENT_MAX_BYTES, ROLES } from '@fa/shared';
import request from 'supertest';
import { PrismaService } from './../src/prisma/prisma.service.js';
import {
  type TestUser,
  bootApp,
  createDeepa,
  sessionFor,
  userIds,
} from './helpers.js';

const PDF = Buffer.from('%PDF-1.7\nDeepa PAN card\n%%EOF\n');
const PNG = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  Buffer.from('Deepa png body'),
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

// T-2346 (D-22346): a client's own papers (PAN, incorporation, address proof, other) on the client record.
describe('Client documents (e2e)', () => {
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
      ids: { manager: manager.id, tl: tl.id, accounts: accounts.id },
      boss: await c(boss),
      manager: await c(manager),
      other: await c(other),
      tl: await c(tl),
      accounts: await c(accounts),
      rec: await c(rec),
    };
  }

  const base = (clientId: string) => `/api/v1/clients/${clientId}/documents`;

  const upload = (
    cookie: string,
    clientId: string,
    data: Buffer,
    filename: string,
    fields: Record<string, string> = { kind: 'PAN', label: 'PAN card' },
  ) => {
    let req = http()
      .post(base(clientId))
      .set('Cookie', cookie)
      .set('X-Requested-With', 'fetch');
    for (const [k, v] of Object.entries(fields)) req = req.field(k, v);
    return req.attach('file', data, filename);
  };

  const download = (cookie: string, clientId: string, id: string) =>
    http()
      .get(`${base(clientId)}/${id}/file`)
      .set('Cookie', cookie)
      .buffer(true)
      .parse(binary);

  const list = (cookie: string, clientId: string, query = '') =>
    http()
      .get(`${base(clientId)}${query}`)
      .set('Cookie', cookie);

  const archive = (cookie: string, clientId: string, id: string) =>
    http()
      .post(`${base(clientId)}/${id}/archive`)
      .set('Cookie', cookie)
      .set('X-Requested-With', 'fetch');

  beforeAll(async () => {
    uploadDir = await mkdtemp(join(tmpdir(), 'fa-t2346-uploads-'));
    process.env.UPLOAD_DIR = uploadDir;
    ({ app, prisma } = await bootApp());
  });

  afterAll(async () => {
    const owned = {
      OR: [{ managerId: { in: userIds } }, { createdById: { in: userIds } }],
    };
    await prisma.sensitiveRead.deleteMany({
      where: { actorId: { in: userIds } },
    });
    await prisma.clientDocument.deleteMany({ where: { client: owned } });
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

  it('a Manager uploads; readers list with the kind filter and download, which writes a sensitive read', async () => {
    const o = await org();
    const pan = await upload(o.manager, o.clientId, PDF, 'pan card.pdf');
    expect(pan.status, JSON.stringify(pan.body)).toBe(201);
    expect(pan.body).toMatchObject({
      kind: 'PAN',
      label: 'PAN card',
      fileName: 'pan card.pdf',
      mimeType: 'application/pdf',
      sizeBytes: PDF.length,
      archivedAt: null,
      archivedBy: null,
    });
    expect(pan.body).not.toHaveProperty('fileKey');
    const proof = await upload(o.boss, o.clientId, PNG, 'office.png', {
      kind: 'ADDRESS_PROOF',
      label: '  Office lease  ',
    });
    expect(proof.status, JSON.stringify(proof.body)).toBe(201);
    expect(proof.body).toMatchObject({
      kind: 'ADDRESS_PROOF',
      label: 'Office lease',
      mimeType: 'image/png',
    });

    for (const reader of [o.boss, o.manager, o.tl, o.accounts]) {
      const all = await list(reader, o.clientId);
      expect(all.status).toBe(200);
      expect(all.body).toMatchObject({ total: 2, page: 1 });
      expect(all.body.items.map((d: { id: string }) => d.id)).toEqual([
        proof.body.id,
        pan.body.id,
      ]);
    }
    const onlyPan = await list(o.tl, o.clientId, '?kind=PAN');
    expect(onlyPan.body.total).toBe(1);
    expect(onlyPan.body.items[0].id).toBe(pan.body.id);
    expect((await list(o.tl, o.clientId, '?kind=GST')).status).toBe(400);

    const file = await download(o.tl, o.clientId, pan.body.id);
    expect(file.status).toBe(200);
    expect(file.headers['content-type']).toBe('application/pdf');
    expect(Buffer.compare(file.body as Buffer, PDF)).toBe(0);
    const reads = await prisma.sensitiveRead.findMany({
      where: { actorId: o.ids.tl, kind: 'CLIENT_DOCUMENT' },
    });
    expect(reads).toHaveLength(1);
    expect(reads[0]).toMatchObject({
      clientId: o.clientId,
      recordId: pan.body.id,
      candidateId: null,
      employeeId: null,
      vendorId: null,
    });

    // The storage key stays on the row only.
    const row = await prisma.clientDocument.findUniqueOrThrow({
      where: { id: pan.body.id },
      select: { fileKey: true, uploadedById: true },
    });
    expect(await storedFiles()).toContain(row.fileKey);
    expect(row.uploadedById).toBe(o.ids.manager);
  });

  it('archive hides a document, a second archive is 404, archived ones stay downloadable', async () => {
    const o = await org();
    const doc = await upload(o.manager, o.clientId, PDF, 'inc.pdf', {
      kind: 'INCORPORATION',
      label: 'Certificate of incorporation',
    });
    expect(doc.status).toBe(201);
    const done = await archive(o.manager, o.clientId, doc.body.id);
    expect(done.status, JSON.stringify(done.body)).toBe(200);
    expect(done.body.archivedAt).not.toBeNull();
    expect(done.body.archivedBy).toMatchObject({ id: o.ids.manager });
    expect((await archive(o.boss, o.clientId, doc.body.id)).status).toBe(404);

    expect((await list(o.manager, o.clientId)).body.total).toBe(0);
    const withArchived = await list(o.manager, o.clientId, '?archived=true');
    expect(withArchived.body.total).toBe(1);
    expect((await list(o.tl, o.clientId, '?archived=true')).status).toBe(403);

    const file = await download(o.accounts, o.clientId, doc.body.id);
    expect(file.status).toBe(200);
    const reads = await prisma.sensitiveRead.count({
      where: { actorId: o.ids.accounts, kind: 'CLIENT_DOCUMENT' },
    });
    expect(reads).toBe(1);
  });

  it('TL, Accounts and Recruiter cannot upload or archive (403); a Recruiter cannot read (403)', async () => {
    const o = await org();
    const doc = await upload(o.manager, o.clientId, PDF, 'pan.pdf');
    for (const cookie of [o.tl, o.accounts, o.rec]) {
      expect((await upload(cookie, o.clientId, PDF, 'pan.pdf')).status).toBe(
        403,
      );
      expect((await archive(cookie, o.clientId, doc.body.id)).status).toBe(403);
    }
    expect((await list(o.rec, o.clientId)).status).toBe(403);
    expect((await download(o.rec, o.clientId, doc.body.id)).status).toBe(403);
    expect(
      await prisma.clientDocument.count({ where: { clientId: o.clientId } }),
    ).toBe(1);
  });

  it("another Manager's client is 404 on every route, and writes nothing", async () => {
    const o = await org();
    const doc = await upload(o.manager, o.clientId, PDF, 'pan.pdf');
    const before = await storedFiles();
    expect((await list(o.other, o.clientId)).status).toBe(404);
    expect((await upload(o.other, o.clientId, PDF, 'pan.pdf')).status).toBe(
      404,
    );
    expect((await download(o.other, o.clientId, doc.body.id)).status).toBe(404);
    expect((await archive(o.other, o.clientId, doc.body.id)).status).toBe(404);
    expect(await storedFiles()).toEqual(before);
    // A document of another client is 404 under this one.
    const o2 = await org();
    expect((await download(o2.boss, o2.clientId, doc.body.id)).status).toBe(
      404,
    );
  });

  it('refuses a wrong type, an oversize file, no file, and a missing kind or name', async () => {
    const o = await org();
    const before = await storedFiles();
    const wrong = await upload(o.manager, o.clientId, DOCX, 'pan.docx');
    expect(wrong.status).toBe(400);
    const big = await upload(
      o.manager,
      o.clientId,
      Buffer.concat([PDF, Buffer.alloc(EMPLOYEE_DOCUMENT_MAX_BYTES)]),
      'big.pdf',
    );
    expect(big.status).toBe(400);
    const none = await http()
      .post(base(o.clientId))
      .set('Cookie', o.manager)
      .set('X-Requested-With', 'fetch')
      .field('kind', 'PAN')
      .field('label', 'PAN card');
    expect(none.status).toBe(400);
    const noKind = await upload(o.manager, o.clientId, PDF, 'pan.pdf', {
      label: 'PAN card',
    });
    expect(noKind.status).toBe(400);
    const blank = await upload(o.manager, o.clientId, PDF, 'pan.pdf', {
      kind: 'PAN',
      label: '   ',
    });
    expect(blank.status).toBe(400);
    expect(await storedFiles()).toEqual(before);
    expect(
      await prisma.clientDocument.count({ where: { clientId: o.clientId } }),
    ).toBe(0);
  });
});
