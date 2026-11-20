import { BOOTSTRAP_AGENCY_ID } from './../src/common/agency.js';
import { randomInt, randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { INestApplication } from '@nestjs/common';
import { ROLES } from '@fa/shared';
import request from 'supertest';
import { hashPassword } from './../src/auth/password.js';
import { PrismaService } from './../src/prisma/prisma.service.js';
import {
  type TestUser,
  acceptedAgreement,
  bootApp,
  createDeepa,
  sessionFor,
  userIds,
} from './helpers.js';

const VENDOR_PASSWORD = 'vendor-horse-battery';
const PDF = Buffer.from('%PDF-1.7\nDeepa job description\n%%EOF\n');

function randomPhone(): string {
  return `8${String(randomInt(0, 1_000_000_000)).padStart(9, '0')}`;
}

/** Reads a binary body whole, whatever its content type. */
function binary(
  res: request.Response,
  done: (e: Error | null, b: Buffer) => void,
) {
  const chunks: Buffer[] = [];
  res.on('data', (c: Buffer) => chunks.push(c));
  res.on('end', () => done(null, Buffer.concat(chunks)));
}

// T-2151b (D-22151b): a job's JD file reaches the vendors it is shared with, never another vendor or the public job
// page; staff who edit the requirement remove it, with a change row.
describe('Requirement JD file for vendors and removal (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let uploadDir: string;
  const previousUploadDir = process.env.UPLOAD_DIR;
  const clientIds: string[] = [];
  const vendorIds: string[] = [];

  let boss: TestUser;
  let manager: TestUser;
  let tl: TestUser;
  let cookies: Record<'boss' | 'manager' | 'tl', string>;

  const http = () => request(app.getHttpServer());
  const get = (cookie: string, path: string) =>
    http().get(`/api/v1${path}`).set('Cookie', cookie);
  const write = (method: 'post' | 'delete', cookie: string, path: string) =>
    http()
      [method](`/api/v1${path}`)
      .set('Cookie', cookie)
      .set('X-Requested-With', 'fetch')
      .send({});
  const upload = (cookie: string, path: string, data: Buffer, name: string) =>
    http()
      .put(`/api/v1${path}`)
      .set('Cookie', cookie)
      .set('X-Requested-With', 'fetch')
      .attach('file', data, name);

  async function createVendor() {
    const email = `vendor+${randomUUID()}@agency.test`;
    const vendor = await prisma.vendor.create({
      data: {
        agencyId: BOOTSTRAP_AGENCY_ID,
        name: `Deepa Staffing ${randomUUID().slice(0, 8)}`,
        city: 'Pune',
        contactName: 'Deepa',
        contactPhone: randomPhone(),
        ownerId: manager.id,
        createdById: manager.id,
        agreementAcceptances: await acceptedAgreement(prisma, manager.id),
        logins: {
          create: {
            email,
            isMain: true,
            passwordHash: await hashPassword(VENDOR_PASSWORD),
            createdById: manager.id,
          },
        },
      },
      select: { id: true },
    });
    vendorIds.push(vendor.id);
    const res = await http()
      .post('/api/v1/vendor-portal/auth/login')
      .set('X-Requested-With', 'fetch')
      .send({ email, password: VENDOR_PASSWORD })
      .expect(200);
    const header = res.headers['set-cookie'] as unknown as string[];
    const cookie = header
      .find((c) => c.startsWith('fa_vendor_session='))!
      .split(';')[0]!;
    return { id: vendor.id, cookie };
  }

  /** A requirement of a new client of `manager`, with a JD file uploaded by the Manager. */
  async function requirementWithFile() {
    const client = await prisma.client.create({
      data: {
        approvalStatus: 'APPROVED',
        agencyId: BOOTSTRAP_AGENCY_ID,
        name: `Deepa Textiles ${randomUUID().slice(0, 8)}`,
        managerId: manager.id,
        createdById: boss.id,
      },
      select: { id: true },
    });
    clientIds.push(client.id);
    const requirement = await prisma.requirement.create({
      data: {
        clientId: client.id,
        title: `Telecaller ${randomUUID().slice(0, 8)}`,
        createdById: manager.id,
      },
      select: { id: true },
    });
    await upload(
      cookies.manager,
      `/requirements/${requirement.id}/jd-file`,
      PDF,
      'Telecaller JD.pdf',
    ).expect(200);
    return requirement.id;
  }

  beforeAll(async () => {
    uploadDir = await mkdtemp(join(tmpdir(), 'fa-t2151b-uploads-'));
    process.env.UPLOAD_DIR = uploadDir;
    ({ app, prisma } = await bootApp());
    boss = await createDeepa('BOSS');
    manager = await createDeepa('MANAGER', boss.id);
    tl = await createDeepa('TL', manager.id);
    cookies = {
      boss: await sessionFor(boss),
      manager: await sessionFor(manager),
      tl: await sessionFor(tl),
    };
  });

  afterAll(async () => {
    const requirements = { requirement: { clientId: { in: clientIds } } };
    await prisma.requirementChange.deleteMany({ where: requirements });
    await prisma.requirementAssignment.deleteMany({ where: requirements });
    await prisma.vendorRequirement.deleteMany({ where: requirements });
    await prisma.notification.deleteMany({
      where: { userId: { in: userIds } },
    });
    await prisma.requirement.deleteMany({
      where: { clientId: { in: clientIds } },
    });
    await prisma.client.deleteMany({ where: { id: { in: clientIds } } });
    await prisma.vendorUser.deleteMany({
      where: { vendorId: { in: vendorIds } },
    });
    await prisma.vendorAgreementAcceptance.deleteMany({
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

  it('a vendor the job is shared with sees and downloads the JD file; another vendor gets 404', async () => {
    const id = await requirementWithFile();
    const shared = await createVendor();
    const other = await createVendor();
    await prisma.vendorRequirement.create({
      data: {
        vendorId: shared.id,
        requirementId: id,
        assignedById: manager.id,
      },
    });

    const job = await get(
      shared.cookie,
      `/vendor-portal/requirements/${id}`,
    ).expect(200);
    expect(job.body.jdFile).toEqual({
      fileName: 'Telecaller JD.pdf',
      mimeType: 'application/pdf',
      sizeBytes: PDF.length,
    });
    expect(JSON.stringify(job.body)).not.toContain('jdFileKey');
    const list = await get(shared.cookie, '/vendor-portal/requirements').expect(
      200,
    );
    const listed = (list.body.items as { id: string; jdFile: unknown }[]).find(
      (r) => r.id === id,
    );
    expect(listed?.jdFile).toMatchObject({ fileName: 'Telecaller JD.pdf' });

    const file = await get(
      shared.cookie,
      `/vendor-portal/requirements/${id}/jd-file`,
    )
      .buffer(true)
      .parse(binary);
    expect(file.status).toBe(200);
    expect(file.headers['content-type']).toContain('application/pdf');
    expect(file.headers['content-disposition']).toContain('attachment');
    expect(Buffer.compare(file.body as Buffer, PDF)).toBe(0);

    await get(other.cookie, `/vendor-portal/requirements/${id}/jd-file`).expect(
      404,
    );
    // A staff session never opens the portal route.
    await get(
      cookies.manager,
      `/vendor-portal/requirements/${id}/jd-file`,
    ).expect(401);
    // A job that is no longer open is gone from the portal, file included.
    await prisma.requirement.update({
      where: { id },
      data: { status: 'ON_HOLD' },
    });
    await get(
      shared.cookie,
      `/vendor-portal/requirements/${id}/jd-file`,
    ).expect(404);
  });

  it('a shared job without a JD file is 404 and shows no file', async () => {
    const id = await requirementWithFile();
    const vendor = await createVendor();
    await prisma.vendorRequirement.create({
      data: {
        vendorId: vendor.id,
        requirementId: id,
        assignedById: manager.id,
      },
    });
    await write(
      'delete',
      cookies.manager,
      `/requirements/${id}/jd-file`,
    ).expect(204);
    const job = await get(
      vendor.cookie,
      `/vendor-portal/requirements/${id}`,
    ).expect(200);
    expect(job.body.jdFile).toBeNull();
    await get(
      vendor.cookie,
      `/vendor-portal/requirements/${id}/jd-file`,
    ).expect(404);
  });

  it('the public job page does not offer the JD file', async () => {
    const id = await requirementWithFile();
    const link = await write(
      'post',
      cookies.manager,
      `/requirements/${id}/apply-link`,
    ).expect(200);
    const job = await http()
      .get(`/api/v1/public/jobs/${link.body.token as string}`)
      .expect(200);
    expect(job.body).not.toHaveProperty('jdFile');
    expect(JSON.stringify(job.body)).not.toContain('Telecaller JD.pdf');
  });

  it('removing the JD file clears it, logs a change and deletes the stored file; a second remove is 404', async () => {
    const id = await requirementWithFile();
    const path = `/requirements/${id}/jd-file`;
    const before = await prisma.requirement.findUniqueOrThrow({
      where: { id },
      select: { jdFileKey: true },
    });
    expect(before.jdFileKey).not.toBeNull();

    // A Team Lead may not edit the requirement.
    await write('delete', cookies.tl, path).expect(403);
    // A Manager of another client's requirement: out of scope.
    const otherManager = await createDeepa('MANAGER', boss.id);
    await write('delete', await sessionFor(otherManager), path).expect(404);

    await write('delete', cookies.boss, path).expect(204);
    const after = await prisma.requirement.findUniqueOrThrow({
      where: { id },
      select: {
        jdFileKey: true,
        jdFileName: true,
        jdFileMimeType: true,
        jdFileSizeBytes: true,
        jdFileUploadedAt: true,
      },
    });
    expect(after).toEqual({
      jdFileKey: null,
      jdFileName: null,
      jdFileMimeType: null,
      jdFileSizeBytes: null,
      jdFileUploadedAt: null,
    });
    await get(cookies.manager, path).expect(404);
    const shown = await get(cookies.manager, `/requirements/${id}`).expect(200);
    expect(shown.body.jdFile).toBeNull();

    const changes = await get(
      cookies.manager,
      `/requirements/${id}/changes`,
    ).expect(200);
    const items = changes.body.items as {
      fromJdFileName: string | null;
      toJdFileName: string | null;
      changedBy: { id: string };
      fromStatus: string;
      toStatus: string;
    }[];
    // Newest first: the removal by the Owner, then the upload by the Manager.
    expect(items[0]).toMatchObject({
      fromJdFileName: 'Telecaller JD.pdf',
      toJdFileName: null,
      changedBy: { id: boss.id },
      fromStatus: 'OPEN',
      toStatus: 'OPEN',
    });
    expect(items[1]).toMatchObject({
      fromJdFileName: null,
      toJdFileName: 'Telecaller JD.pdf',
      changedBy: { id: manager.id },
    });

    await write('delete', cookies.boss, path).expect(404);
    expect(
      await prisma.requirementChange.count({ where: { requirementId: id } }),
    ).toBe(2);
  });

  it('an archived requirement keeps its file: removal is 404', async () => {
    const id = await requirementWithFile();
    await prisma.requirement.update({
      where: { id },
      data: { archivedAt: new Date() },
    });
    await write(
      'delete',
      cookies.manager,
      `/requirements/${id}/jd-file`,
    ).expect(404);
    const row = await prisma.requirement.findUniqueOrThrow({
      where: { id },
      select: { jdFileName: true },
    });
    expect(row.jdFileName).toBe('Telecaller JD.pdf');
  });
});
