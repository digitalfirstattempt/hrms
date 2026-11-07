import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { LimitsService } from './../src/limits/limits.service.js';
import { PrismaService } from './../src/prisma/prisma.service.js';
import {
  type TestUser,
  bootApp,
  createDeepa,
  deleteAgencySubscriptions,
  sessionFor,
  userIds,
} from './helpers.js';
import { solidPng } from './logo-fixture.js';

// T-1533 (D-812): the platform operator takes an agency's logo off, and its bytes leave the agency's storage count.
describe('Platform branding (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let uploadDir: string;
  const previousUploadDir = process.env.UPLOAD_DIR;
  let admin: TestUser;
  let owner: TestUser;
  let agencyId: string;
  const agencyIds: string[] = [];
  let adminCookie: string;
  let ownerCookie: string;

  const removal = (cookie: string, id: string) =>
    request(app.getHttpServer())
      .delete(`/api/v1/platform/agency-branding/${id}/logo`)
      .set('Cookie', cookie)
      .set('X-Requested-With', 'fetch');

  beforeAll(async () => {
    uploadDir = await mkdtemp(join(tmpdir(), 'fa-t1533-uploads-'));
    process.env.UPLOAD_DIR = uploadDir;
    ({ app, prisma } = await bootApp());
    admin = await createDeepa('BOSS', null, { platformAdmin: true });
    const agency = await prisma.agency.create({
      data: { name: 'Deepa Branding Agency' },
      select: { id: true },
    });
    agencyId = agency.id;
    agencyIds.push(agency.id);
    owner = await createDeepa('BOSS', null, { agencyId });
    adminCookie = await sessionFor(admin);
    ownerCookie = await sessionFor(owner);
  });

  afterAll(async () => {
    await prisma.appSettingChange.deleteMany({
      where: { agencyId: { in: agencyIds } },
    });
    await prisma.agencyBranding.deleteMany({
      where: { agencyId: { in: agencyIds } },
    });
    await deleteAgencySubscriptions(prisma, agencyIds);
    await prisma.userSession.deleteMany({ where: { userId: { in: userIds } } });
    await prisma.loginRecord.deleteMany({ where: { userId: { in: userIds } } });
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await prisma.agency.deleteMany({ where: { id: { in: agencyIds } } });
    await app.close();
    if (previousUploadDir === undefined) delete process.env.UPLOAD_DIR;
    else process.env.UPLOAD_DIR = previousUploadDir;
    await rm(uploadDir, { recursive: true, force: true });
  });

  it('removes a logo, frees its bytes and refuses everyone but the platform operator', async () => {
    const png = solidPng(4);
    await request(app.getHttpServer())
      .put('/api/v1/agency-branding/logo')
      .set('Cookie', ownerCookie)
      .set('X-Requested-With', 'fetch')
      .attach('file', png, 'logo.png')
      .expect(200);
    const limits = app.get(LimitsService);
    expect((await limits.usageOf(agencyId)).STORAGE_BYTES).toBe(png.length);
    expect(await readdir(uploadDir)).toHaveLength(1);

    // The agency's own Owner is not the platform operator.
    await removal(ownerCookie, agencyId).expect(403);
    expect((await limits.usageOf(agencyId)).STORAGE_BYTES).toBe(png.length);

    const res = await removal(adminCookie, agencyId).expect(200);
    expect(res.body.logo).toBeNull();
    expect((await limits.usageOf(agencyId)).STORAGE_BYTES).toBe(0);
    expect(await readdir(uploadDir)).toHaveLength(0);

    // The removal leaves an audit row in the agency's own trail: who, which agency, from and to.
    const audit = await prisma.appSettingChange.findMany({
      where: { agencyId, settingKey: 'branding.logo' },
    });
    expect(audit).toHaveLength(1);
    expect(audit[0]).toMatchObject({
      changedById: admin.id,
      fromValue: { logo: true },
      toValue: { logo: false },
    });

    // Nothing left to remove, and an unknown agency.
    await removal(adminCookie, agencyId).expect(404);
    await removal(adminCookie, '00000000-0000-4000-8000-000000000000').expect(
      404,
    );
  });
});
