import { randomInt } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { ROLES } from '@fa/shared';
import request from 'supertest';
import { IntakeThrottle } from './../src/client-onboarding/intake-throttle.js';
import { newOnboardingToken } from './../src/client-onboarding/onboarding-token.js';
import { PrismaService } from './../src/prisma/prisma.service.js';
import { sendRegistration } from './vendor-registration-fixture.js';
import {
  bootApp,
  createDeepa,
  deleteOwnAgency,
  sessionFor,
  useOwnAgency,
  userIds,
  type TestUser,
} from './helpers.js';

const randomPhone = () =>
  `6${String(randomInt(0, 1_000_000_000)).padStart(9, '0')}`;

const body = (
  extra: Record<string, unknown> = {},
): Record<string, unknown> => ({
  vendorType: 'FREELANCER',
  name: 'Deepa Public Page',
  city: 'Pune',
  contactName: 'Deepa',
  contactPhone: randomPhone(),
  contactEmail: 'deepa@public.test',
  registeredAddress: '12 Station Road, Pune',
  baseState: 'Maharashtra',
  basePin: '411001',
  ...extra,
});

// T-2049 (D-2141): every agency has an always-on public vendor registration page. Its token resolves the agency, a
// vendor registered there has source PUBLIC_LINK and is managed by the agency's Owner, and the Owner's
// `vendors.publicRegistration` setting closes the page (one 404 like an unknown token).
describe('Vendor public registration page (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let agencyId: string;
  let boss: TestUser;
  let bossCookie: string;
  let managerCookie: string;
  let tlCookie: string;
  let token: string;

  const http = () => request(app.getHttpServer());
  const get = (cookie: string, path: string) =>
    http().get(`/api/v1${path}`).set('Cookie', cookie);
  const setPage = (on: boolean) =>
    http()
      .put('/api/v1/settings/app/vendors.publicRegistration')
      .set('Cookie', bossCookie)
      .set('X-Requested-With', 'fetch')
      .send({ value: on });
  const register = (t: string, data: Record<string, unknown>) =>
    sendRegistration(
      http()
        .post(`/api/v1/vendor-registration/agency/${t}`)
        .set('X-Requested-With', 'fetch'),
      data,
    );

  beforeAll(async () => {
    ({ app, prisma } = await bootApp({
      overrides: [{ provide: IntakeThrottle, useValue: { hit: () => {} } }],
    }));
    agencyId = await useOwnAgency();
    boss = await createDeepa('BOSS');
    const manager = await createDeepa('MANAGER', boss.id);
    const tl = await createDeepa('TL', manager.id);
    [bossCookie, managerCookie, tlCookie] = await Promise.all(
      [boss, manager, tl].map((u) => sessionFor(u)),
    );
  });

  afterAll(async () => {
    await prisma.vendor.deleteMany({ where: { agencyId } });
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

  it('staff read one stable link per agency; a TL may not', async () => {
    const first = await get(
      managerCookie,
      '/vendor-registration/public-page',
    ).expect(200);
    expect(first.body.enabled).toBe(true);
    expect(first.body.token).toHaveLength(43);
    expect(first.body.path).toBe(`/vendor-join/${first.body.token}`);
    const again = await get(bossCookie, '/vendor-registration/public-page');
    expect(again.body.token).toBe(first.body.token);
    token = first.body.token as string;
    await get(tlCookie, '/vendor-registration/public-page').expect(403);
  });

  it('a vendor registers on the page: source PUBLIC_LINK, managed by the Owner, in review', async () => {
    const info = await http()
      .get(`/api/v1/vendor-registration/agency/${token}`)
      .expect(200);
    expect(info.body).toEqual({ agencyName: 'Deepa Staffing' });

    const reg = await register(token, body()).expect(201);
    expect(Object.keys(reg.body)).toEqual(['reference']);
    const row = await prisma.vendor.findFirstOrThrow({
      where: { agencyId, name: 'Deepa Public Page' },
      select: {
        registrationSource: true,
        registrationLinkId: true,
        verificationStatus: true,
        ownerId: true,
        createdById: true,
      },
    });
    expect(row).toEqual({
      registrationSource: 'PUBLIC_LINK',
      registrationLinkId: null,
      verificationStatus: 'PENDING_REVIEW',
      ownerId: boss.id,
      createdById: boss.id,
    });
    const listed = await get(
      bossCookie,
      '/vendors?q=Deepa%20Public%20Page',
    ).expect(200);
    expect(listed.body.items[0].registrationSource).toBe('PUBLIC_LINK');
  });

  it('refuses fields only staff set and bad input', async () => {
    await register(token, body({ payoutDays: 30 })).expect(400);
    await register(token, body({ ownerId: boss.id })).expect(400);
    await register(token, body({ basePin: '012345' })).expect(400);
    await http()
      .post(`/api/v1/vendor-registration/agency/${token}`)
      .send(body())
      .expect(403);
  });

  it('the Owner turns the page off: one 404 like an unknown token; on again reopens it', async () => {
    await setPage(false).expect(200);
    const page = await get(bossCookie, '/vendor-registration/public-page');
    expect(page.body).toMatchObject({ enabled: false, token });
    await http().get(`/api/v1/vendor-registration/agency/${token}`).expect(404);
    await register(token, body({ name: 'Deepa Closed' })).expect(404);
    await http()
      .get(`/api/v1/vendor-registration/agency/${newOnboardingToken()}`)
      .expect(404);
    await http().get('/api/v1/vendor-registration/agency/short').expect(404);
    // Only the Owner flips the switch.
    await http()
      .put('/api/v1/settings/app/vendors.publicRegistration')
      .set('Cookie', managerCookie)
      .set('X-Requested-With', 'fetch')
      .send({ value: true })
      .expect(403);
    await setPage(true).expect(200);
    await http().get(`/api/v1/vendor-registration/agency/${token}`).expect(200);
  });
});
