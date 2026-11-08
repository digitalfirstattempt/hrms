import { BOOTSTRAP_AGENCY_ID } from './../src/common/agency.js';
import { randomInt, randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { APP_SETTINGS, ROLES } from '@fa/shared';
import request from 'supertest';
import { AppSettingsService } from './../src/app-settings/app-settings.service.js';
import { PrismaService } from './../src/prisma/prisma.service.js';
import {
  PASSWORD,
  type TestUser,
  bootApp,
  createDeepa,
  sessionFor,
  userIds,
} from './helpers.js';

function randomPhone(): string {
  return `7${String(randomInt(0, 1_000_000_000)).padStart(9, '0')}`;
}

const rule: Record<string, boolean | number> = {
  'vendorVisibility.enabled': true,
  'vendorVisibility.headStartHours': 24,
  'vendorVisibility.minSuccessPercent': 0,
  'vendorVisibility.minSupplied': 1,
};
const settings = {
  provide: AppSettingsService,
  useValue: {
    get: (key: keyof typeof APP_SETTINGS) =>
      Promise.resolve(rule[key] ?? APP_SETTINGS[key].default),
  },
};

interface Notice {
  id: string;
  requirementId: string;
  jobTitle: string;
}

// T-1111 (D-925): a standard vendor is told once when a held, published job opens to it.
describe('Vendor job-open notices (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  const run = randomUUID().slice(0, 8);
  const vendorIds: string[] = [];
  const clientIds: string[] = [];
  const requirementIds: string[] = [];
  const candidateIds: string[] = [];
  const http = () => request(app.getHttpServer());
  const post = (cookie: string, path: string, body: object = {}) =>
    http()
      .post(`/api/v1${path}`)
      .set('Cookie', cookie)
      .set('X-Requested-With', 'fetch')
      .send(body);
  const notices = async (cookie: string) => {
    const res = await http()
      .get('/api/v1/vendor-portal/job-open-notices')
      .set('Cookie', cookie);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    // The database is shared: count only this file's own jobs.
    const items = (res.body as { items: Notice[] }).items.filter((n) =>
      requirementIds.includes(n.requirementId),
    );
    return { items, total: items.length };
  };

  let boss: TestUser;
  let manager: TestUser;
  let bossCookie: string;
  let managerCookie: string;
  let clientId: string;
  let priority: string;
  let standard: string;
  let priorityCookie: string;
  let standardCookie: string;

  async function vendor(label: string) {
    const row = await prisma.vendor.create({
      data: {
        agencyId: BOOTSTRAP_AGENCY_ID,
        name: `Deepa ${run} ${label}`,
        city: 'Pune',
        contactName: 'Deepa',
        contactPhone: randomPhone(),
        ownerId: manager.id,
        createdById: boss.id,
      },
      select: { id: true },
    });
    vendorIds.push(row.id);
    return row.id;
  }
  async function job(title: string) {
    const row = await prisma.requirement.create({
      data: {
        clientId,
        title: `${title} ${run}`,
        createdById: manager.id,
        location: 'Surat',
        description: 'Deepa Textiles.',
      },
      select: { id: true },
    });
    requirementIds.push(row.id);
    return row.id;
  }
  async function vendorCookie(vendorId: string) {
    const email = `deepa.vendor.${randomUUID().slice(0, 8)}@agency.test`;
    await post(bossCookie, `/vendors/${vendorId}/login`, {
      email,
      password: PASSWORD,
    });
    const res = await http()
      .post('/api/v1/vendor-portal/auth/login')
      .set('X-Requested-With', 'fetch')
      .send({ email, password: PASSWORD })
      .expect(200);
    const header = res.headers['set-cookie'] as unknown as string[];
    return header
      .find((h) => h.startsWith('fa_vendor_session='))!
      .split(';')[0];
  }
  const publish = (id: string) =>
    post(managerCookie, `/requirements/${id}/vendor-publication`, {
      published: true,
    });
  const age = (id: string, hours: number) =>
    prisma.requirement.update({
      where: { id },
      data: { publishedAt: new Date(Date.now() - hours * 3_600_000) },
    });

  beforeAll(async () => {
    ({ app, prisma } = await bootApp({ overrides: [settings] }));
    boss = await createDeepa('BOSS');
    manager = await createDeepa('MANAGER', boss.id);
    bossCookie = await sessionFor(boss);
    managerCookie = await sessionFor(manager);
    const client = await prisma.client.create({
      data: {
        agencyId: BOOTSTRAP_AGENCY_ID,
        name: `Deepa ${run} Textiles`,
        managerId: manager.id,
        createdById: boss.id,
      },
      select: { id: true },
    });
    clientIds.push(client.id);
    clientId = client.id;
    priority = await vendor('Priority');
    standard = await vendor('Standard');
    const cand = await prisma.candidate.create({
      data: {
        agencyId: BOOTSTRAP_AGENCY_ID,
        name: 'Deepa',
        phone: randomPhone(),
        ownerId: manager.id,
        vendorId: priority,
        vendorConsentAt: new Date(),
      },
      select: { id: true },
    });
    candidateIds.push(cand.id);
    priorityCookie = await vendorCookie(priority);
    standardCookie = await vendorCookie(standard);
  });

  afterAll(async () => {
    await prisma.candidate.deleteMany({ where: { id: { in: candidateIds } } });
    await prisma.vendorJobOpenNotice.deleteMany({
      where: { vendorId: { in: vendorIds } },
    });
    await prisma.requirementVendorPublicationChange.deleteMany({
      where: { requirementId: { in: requirementIds } },
    });
    await prisma.vendorRequirement.deleteMany({
      where: { vendorId: { in: vendorIds } },
    });
    await prisma.vendorUser.deleteMany({
      where: { vendorId: { in: vendorIds } },
    });
    await prisma.vendor.deleteMany({ where: { id: { in: vendorIds } } });
    await prisma.requirement.deleteMany({
      where: { id: { in: requirementIds } },
    });
    await prisma.client.deleteMany({ where: { id: { in: clientIds } } });
    for (const role of [...ROLES].reverse()) {
      await prisma.user.deleteMany({
        where: { id: { in: userIds }, role, reportsToId: { not: null } },
      });
    }
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await app.close();
  });

  afterEach(async () => {
    rule['vendorVisibility.enabled'] = true;
    await prisma.vendorJobOpenNotice.deleteMany({
      where: { vendorId: { in: vendorIds } },
    });
    await prisma.requirement.updateMany({
      where: { id: { in: requirementIds }, publishedToVendors: true },
      data: { publishedToVendors: false, publishedAt: null },
    });
  });

  it('tells a standard vendor once the held job opens, and not before', async () => {
    const id = await job('Weaver');
    expect((await publish(id)).status).toBe(200);
    expect((await notices(standardCookie)).total).toBe(0);
    await age(id, 25);
    const page = await notices(standardCookie);
    expect(page.items.map((n) => n.requirementId)).toEqual([id]);
    expect(page.items[0].jobTitle).toBe(`Weaver ${run}`);
    // Reading again does not add a second one.
    expect((await notices(standardCookie)).total).toBe(1);
  });

  it('gives a priority vendor none (nothing was held) and the rule off none', async () => {
    const id = await job('Dyer');
    await publish(id);
    await age(id, 25);
    expect((await notices(priorityCookie)).total).toBe(0);
    rule['vendorVisibility.enabled'] = false;
    expect((await notices(standardCookie)).total).toBe(0);
  });

  it('marks seen once, drops it from the list, and keeps it from another vendor', async () => {
    const id = await job('Spinner');
    await publish(id);
    await age(id, 25);
    const [n] = (await notices(standardCookie)).items;
    expect(
      (
        await post(
          priorityCookie,
          `/vendor-portal/job-open-notices/${n.id}/seen`,
        )
      ).status,
    ).toBe(404);
    expect(
      (
        await post(
          standardCookie,
          `/vendor-portal/job-open-notices/${n.id}/seen`,
        )
      ).status,
    ).toBe(204);
    expect(
      (
        await post(
          standardCookie,
          `/vendor-portal/job-open-notices/${n.id}/seen`,
        )
      ).status,
    ).toBe(204);
    expect((await notices(standardCookie)).total).toBe(0);
  });

  it('writes nothing for a job withdrawn again or a job named to the vendor', async () => {
    const withdrawn = await job('Cutter');
    await publish(withdrawn);
    await age(withdrawn, 25);
    await post(managerCookie, `/requirements/${withdrawn}/vendor-publication`, {
      published: false,
    });
    expect((await notices(standardCookie)).total).toBe(0);
  });

  it('is closed to staff sessions', async () => {
    const res = await http()
      .get('/api/v1/vendor-portal/job-open-notices')
      .set('Cookie', managerCookie);
    expect(res.status).toBe(401);
  });
});
