import { randomInt } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { ROLES, VENDOR_AGREEMENT_DEFAULT_VERSION } from '@fa/shared';
import request from 'supertest';
import { IntakeThrottle } from './../src/client-onboarding/intake-throttle.js';
import {
  hashOnboardingToken,
  newOnboardingToken,
} from './../src/client-onboarding/onboarding-token.js';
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

/** The agreement version in force when the file starts (T-1702); no spec publishes one. */
let agreementVersion = VENDOR_AGREEMENT_DEFAULT_VERSION;

const body = (
  extra: Record<string, unknown> = {},
): Record<string, unknown> => ({
  acceptedAgreementVersion: agreementVersion,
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
    agreementVersion =
      (
        await prisma.vendorAgreementTerm.findFirst({
          orderBy: { version: 'desc' },
          select: { version: true },
        })
      )?.version ?? VENDOR_AGREEMENT_DEFAULT_VERSION;
  });

  afterAll(async () => {
    await prisma.vendorAgreementAcceptance.deleteMany({
      where: { vendor: { agencyId } },
    });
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

  it('the Owner makes the link, shown once and stored only as its hash; Managers see that it exists; a TL may not', async () => {
    const before = await get(
      managerCookie,
      '/vendor-registration/public-page',
    ).expect(200);
    expect(before.body).toEqual({ enabled: true, hasLink: false });
    // Only the Owner makes it (T-2090, D-2200).
    await http()
      .post('/api/v1/vendor-registration/public-page/link')
      .set('Cookie', managerCookie)
      .set('X-Requested-With', 'fetch')
      .expect(403);
    const made = await http()
      .post('/api/v1/vendor-registration/public-page/link')
      .set('Cookie', bossCookie)
      .set('X-Requested-With', 'fetch')
      .expect(201);
    expect(made.body.token).toHaveLength(43);
    expect(made.body.path).toBe(`/vendor-join/${made.body.token}`);
    token = made.body.token as string;
    // At rest only the SHA-256 is kept, never the token.
    const stored = await prisma.agency.findUniqueOrThrow({
      where: { id: agencyId },
      select: { vendorRegistrationTokenHash: true },
    });
    expect(stored.vendorRegistrationTokenHash).toBe(
      hashOnboardingToken(token),
    );
    expect(stored.vendorRegistrationTokenHash).not.toContain(token);
    // A read never gives the token back.
    const again = await get(bossCookie, '/vendor-registration/public-page');
    expect(again.body).toEqual({ enabled: true, hasLink: true });
    await get(tlCookie, '/vendor-registration/public-page').expect(403);
  });

  it('a new link replaces the old one, which stops working', async () => {
    const make = () =>
      http()
        .post('/api/v1/vendor-registration/public-page/link')
        .set('Cookie', bossCookie)
        .set('X-Requested-With', 'fetch')
        .expect(201);
    const old = (await make()).body.token as string;
    await http().get(`/api/v1/vendor-registration/agency/${old}`).expect(200);
    token = (await make()).body.token as string;
    expect(token).not.toBe(old);
    await http().get(`/api/v1/vendor-registration/agency/${old}`).expect(404);
    await http().get(`/api/v1/vendor-registration/agency/${token}`).expect(200);
  });

  it('a bad token is refused before any file is read', async () => {
    // A file over the 2 MB cap: had the upload been read first, the answer would be the 400 for its size.
    const big = [
      { field: 'aadhaar', bytes: Buffer.alloc(3 * 1024 * 1024), name: 'a.pdf' },
    ];
    for (const path of [
      `/api/v1/vendor-registration/agency/${newOnboardingToken()}`,
      `/api/v1/vendor-registration/public/${newOnboardingToken()}`,
    ]) {
      const res = await sendRegistration(
        http().post(path).set('X-Requested-With', 'fetch'),
        body(),
        big,
      );
      expect(res.status).toBe(404);
    }
    // The same file to the real page is read and refused for its size.
    const read = await sendRegistration(
      http()
        .post(`/api/v1/vendor-registration/agency/${token}`)
        .set('X-Requested-With', 'fetch'),
      body(),
      big,
    );
    expect(read.status).toBe(400);
  });

  it('a vendor registers on the page: source PUBLIC_LINK, managed by the Owner, in review', async () => {
    const info = await http()
      .get(`/api/v1/vendor-registration/agency/${token}`)
      .expect(200);
    expect(info.body).toMatchObject({
      agencyName: 'Deepa Staffing',
      agreement: { version: agreementVersion },
    });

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
    // The agreement ticked on the form counts: the vendor is Active on it (T-1702, D-2201).
    expect(listed.body.items[0].agreementState).toBe('ACTIVE');
  });

  it('refuses fields only staff set and bad input', async () => {
    await register(token, body({ payoutDays: 30 })).expect(400);
    await register(token, body({ ownerId: boss.id })).expect(400);
    await register(token, body({ basePin: '012345' })).expect(400);
    await register(
      token,
      body({ acceptedAgreementVersion: undefined }),
    ).expect(400);
    await register(
      token,
      body({ acceptedAgreementVersion: agreementVersion + 1 }),
    ).expect(409);
    await http()
      .post(`/api/v1/vendor-registration/agency/${token}`)
      .send(body())
      .expect(403);
  });

  it('the Owner turns the page off: one 404 like an unknown token; on again reopens it', async () => {
    await setPage(false).expect(200);
    const page = await get(bossCookie, '/vendor-registration/public-page');
    expect(page.body).toEqual({ enabled: false, hasLink: true });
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
