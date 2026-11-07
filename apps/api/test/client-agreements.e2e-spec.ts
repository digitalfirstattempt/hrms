import { BOOTSTRAP_AGENCY_ID } from './../src/common/agency.js';
import { randomUUID } from 'node:crypto';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { INestApplication } from '@nestjs/common';
import { ROLES } from '@fa/shared';
import request from 'supertest';
import { indiaDay } from './../src/common/date-only.js';
import { PrismaService } from './../src/prisma/prisma.service.js';
import {
  type TestUser,
  bootApp,
  createDeepa,
  sessionFor,
  userIds,
} from './helpers.js';

const PDF = Buffer.from('%PDF-1.7\nDeepa agreement v1\n%%EOF\n');
const PDF2 = Buffer.from('%PDF-1.7\nDeepa agreement v2\n%%EOF\n');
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

// T-832 (F-099, D-225 to D-227): client agreements with versioned PDF files.
describe('Client agreements (e2e)', () => {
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
    const otherTl = await createDeepa('TL', other.id);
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
      otherTl: await c(otherTl),
      accounts: await c(accounts),
      rec: await c(rec),
    };
  }

  const base = (clientId: string) => `/api/v1/clients/${clientId}/agreements`;

  function create(cookie: string, clientId: string, body: object = {}) {
    return http()
      .post(base(clientId))
      .set('Cookie', cookie)
      .set('X-Requested-With', 'fetch')
      .send({
        kind: 'MSA',
        title: 'Master services agreement',
        effectiveOn: '2026-04-01',
        ...body,
      });
  }

  function upload(
    cookie: string,
    clientId: string,
    id: string,
    data: Buffer,
    filename: string,
  ) {
    return http()
      .post(`${base(clientId)}/${id}/versions`)
      .set('Cookie', cookie)
      .set('X-Requested-With', 'fetch')
      .attach('file', data, filename);
  }

  function download(cookie: string, clientId: string, id: string, v: number) {
    return http()
      .get(`${base(clientId)}/${id}/versions/${v}/file`)
      .set('Cookie', cookie)
      .buffer(true)
      .parse(binary);
  }

  const list = (cookie: string, clientId: string, query = '') =>
    http()
      .get(`${base(clientId)}${query}`)
      .set('Cookie', cookie);

  beforeAll(async () => {
    uploadDir = await mkdtemp(join(tmpdir(), 'fa-t832-uploads-'));
    process.env.UPLOAD_DIR = uploadDir;
    ({ app, prisma } = await bootApp());
  });

  afterAll(async () => {
    const owned = {
      OR: [{ managerId: { in: userIds } }, { createdById: { in: userIds } }],
    };
    await prisma.clientAgreementVersion.deleteMany({
      where: { agreement: { client: owned } },
    });
    await prisma.clientAgreement.deleteMany({ where: { client: owned } });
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

  it('creates an agreement, versions its file, keeps history and downloads any version', async () => {
    const o = await org();
    const made = await create(o.manager, o.clientId, {
      status: 'ACTIVE',
      expiresOn: '2099-03-31',
    });
    expect(made.status, JSON.stringify(made.body)).toBe(201);
    expect(made.body).toMatchObject({
      kind: 'MSA',
      status: 'ACTIVE',
      effectiveOn: '2026-04-01',
      expiresOn: '2099-03-31',
      expiry: { state: 'OK' },
      versionCount: 0,
      currentVersion: null,
    });
    const id = made.body.id as string;

    const v1 = await upload(o.manager, o.clientId, id, PDF, 'msa v1.pdf');
    expect(v1.status, JSON.stringify(v1.body)).toBe(201);
    expect(v1.body).toMatchObject({ version: 1, mimeType: 'application/pdf' });
    expect(v1.body).not.toHaveProperty('fileKey');
    const v2 = await upload(o.boss, o.clientId, id, PDF2, 'msa v2.pdf');
    expect(v2.body).toMatchObject({ version: 2 });
    expect(await storedFiles()).toHaveLength(2);

    const listed = await list(o.manager, o.clientId);
    expect(listed.body.items[0]).toMatchObject({
      id,
      versionCount: 2,
      currentVersion: { version: 2, fileName: 'msa v2.pdf' },
    });
    const history = await http()
      .get(`${base(o.clientId)}/${id}/versions`)
      .set('Cookie', o.accounts);
    expect(history.status).toBe(200);
    expect(
      history.body.items.map((v: { version: number }) => v.version),
    ).toEqual([2, 1]);

    const old = await download(o.accounts, o.clientId, id, 1);
    expect(old.status).toBe(200);
    expect((old.body as Buffer).equals(PDF)).toBe(true);
    const cur = await download(o.tl, o.clientId, id, 2);
    expect((cur.body as Buffer).equals(PDF2)).toBe(true);
    expect((await download(o.manager, o.clientId, id, 3)).status).toBe(404);
  });

  it('refuses a bad file and leaves nothing stored', async () => {
    const o = await org();
    const id = (await create(o.manager, o.clientId)).body.id as string;
    const before = (await storedFiles()).length;
    expect(
      (await upload(o.manager, o.clientId, id, DOCX, 'x.docx')).status,
    ).toBe(400);
    expect(
      (await upload(o.manager, o.clientId, id, Buffer.alloc(0), 'x.pdf'))
        .status,
    ).toBe(400);
    expect(
      (
        await http()
          .post(`${base(o.clientId)}/${id}/versions`)
          .set('Cookie', o.manager)
          .set('X-Requested-With', 'fetch')
      ).status,
    ).toBe(400);
    expect(await storedFiles()).toHaveLength(before);
  });

  it('derives the expiry state and validates dates', async () => {
    const o = await org();
    const today = indiaDay(new Date());
    const past = await create(o.manager, o.clientId, {
      status: 'ACTIVE',
      effectiveOn: '2020-01-01',
      expiresOn: '2020-12-31',
    });
    expect(past.body.expiry.state).toBe('EXPIRED');
    const soon = await create(o.manager, o.clientId, {
      kind: 'ADDENDUM',
      status: 'ACTIVE',
      effectiveOn: '2020-01-01',
      expiresOn: today,
    });
    expect(soon.body.expiry).toMatchObject({ state: 'EXPIRING', daysLeft: 0 });
    const ended = await http()
      .patch(`${base(o.clientId)}/${soon.body.id}`)
      .set('Cookie', o.manager)
      .set('X-Requested-With', 'fetch')
      .send({ status: 'TERMINATED' });
    expect(ended.body.expiry.state).toBe('NONE');
    const bad = await create(o.manager, o.clientId, {
      expiresOn: '2026-01-01',
    });
    expect(bad.status).toBe(400);
    const badPatch = await http()
      .patch(`${base(o.clientId)}/${past.body.id}`)
      .set('Cookie', o.manager)
      .set('X-Requested-With', 'fetch')
      .send({ expiresOn: '2019-01-01' });
    expect(badPatch.status).toBe(400);
    const cleared = await http()
      .patch(`${base(o.clientId)}/${past.body.id}`)
      .set('Cookie', o.manager)
      .set('X-Requested-With', 'fetch')
      .send({ expiresOn: null });
    expect(cleared.body).toMatchObject({
      expiresOn: null,
      expiry: { state: 'NONE' },
    });
  });

  it('refuses null on every field but the expiry date', async () => {
    const o = await org();
    const id = (
      await create(o.manager, o.clientId, { expiresOn: '2099-01-01' })
    ).body.id as string;
    for (const field of ['title', 'kind', 'status', 'effectiveOn']) {
      const res = await http()
        .patch(`${base(o.clientId)}/${id}`)
        .set('Cookie', o.manager)
        .set('X-Requested-With', 'fetch')
        .send({ [field]: null });
      expect(res.status, field).toBe(400);
    }
  });

  it('answers 404 for a version number no row can have', async () => {
    const o = await org();
    const id = (await create(o.manager, o.clientId)).body.id as string;
    for (const v of ['99999999999', '0', '-1']) {
      expect(
        (await download(o.manager, o.clientId, id, v as unknown as number))
          .status,
        v,
      ).toBe(404);
    }
    expect(
      (await download(o.manager, o.clientId, id, 'abc' as unknown as number))
        .status,
    ).toBe(400);
  });

  it('archives, hides by default and refuses further writes', async () => {
    const o = await org();
    const id = (await create(o.manager, o.clientId)).body.id as string;
    await upload(o.manager, o.clientId, id, PDF, 'a.pdf');
    const res = await http()
      .post(`${base(o.clientId)}/${id}/archive`)
      .set('Cookie', o.manager)
      .set('X-Requested-With', 'fetch');
    expect(res.status).toBe(200);
    expect(res.body.archivedAt).not.toBeNull();
    expect((await list(o.manager, o.clientId)).body.total).toBe(0);
    expect(
      (await list(o.manager, o.clientId, '?archived=true')).body.total,
    ).toBe(1);
    expect(
      (await upload(o.manager, o.clientId, id, PDF2, 'b.pdf')).status,
    ).toBe(404);
    expect((await download(o.manager, o.clientId, id, 1)).status).toBe(200);
  });

  it('paginates and filters the list', async () => {
    const o = await org();
    for (const title of ['Alpha', 'Beta', 'Gamma']) {
      await create(o.manager, o.clientId, {
        title,
        kind: title === 'Beta' ? 'ADDENDUM' : 'MSA',
      });
    }
    const page = await list(o.manager, o.clientId, '?pageSize=2&page=2');
    expect(page.body).toMatchObject({ total: 3, page: 2, pageSize: 2 });
    expect(page.body.items).toHaveLength(1);
    expect(
      (await list(o.manager, o.clientId, '?kind=ADDENDUM')).body.total,
    ).toBe(1);
    expect((await list(o.manager, o.clientId, '?q=gam')).body.total).toBe(1);
  });

  it('enforces role and data scope', async () => {
    const o = await org();
    const id = (await create(o.manager, o.clientId)).body.id as string;
    await upload(o.manager, o.clientId, id, PDF, 'a.pdf');

    // Read: Owner, own Manager, TL of that Manager, Accounts.
    for (const cookie of [o.boss, o.manager, o.tl, o.accounts]) {
      expect((await list(cookie, o.clientId)).status).toBe(200);
      expect((await download(cookie, o.clientId, id, 1)).status).toBe(200);
    }
    // Write: TL and Accounts read only (403), Recruiter nothing (403).
    for (const cookie of [o.tl, o.accounts, o.rec]) {
      expect((await create(cookie, o.clientId)).status).toBe(403);
      expect((await upload(cookie, o.clientId, id, PDF2, 'b.pdf')).status).toBe(
        403,
      );
    }
    expect((await list(o.rec, o.clientId)).status).toBe(403);
    // Out of scope: another Manager and their TL get 404, never 403.
    for (const cookie of [o.other, o.otherTl]) {
      expect((await list(cookie, o.clientId)).status).toBe(404);
      expect((await download(cookie, o.clientId, id, 1)).status).toBe(404);
    }
    expect((await create(o.other, o.clientId)).status).toBe(404);
    expect((await upload(o.other, o.clientId, id, PDF2, 'b.pdf')).status).toBe(
      404,
    );
    expect(
      (
        await http()
          .patch(`${base(o.clientId)}/${id}`)
          .set('Cookie', o.other)
          .set('X-Requested-With', 'fetch')
          .send({ title: 'X' })
      ).status,
    ).toBe(404);
    expect(
      await prisma.clientAgreementVersion.count({ where: { agreementId: id } }),
    ).toBe(1);
  });

  it('refuses writes on an archived client but still reads', async () => {
    const o = await org();
    const id = (await create(o.manager, o.clientId)).body.id as string;
    await prisma.client.update({
      where: { id: o.clientId },
      data: { archivedAt: new Date() },
    });
    expect((await create(o.manager, o.clientId)).status).toBe(404);
    expect((await upload(o.manager, o.clientId, id, PDF, 'a.pdf')).status).toBe(
      404,
    );
    expect((await list(o.manager, o.clientId)).status).toBe(200);
  });

  it('numbers two parallel uploads 1 and 2', async () => {
    const o = await org();
    const id = (await create(o.manager, o.clientId)).body.id as string;
    const [a, b] = await Promise.all([
      upload(o.manager, o.clientId, id, PDF, 'a.pdf'),
      upload(o.manager, o.clientId, id, PDF2, 'b.pdf'),
    ]);
    expect([a.status, b.status]).toEqual([201, 201]);
    expect([a.body.version, b.body.version].sort()).toEqual([1, 2]);
  });
});
