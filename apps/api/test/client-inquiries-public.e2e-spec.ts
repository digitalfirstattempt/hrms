import { INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ROLES } from '@fa/shared';
import request from 'supertest';
import { intakeSubmitsPerIp } from './../src/client-onboarding/intake-throttle.js';
import { hashOnboardingToken } from './../src/client-onboarding/onboarding-token.js';
import { jwtSecret } from './../src/auth/session.js';
import {
  INQUIRY_STAMP_STALE,
  INQUIRY_TOO_FAST,
  inquiryFormStamp,
} from './../src/client-prospects/inquiry-form-stamp.js';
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
  // A form opened five seconds ago (T-2116): past the minimum fill time, signed like the page's own stamp.
  const stamp = (path: string, ageMs = 5_000) =>
    inquiryFormStamp(
      jwtSecret(app.get(ConfigService)),
      hashOnboardingToken(path),
      Date.now() - ageMs,
    );
  const submit = (path: string, body: object) =>
    http()
      .post(`/api/v1/public/client-inquiries/${path}`)
      .set('X-Requested-With', 'fetch')
      .send({ formStamp: stamp(path), ...body });
  const setForm = (on: boolean) =>
    http()
      .put('/api/v1/settings/app/clients.publicInquiries')
      .set('Cookie', bossCookie)
      .set('X-Requested-With', 'fetch')
      .send({ value: on })
      .expect(200);

  beforeAll(async () => {
    // This file sends more forms than the shipped five an hour per address.
    process.env.INTAKE_SUBMITS_PER_IP = '30';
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
    await prisma.clientInquiryRouteChange.deleteMany({ where: { agencyId } });
    await prisma.clientInquiryRoute.deleteMany({ where: { agencyId } });
    await prisma.notification.deleteMany({
      where: { userId: { in: userIds } },
    });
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
    expect(page.body).toEqual({
      agencyName: 'Deepa Staffing',
      formStamp: expect.stringMatching(/^\d+\.[\w-]{43}$/),
    });
    // The Owner named the Manager on the Website rule: one notice for the rule.
    const ruleNotices = await prisma.notification.findMany({
      where: { userId: manager.id, kind: 'CLIENT_INQUIRY_ROUTED' },
    });
    expect(ruleNotices.map((n) => n.message)).toEqual([
      'You now handle client inquiries with source Website.',
    ]);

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
    // The person it was routed to is told (T-2116).
    const notice = await prisma.notification.findFirstOrThrow({
      where: { userId: manager.id, kind: 'CLIENT_INQUIRY_ROUTED' },
      orderBy: { createdAt: 'desc' },
    });
    expect(notice.message).toBe(
      'A client inquiry from Deepa Logistics (source Website) was routed to you. Its prospect is yours.',
    );
    const mine = await http()
      .get('/api/v1/client-inquiries?source=WEBSITE')
      .set('Cookie', managerCookie)
      .expect(200);
    expect(mine.body.items.map((i: { id: string }) => i.id)).toContain(
      stored.id,
    );
  });

  it('spam: a filled hidden field is answered but stored nowhere; a form sent too fast, forged or stale is refused (T-2116)', async () => {
    const count = () => prisma.clientInquiry.count({ where: { agencyId } });
    const before = await count();
    const body = {
      name: 'Deepa',
      email: 'deepa.spam@example.test',
      message: 'Cheap backlinks',
    };
    const trapped = await submit(token, {
      ...body,
      website: 'http://spam.example',
    }).expect(201);
    expect(Object.keys(trapped.body)).toEqual(['receivedAt']);
    const fast = await submit(token, {
      ...body,
      formStamp: stamp(token, 500),
    }).expect(400);
    expect(fast.body.message).toBe(INQUIRY_TOO_FAST);
    for (const formStamp of [
      `${Date.now() - 5_000}.${'A'.repeat(43)}`,
      stamp(token, 25 * 60 * 60 * 1000),
      stamp('z'.repeat(43)),
    ]) {
      const res = await submit(token, { ...body, formStamp }).expect(400);
      expect(res.body.message).toBe(INQUIRY_STAMP_STALE);
    }
    // No stamp at all is a field error.
    await http()
      .post(`/api/v1/public/client-inquiries/${token}`)
      .set('X-Requested-With', 'fetch')
      .send(body)
      .expect(400);
    expect(await count()).toBe(before);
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
