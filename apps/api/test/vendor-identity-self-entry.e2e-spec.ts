import { randomInt, randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { ROLES, VENDOR_AGREEMENT_DEFAULT_VERSION } from '@fa/shared';
import request from 'supertest';
import { IntakeThrottle } from './../src/client-onboarding/intake-throttle.js';
import { PrismaService } from './../src/prisma/prisma.service.js';
import {
  IDENTITY_LOCKED_APPROVED,
  IDENTITY_LOCKED_IN_REVIEW,
} from './../src/vendors/vendor-identity.service.js';
import { sendRegistration } from './vendor-registration-fixture.js';
import {
  bootApp,
  createDeepa,
  PASSWORD,
  sessionFor,
  testPasswordHash,
  userIds,
  type TestUser,
} from './helpers.js';

function randomPhone(): string {
  return `7${String(randomInt(0, 1_000_000_000)).padStart(9, '0')}`;
}

const AADHAAR = '234567890123';
const PAN = 'ABCDE1234F';
const COMPANY_PAN = 'ABCDE1234G';
const ACCOUNT = '123456789012';
const BANK = {
  bankAccount: ACCOUNT,
  ifsc: 'hdfc0001234',
  accountHolderName: 'Deepa',
  bankName: 'Deepa Bank',
};

// T-2340 (D-22340): the vendor types its own Aadhaar, PAN and bank numbers on the registration form and, while it may
// still change them, in the portal. They are stored encrypted with a log row, never in a draft, and reach staff masked.
describe('Vendor identity self-entry (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let boss: TestUser;
  let manager: TestUser;
  let bossCookie: string;
  let managerCookie: string;
  let linkToken: string;
  let linkId: string;
  let agreementVersion = VENDOR_AGREEMENT_DEFAULT_VERSION;
  const run = randomUUID().slice(0, 8);
  const vendorIds: string[] = [];

  const http = () => request(app.getHttpServer());
  const get = (cookie: string, path: string) =>
    http().get(`/api/v1${path}`).set('Cookie', cookie);
  const send = (
    method: 'post' | 'put',
    cookie: string,
    path: string,
    body: object = {},
  ) =>
    http()
      [method](`/api/v1${path}`)
      .set('Cookie', cookie)
      .set('X-Requested-With', 'fetch')
      .send(body);
  const form = (extra: Record<string, unknown>) => ({
    acceptedAgreementVersion: agreementVersion,
    vendorType: 'FREELANCER',
    name: `Deepa Self ${run} ${randomUUID().slice(0, 4)}`,
    city: 'Pune',
    contactName: 'Deepa',
    contactPhone: randomPhone(),
    contactEmail: 'deepa@self.test',
    registeredAddress: '12 Station Road, Pune',
    baseState: 'Maharashtra',
    basePin: '411001',
    ...extra,
  });
  const register = (data: Record<string, unknown>) =>
    sendRegistration(
      http()
        .post(`/api/v1/vendor-registration/public/${linkToken}`)
        .set('X-Requested-With', 'fetch'),
      data,
    );

  async function registered(data: Record<string, unknown>): Promise<string> {
    const res = await register(data).expect(201);
    const code = Number(String(res.body.reference).slice(4));
    const vendor = await prisma.vendor.findFirstOrThrow({
      where: { code, registrationLinkId: linkId },
      select: { id: true },
    });
    vendorIds.push(vendor.id);
    return vendor.id;
  }

  async function vendorLogin(email: string): Promise<string> {
    const login = await http()
      .post('/api/v1/vendor-portal/auth/login')
      .set('X-Requested-With', 'fetch')
      .send({ email, password: PASSWORD })
      .expect(200);
    return (login.headers['set-cookie'] as unknown as string[])
      .find((h) => h.startsWith('fa_vendor_session='))!
      .split(';')[0];
  }

  /** The vendor's main login and one recruiter seat, as staff and the main login make them. */
  async function logins(vendorId: string) {
    const passwordHash = await testPasswordHash();
    const email = `deepa.self.${randomUUID()}@vendor.test`;
    const seatEmail = `deepa.selfseat.${randomUUID()}@vendor.test`;
    const main = await prisma.vendorUser.create({
      data: {
        vendorId,
        email,
        passwordHash,
        isMain: true,
        createdById: manager.id,
      },
      select: { id: true },
    });
    await prisma.vendorUser.create({
      data: {
        vendorId,
        email: seatEmail,
        passwordHash,
        name: 'Deepa Seat',
        createdByVendorUserId: main.id,
      },
    });
    return {
      userId: main.id,
      cookie: await vendorLogin(email),
      seatCookie: await vendorLogin(seatEmail),
    };
  }

  beforeAll(async () => {
    ({ app, prisma } = await bootApp({
      overrides: [{ provide: IntakeThrottle, useValue: { hit: () => {} } }],
    }));
    boss = await createDeepa('BOSS');
    manager = await createDeepa('MANAGER', boss.id);
    [bossCookie, managerCookie] = await Promise.all(
      [boss, manager].map((u) => sessionFor(u)),
    );
    agreementVersion =
      (
        await prisma.vendorAgreementTerm.findFirst({
          orderBy: { version: 'desc' },
          select: { version: true },
        })
      )?.version ?? VENDOR_AGREEMENT_DEFAULT_VERSION;
    const link = await send(
      'post',
      managerCookie,
      '/vendor-registration/links',
      {
        label: 'Deepa self entry',
      },
    ).expect(201);
    linkToken = link.body.token;
    linkId = link.body.id;
  });

  afterAll(async () => {
    const vendors = await prisma.vendor.findMany({
      where: {
        OR: [{ id: { in: vendorIds } }, { registrationLinkId: linkId }],
      },
      select: { id: true },
    });
    const ids = vendors.map((v) => v.id);
    await prisma.vendorIdentityEvent.deleteMany({
      where: { vendorId: { in: ids } },
    });
    await prisma.vendorIdentity.deleteMany({
      where: { vendorId: { in: ids } },
    });
    await prisma.vendorAgreementAcceptance.deleteMany({
      where: { vendorId: { in: ids } },
    });
    await prisma.vendorUser.deleteMany({
      where: { vendorId: { in: ids }, isMain: false },
    });
    await prisma.vendorUser.deleteMany({ where: { vendorId: { in: ids } } });
    await prisma.vendorOnboardingDraft.deleteMany({
      where: { registrationLinkId: linkId },
    });
    await prisma.vendor.deleteMany({ where: { id: { in: ids } } });
    await prisma.vendorRegistrationLink.deleteMany({ where: { id: linkId } });
    for (const role of [...ROLES].reverse()) {
      await prisma.user.deleteMany({
        where: { id: { in: userIds }, role, reportsToId: { not: null } },
      });
    }
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await app.close();
  });

  it('stores the numbers typed at registration encrypted, shows them to staff masked and lets the Owner and Manager reveal them', async () => {
    const id = await registered(
      form({ aadhaar: AADHAAR, pan: PAN.toLowerCase(), ...BANK }),
    );

    const masked = await get(managerCookie, `/vendors/${id}/identity`).expect(
      200,
    );
    expect(masked.body).toMatchObject({
      aadhaar: 'XXXX XXXX 0123',
      pan: 'XXXXXX234F',
      companyPan: null,
      bankAccount: 'XXXXXX9012',
      ifsc: 'HDFC0001234',
      accountHolderName: 'Deepa',
      bankName: 'Deepa Bank',
    });
    expect(JSON.stringify(masked.body)).not.toContain(AADHAAR);

    const aadhaar = await send(
      'post',
      bossCookie,
      `/vendors/${id}/identity/reveal`,
      { field: 'AADHAAR' },
    ).expect(200);
    expect(aadhaar.body.value).toBe(AADHAAR);
    const pan = await send(
      'post',
      managerCookie,
      `/vendors/${id}/identity/reveal`,
      { field: 'PAN' },
    ).expect(200);
    expect(pan.body.value).toBe(PAN);

    // Ciphertext and a blind index only: no clear number in the row.
    const row = await prisma.vendorIdentity.findUniqueOrThrow({
      where: { vendorId: id },
    });
    expect(JSON.stringify(row)).not.toContain(PAN);
    expect(JSON.stringify(row)).not.toContain(ACCOUNT);
    expect(row.panBlind).not.toBeNull();
    expect(row).toMatchObject({
      updatedById: manager.id,
      updatedByVendorUserId: null,
    });

    // One REGISTERED row per field, with the link's staff actor (no login exists yet).
    const events = await prisma.vendorIdentityEvent.findMany({
      where: { vendorId: id, kind: 'REGISTERED' },
      select: { field: true, actorId: true, vendorUserId: true },
    });
    expect(events.map((e) => e.field).sort()).toEqual(
      [
        'AADHAAR',
        'ACCOUNT_HOLDER_NAME',
        'BANK_ACCOUNT',
        'BANK_NAME',
        'IFSC',
        'PAN',
      ].sort(),
    );
    expect(
      events.every((e) => e.actorId === manager.id && e.vendorUserId === null),
    ).toBe(true);
  });

  it('refuses a number the vendor type is not asked for, or a mistyped one, and keeps them optional', async () => {
    const wrongType = await register(form({ companyPan: COMPANY_PAN }));
    expect(wrongType.status).toBe(400);
    expect(wrongType.body.message).toBe(
      'A freelancer gives their own Aadhaar, PAN and bank details only.',
    );
    const agencyOwn = await register(
      form({ vendorType: 'AGENCY', authorizedPersonName: 'Deepa', pan: PAN }),
    );
    expect(agencyOwn.status).toBe(201);
    const code = Number(String(agencyOwn.body.reference).slice(4));
    vendorIds.push(
      (
        await prisma.vendor.findFirstOrThrow({
          where: { code, registrationLinkId: linkId },
          select: { id: true },
        })
      ).id,
    );
    const mistyped = await register(form({ pan: '12345' }));
    expect(mistyped.status).toBe(400);
    expect(mistyped.body.fields.pan).toEqual([
      'Enter the PAN as 5 letters, 4 digits and 1 letter.',
    ]);
    // None typed: the registration still goes through, with no identity row.
    const none = await registered(form({}));
    expect(
      await prisma.vendorIdentity.findUnique({ where: { vendorId: none } }),
    ).toBeNull();
  });

  it('never stores a number in a saved registration form', async () => {
    const drafts = `/api/v1/vendor-registration/public/${linkToken}/drafts`;
    const refused = await http()
      .post(drafts)
      .set('X-Requested-With', 'fetch')
      .send({ data: { name: 'Deepa Draft', pan: PAN, bankAccount: ACCOUNT } });
    expect(refused.status).toBe(400);
    await http()
      .post(drafts)
      .set('X-Requested-With', 'fetch')
      .send({ data: { name: 'Deepa Draft', vendorType: 'FREELANCER' } })
      .expect(201);
    const rows = await prisma.vendorOnboardingDraft.findMany({
      where: { registrationLinkId: linkId },
      select: { data: true },
    });
    expect(rows).toHaveLength(1);
    const text = JSON.stringify(rows);
    expect(text).not.toContain(PAN);
    expect(text).not.toContain(ACCOUNT);
  });

  it('lets the main login read its details masked and change them only while it may', async () => {
    const id = await registered(form({ aadhaar: AADHAAR }));
    const v = await logins(id);

    const first = await get(v.cookie, '/vendor-portal/identity').expect(200);
    expect(first.headers['cache-control']).toBe('no-store');
    expect(first.body).toEqual({
      vendorType: 'FREELANCER',
      editable: true,
      lockedReason: null,
      aadhaar: 'XXXX XXXX 0123',
      pan: null,
      companyPan: null,
      bankAccount: null,
      authorizedPersonName: null,
      bankName: null,
      ifsc: null,
      accountHolderName: null,
    });

    // A seat never sees or changes them.
    await get(v.seatCookie, '/vendor-portal/identity').expect(403);
    await send('put', v.seatCookie, '/vendor-portal/identity', {
      pan: PAN,
    }).expect(403);
    // A staff session is not a vendor session.
    await get(managerCookie, '/vendor-portal/identity').expect(401);

    // Submit for approval waits for the numbers of its type.
    const check = await get(v.cookie, '/vendor-portal/verification').expect(
      200,
    );
    expect(check.body.submission.identity).toEqual([
      { label: 'Aadhaar number', ready: true },
      { label: 'PAN', ready: false },
      { label: 'Bank account number', ready: false },
      { label: 'IFSC code', ready: false },
      { label: 'Account holder name', ready: false },
      { label: 'Bank name', ready: false },
    ]);
    expect(check.body.submission.canSubmit).toBe(false);

    const wrongType = await send('put', v.cookie, '/vendor-portal/identity', {
      companyPan: COMPANY_PAN,
    });
    expect(wrongType.status).toBe(400);
    const gstin = await send('put', v.cookie, '/vendor-portal/identity', {
      gstin: '27AAPFU0939F1ZV',
    });
    expect(gstin.status).toBe(400);

    const saved = await send('put', v.cookie, '/vendor-portal/identity', {
      pan: PAN,
      ...BANK,
    }).expect(200);
    expect(saved.body).toMatchObject({
      pan: 'XXXXXX234F',
      bankAccount: 'XXXXXX9012',
      ifsc: 'HDFC0001234',
    });
    expect(JSON.stringify(saved.body)).not.toContain(PAN);
    const byVendor = await prisma.vendorIdentityEvent.findMany({
      where: { vendorId: id, kind: 'CHANGED' },
      select: { actorId: true, vendorUserId: true },
    });
    expect(byVendor).toHaveLength(5);
    expect(
      byVendor.every((e) => e.actorId === null && e.vendorUserId === v.userId),
    ).toBe(true);
    expect(
      await prisma.vendorIdentity.findUniqueOrThrow({
        where: { vendorId: id },
        select: { updatedById: true, updatedByVendorUserId: true },
      }),
    ).toEqual({ updatedById: null, updatedByVendorUserId: v.userId });
    const ready = await get(v.cookie, '/vendor-portal/verification').expect(
      200,
    );
    expect(
      ready.body.submission.identity.every((i: { ready: boolean }) => i.ready),
    ).toBe(true);

    // Staff see the vendor's numbers masked.
    const staff = await get(managerCookie, `/vendors/${id}/identity`).expect(
      200,
    );
    expect(staff.body.pan).toBe('XXXXXX234F');

    // Under review with no correction asked: locked.
    await prisma.vendor.update({
      where: { id },
      data: { verificationStatus: 'PENDING_REVIEW' },
    });
    const inReview = await send('put', v.cookie, '/vendor-portal/identity', {
      pan: 'ABCDE9999F',
    });
    expect(inReview.status).toBe(409);
    expect(inReview.body.message).toBe(IDENTITY_LOCKED_IN_REVIEW);
    const lockedRead = await get(v.cookie, '/vendor-portal/identity').expect(
      200,
    );
    expect(lockedRead.body).toMatchObject({
      editable: false,
      lockedReason: IDENTITY_LOCKED_IN_REVIEW,
    });

    // A correction asked on the tax step opens it again; the change puts the step back to Not checked.
    await send('post', managerCookie, `/vendors/${id}/verification/steps`, {
      step: 'TAX',
      result: 'FAILED',
      note: 'Deepa: PAN does not match the card.',
    }).expect(200);
    await send('put', v.cookie, '/vendor-portal/identity', {
      pan: 'ABCDE9999F',
    }).expect(200);
    const step = await prisma.vendorVerificationStep.findFirstOrThrow({
      where: { vendorId: id, step: 'TAX' },
      select: { status: true },
    });
    expect(step.status).toBe('PENDING');

    // Approved: locked for good.
    await prisma.vendor.update({
      where: { id },
      data: { verificationStatus: 'APPROVED' },
    });
    const approved = await send('put', v.cookie, '/vendor-portal/identity', {
      pan: PAN,
    });
    expect(approved.status).toBe(409);
    expect(approved.body.message).toBe(IDENTITY_LOCKED_APPROVED);
  });

  it('holds exactly one actor on every log row (CHECK)', async () => {
    const id = vendorIds[0];
    const login = await prisma.vendorUser.findFirst({
      where: { vendorId: { in: vendorIds }, isMain: true },
      select: { id: true },
    });
    await expect(
      prisma.vendorIdentityEvent.create({
        data: {
          vendorId: id,
          field: 'PAN',
          kind: 'CHANGED',
          actorId: manager.id,
          vendorUserId: login!.id,
        },
      }),
    ).rejects.toThrow();
    await expect(
      prisma.vendorIdentityEvent.create({
        data: { vendorId: id, field: 'PAN', kind: 'CHANGED' },
      }),
    ).rejects.toThrow();
  });
});
