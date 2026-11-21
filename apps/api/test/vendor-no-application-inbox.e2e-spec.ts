import { randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { AUDIENCE_KEY } from './../src/auth/audience.decorator.js';
import { JobApplicationsController } from './../src/job-applications/job-applications.controller.js';
import { PrismaService } from './../src/prisma/prisma.service.js';
import { bootApp, createDeepa, sessionFor, userIds } from './helpers.js';

const APPLICATION_FIELDS = ['viewedAt', 'resumeKey', 'remark', 'convertedAt'];

describe('Vendor sessions never reach the job-application inbox (T-2305, FLOW-051)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let vendorId: string;
  let cookie: string;
  let requirementId: string;
  let clientId: string;
  const http = () => request(app.getHttpServer());

  beforeAll(async () => {
    ({ app, prisma } = await bootApp());
    const boss = await createDeepa('BOSS');
    const manager = await createDeepa('MANAGER', boss.id);
    const mgr = await sessionFor(manager);
    const client = await prisma.client.create({
      data: {
        approvalStatus: 'APPROVED',
        agencyId: manager.agencyId,
        name: 'Deepa Traders',
        managerId: manager.id,
        createdById: manager.id,
      },
      select: { id: true },
    });
    clientId = client.id;
    requirementId = (
      await prisma.requirement.create({
        data: { clientId, title: 'Telecaller', createdById: manager.id },
        select: { id: true },
      })
    ).id;
    const phone = `9${String(Math.floor(Math.random() * 1e9)).padStart(9, '0')}`;
    const created = await http()
      .post('/api/v1/vendors')
      .set('Cookie', mgr)
      .set('X-Requested-With', 'fetch')
      .send({
        name: `Deepa Staffing ${randomUUID().slice(0, 8)}`,
        city: 'Pune',
        contactName: 'Deepa',
        contactPhone: phone,
      })
      .expect(201);
    vendorId = created.body.id as string;
    const email = `vendor+${randomUUID()}@agency.test`;
    await http()
      .post(`/api/v1/vendors/${vendorId}/login`)
      .set('Cookie', mgr)
      .set('X-Requested-With', 'fetch')
      .send({ email, password: 'a-vendor-password-1' })
      .expect(201);
    const login = await http()
      .post('/api/v1/vendor-portal/auth/login')
      .set('X-Requested-With', 'fetch')
      .send({ email, password: 'a-vendor-password-1' })
      .expect(200);
    cookie = (login.headers['set-cookie'] as unknown as string[])
      .find((c) => c.startsWith('fa_vendor_session='))!
      .split(';')[0];
  });

  afterAll(async () => {
    await prisma.vendorUser.deleteMany({ where: { vendorId } });
    await prisma.vendor.deleteMany({ where: { id: vendorId } });
    await prisma.requirement.deleteMany({ where: { id: requirementId } });
    await prisma.client.deleteMany({ where: { id: clientId } });
    await prisma.user.deleteMany({
      where: { id: { in: userIds }, role: 'MANAGER' },
    });
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await app.close();
  });

  const id = randomUUID();
  const routes = (): Array<['get' | 'post' | 'put', string]> => [
    ['get', '/job-applications'],
    ['get', '/job-applications/sources'],
    ['put', `/job-applications/${id}/remark`],
    ['post', `/job-applications/${id}/convert`],
    ['post', `/job-applications/${id}/convert-and-submit`],
    ['get', `/job-applications/${id}/resume`],
    ['post', `/job-applications/${id}/view`],
    ['get', `/requirements/${requirementId}/apply-link`],
    ['post', `/requirements/${requirementId}/apply-link`],
    ['post', `/requirements/${requirementId}/apply-link/disable`],
  ];

  const call = (method: 'get' | 'post' | 'put', path: string, c?: string) => {
    const r = http()[method](`/api/v1${path}`).set('X-Requested-With', 'fetch');
    const withCookie = c ? r.set('Cookie', c) : r;
    return method === 'get' ? withCookie : withCookie.send({});
  };

  it('every inbox route answers a vendor session 401 or 403, and no session 401', async () => {
    for (const [method, path] of routes()) {
      const res = await call(method, path, cookie);
      expect([401, 403], `${method} ${path} -> ${res.status}`).toContain(
        res.status,
      );
      await call(method, path).expect(401);
    }
  });

  it('no handler of the inbox controller is marked for the vendor portal, and each is covered above', () => {
    const proto = JobApplicationsController.prototype as unknown as Record<
      string,
      object
    >;
    const names = Object.getOwnPropertyNames(proto).filter(
      (n) => n !== 'constructor',
    );
    // A new route added to the controller must be added to routes() too.
    expect(names.length).toBe(routes().length);
    expect(
      Reflect.getMetadata(AUDIENCE_KEY, JobApplicationsController),
    ).toBeUndefined();
    for (const n of names) {
      expect(Reflect.getMetadata(AUDIENCE_KEY, proto[n]), n).toBeUndefined();
    }
  });

  it('vendor portal lists carry no application rows or fields', async () => {
    for (const path of [
      '/vendor-portal/requirements',
      '/vendor-portal/submissions',
      '/vendor-portal/notifications',
      '/vendor-portal/payouts',
    ]) {
      const res = await http().get(`/api/v1${path}`).set('Cookie', cookie);
      expect([200, 403], `${path} -> ${res.status}`).toContain(res.status);
      const text = JSON.stringify(res.body);
      for (const f of APPLICATION_FIELDS) {
        expect(text, `${path} leaks ${f}`).not.toContain(`"${f}"`);
      }
    }
  });
});
