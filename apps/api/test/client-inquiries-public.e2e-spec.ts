import { INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ROLES } from '@fa/shared';
import request from 'supertest';
import { intakeSubmitsPerIp } from './../src/client-onboarding/intake-throttle.js';
import { hashOnboardingToken } from './../src/client-onboarding/onboarding-token.js';
import { PrismaService } from './../src/prisma/prisma.service.js';
import {
  bootApp,
  createDeepa,
  deleteOwnAgency,
  sessionFor,
  useOwnAgency,
  userIds,
  type TestUser,
} from './helpers.js';

// T-1692 (D-2251; FLOW-009): the agency's public website inquiry form. The token in the path is the credential and
// decides the agency; the form is routed like a Website inquiry; the Owner's `clients.publicInquiries` closes it.
describe('Public website client inquiries (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let agencyId: string;
  let boss: TestUser;
  let manager: TestUser;
  let bossCookie: string;
  let managerCookie: string;
  let token: string;

  const http = () => request(app.getHttpServer());
  const submit = (path: string, body: object) =>
    http()
      .post(`/api/v1/public/client-inquiries/${path}`)
      .set('X-Requested-With', 'fetch')
      .send(body);
  const setForm = (on: boolean) =>
    http()
      .put('/api/v1/settings/app/clients.publicInquiries')
      .set('Cookie', bossCookie)
      .set('X-Requested-With', 'fetch')
      .send({ value: on })
      .expect(200);

  beforeAll(async () => {
    ({ app, prisma } = await bootApp());
    agencyId = await useOwnAgency();
    boss = await createDeepa('BOSS');
    manager = await createDeepa('MANAGER', boss.id);
    bossCookie = await sessionFor(boss);
    managerCookie = await sessionFor(manager);
  });

  afterAll(async () => {
    await prisma.clientProspectChange.deleteMany({
      where: { prospect: { agencyId } },
    });
    await prisma.clientProspect.deleteMany({ where: { agencyId } });
    await prisma.clientInquiry.deleteMany({ where: { agencyId } });
    await prisma.clientInquiryRoute.deleteMany({ where: { agencyId } });
    await prisma.appSettingChange.deleteMany({ where: { agencyId } });
    await prisma.appSetting.deleteMany({ where: { agencyId } });
    for (const role of [...ROLES].reverse()) {
      await prisma.user.deleteMany({
        where: { id: { in: userIds }, role, reportsToId: { not: null } },
      });
    }
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await deleteOwnAgency(prisma);
    await app.close();
  });

  it('the Owner makes the link, shown once and stored only as its hash; a Manager sees that it exists', async () => {
    const before = await http()
      .get('/api/v1/client-inquiries/public-page')
      .set('Cookie', managerCookie)
      .expect(200);
    expect(before.body).toEqual({ enabled: true, hasLink: false });
    await http()
      .post('/api/v1/client-inquiries/public-page/link')
      .set('Cookie', managerCookie)
      .set('X-Requested-With', 'fetch')
      .expect(403);
    const made = await http()
      .post('/api/v1/client-inquiries/public-page/link')
      .set('Cookie', bossCookie)
      .set('X-Requested-With', 'fetch')
      .expect(201);
    expect(made.body.token).toHaveLength(43);
    expect(made.body.path).toBe(`/inquire/${made.body.token}`);
    token = made.body.token as string;
    const agency = await prisma.agency.findUniqueOrThrow({
      where: { id: agencyId },
    });
    expect(agency.clientInquiryTokenHash).toBe(hashOnboardingToken(token));
    const after = await http()
      .get('/api/v1/client-inquiries/public-page')
      .set('Cookie', managerCookie)
      .expect(200);
    expect(after.body).toEqual({ enabled: true, hasLink: true });
  });

  it('a website visitor sends an inquiry: routed by the Website rule, in the token agency, a prospect opened', async () => {
    await http()
      .put('/api/v1/client-inquiry-routes/WEBSITE')
      .set('Cookie', bossCookie)
      .set('X-Requested-With', 'fetch')
      .send({ assigneeId: manager.id })
      .expect(200);
    const page = await http()
      .get(`/api/v1/public/client-inquiries/${token}`)
      .expect(200);
    expect(page.body).toEqual({ agencyName: 'Deepa Staffing' });

    // Neither the source, a client nor an agency can be sent.
    await submit(token, {
      name: 'Deepa',
      email: 'deepa@example.test',
      message: 'We need 10 drivers.',
      agencyId: '00000000-0000-0000-0000-000000000000',
    }).expect(400);
    // Someone must be able to reply.
    await submit(token, { name: 'Deepa', message: 'Hello' }).expect(400);

    const sent = await submit(token, {
      name: 'Deepa',
      company: 'Deepa Logistics',
      phone: '+91 98765 43210',
      message: 'We need 10 drivers.',
    }).expect(201);
    expect(Object.keys(sent.body)).toEqual(['receivedAt']);

    const stored = await prisma.clientInquiry.findFirstOrThrow({
      where: { agencyId, company: 'Deepa Logistics' },
      include: { prospect: true },
    });
    expect(stored).toMatchObject({
      source: 'WEBSITE',
      assigneeId: manager.id,
      phone: '9876543210',
      clientId: null,
    });
    expect(stored.prospect).toMatchObject({
      ownerId: manager.id,
      stage: 'NEW',
      source: 'WEBSITE',
    });
    const mine = await http()
      .get('/api/v1/client-inquiries?source=WEBSITE')
      .set('Cookie', managerCookie)
      .expect(200);
    expect(mine.body.items.map((i: { id: string }) => i.id)).toContain(
      stored.id,
    );
  });

  it('an unknown token and a form the Owner turned off are the same 404', async () => {
    await http()
      .get(`/api/v1/public/client-inquiries/${'x'.repeat(43)}`)
      .expect(404);
    await http().get('/api/v1/public/client-inquiries/short').expect(404);
    await setForm(false);
    const closed = await http()
      .get(`/api/v1/public/client-inquiries/${token}`)
      .expect(404);
    const unknown = await http()
      .get(`/api/v1/public/client-inquiries/${'y'.repeat(43)}`)
      .expect(404);
    expect(closed.body.message).toBe(unknown.body.message);
    await submit(token, {
      name: 'Deepa',
      email: 'deepa@example.test',
      message: 'Hello',
    }).expect(404);
    await setForm(true);
  });

  it('a new link replaces the old one', async () => {
    const made = await http()
      .post('/api/v1/client-inquiries/public-page/link')
      .set('Cookie', bossCookie)
      .set('X-Requested-With', 'fetch')
      .expect(201);
    await http().get(`/api/v1/public/client-inquiries/${token}`).expect(404);
    token = made.body.token as string;
    await http().get(`/api/v1/public/client-inquiries/${token}`).expect(200);
  });

  it('sending the form is throttled per address with Retry-After', async () => {
    const limit = intakeSubmitsPerIp(app.get(ConfigService));
    let refused: request.Response | undefined;
    for (let i = 0; i <= limit && !refused; i++) {
      const res = await submit(token, {
        name: 'Deepa',
        email: 'deepa@example.test',
        message: `Hello ${i}`,
      });
      if (res.status === 429) refused = res;
      else expect(res.status).toBe(201);
    }
    expect(refused?.headers['retry-after']).toBeTruthy();
  });
});
