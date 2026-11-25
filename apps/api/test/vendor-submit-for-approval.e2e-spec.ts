import { randomInt, randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { ROLES, VENDOR_AGREEMENT_REQUIRED } from '@fa/shared';
import request from 'supertest';
import { PrismaService } from './../src/prisma/prisma.service.js';
import {
  bootApp,
  createDeepa,
  deleteAgencySubscriptions,
  PASSWORD,
  sessionFor,
  testPasswordHash,
  userIds,
} from './helpers.js';

type TestUser = { id: string; email: string };

function randomPhone(): string {
  return `8${String(randomInt(0, 1_000_000_000)).padStart(9, '0')}`;
}

const NOT_SUBMITTED =
  'This vendor has not submitted for approval yet. It can be reviewed once it does.';

// T-2067 (D-2290): a self-registered vendor starts Not submitted and stays out of staff review until its main login
// presses Submit for approval, which the API allows only with every document of its type in and the agreement accepted.
describe('Vendor Submit for approval (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  const http = () => request(app.getHttpServer());
  const run = randomUUID().slice(0, 8);
  let agencyId: string;
  let boss: TestUser;
  let manager: TestUser;
  let bossCookie: string;
  let managerCookie: string;
  const vendorIds: string[] = [];

  const get = (cookie: string, path: string) =>
    http().get(`/api/v1${path}`).set('Cookie', cookie);
  const post = (cookie: string, path: string, body: object = {}) =>
    http()
      .post(`/api/v1${path}`)
      .set('Cookie', cookie)
      .set('X-Requested-With', 'fetch')
      .send(body);

  /** A vendor as a registration leaves it: Not submitted, no acceptance, with a main login (and a seat). */
  async function registered(
    label: string,
    vendorType: 'FREELANCER' | 'AGENCY' = 'FREELANCER',
  ) {
    const passwordHash = await testPasswordHash();
    const email = `deepa.submit.${randomUUID()}@agency.test`;
    const seatEmail = `deepa.seat.${randomUUID()}@agency.test`;
    const vendor = await prisma.vendor.create({
      data: {
        agencyId,
        name: `Deepa ${run} ${label}`,
        city: 'Pune',
        contactName: 'Deepa',
        contactPhone: randomPhone(),
        ownerId: manager.id,
        createdById: manager.id,
        vendorType,
        registrationSource: 'SHARED_LINK',
        verificationStatus: 'NOT_SUBMITTED',
        logins: {
          create: {
            email,
            passwordHash,
            isMain: true,
            createdById: manager.id,
          },
        },
      },
      select: { id: true, logins: { select: { id: true } } },
    });
    await prisma.vendorUser.create({
      data: {
        vendorId: vendor.id,
        email: seatEmail,
        passwordHash,
        isMain: false,
        name: 'Deepa Seat',
        createdByVendorUserId: vendor.logins[0].id,
      },
    });
    vendorIds.push(vendor.id);
    return {
      id: vendor.id,
      cookie: await vendorLogin(email),
      seatCookie: await vendorLogin(seatEmail),
    };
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

  const sendDocument = (
    vendorId: string,
    kind: 'IDENTITY_PROOF' | 'PAN_CARD' | 'BANK_PROOF' | 'OTHER',
    label: string,
    status: 'SUBMITTED' | 'ACCEPTED' | 'CORRECTION_NEEDED' = 'SUBMITTED',
  ) =>
    prisma.vendorDocumentRequest.create({
      data: { vendorId, kind, label, status, createdById: manager.id },
      select: { id: true },
    });

  /** The identity, tax and bank numbers of the type, typed by the main login (T-2340, D-22340). */
  async function typeIdentity(
    cookie: string,
    vendorType: 'FREELANCER' | 'AGENCY' = 'FREELANCER',
  ) {
    const bank = {
      bankAccount: '123456789012',
      ifsc: 'HDFC0001234',
      accountHolderName: 'Deepa',
      bankName: 'Deepa Bank',
    };
    await http()
      .put('/api/v1/vendor-portal/identity')
      .set('Cookie', cookie)
      .set('X-Requested-With', 'fetch')
      .send(
        vendorType === 'FREELANCER'
          ? { aadhaar: '234567890123', pan: 'ABCDE1234F', ...bank }
          : {
              companyPan: 'ABCDE1234G',
              authorizedPersonName: 'Deepa',
              aadhaar: '234567890123',
              pan: 'ABCDE1234F',
              ...bank,
            },
      )
      .expect(200);
  }

  async function accept(cookie: string) {
    const agreement = await get(cookie, '/vendor-portal/agreement').expect(200);
    await post(cookie, '/vendor-portal/agreement', {
      version: agreement.body.currentVersion,
    }).expect(201);
  }

  beforeAll(async () => {
    ({ app, prisma } = await bootApp());
    agencyId = (
      await prisma.agency.create({ data: { name: `Deepa Submit ${run}` } })
    ).id;
    boss = await createDeepa('BOSS', null, { agencyId });
    manager = await createDeepa('MANAGER', boss.id, { agencyId });
    bossCookie = await sessionFor(boss);
    managerCookie = await sessionFor(manager);
  });

  afterAll(async () => {
    await prisma.vendorIdentityEvent.deleteMany({
      where: { vendorId: { in: vendorIds } },
    });
    await prisma.vendorIdentity.deleteMany({
      where: { vendorId: { in: vendorIds } },
    });
    await prisma.vendorAgreementAcceptance.deleteMany({
      where: { vendorId: { in: vendorIds } },
    });
    await prisma.vendorUser.deleteMany({
      where: { vendorId: { in: vendorIds }, isMain: false },
    });
    await prisma.vendorUser.deleteMany({
      where: { vendorId: { in: vendorIds } },
    });
    await prisma.vendor.deleteMany({ where: { id: { in: vendorIds } } });
    for (const role of [...ROLES].reverse()) {
      await prisma.user.deleteMany({
        where: { id: { in: userIds }, role, reportsToId: { not: null } },
      });
    }
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await deleteAgencySubscriptions(prisma, [agencyId]);
    await prisma.agency.deleteMany({ where: { id: agencyId } });
    await app.close();
  });

  it('lists what is missing, refuses a submit without it, then lands in Pending review once', async () => {
    const v = await registered('freelancer');
    const first = await get(v.cookie, '/vendor-portal/verification').expect(
      200,
    );
    expect(first.body).toMatchObject({
      status: 'NOT_SUBMITTED',
      onboardingState: 'NOT_SUBMITTED',
      submission: {
        documents: [
          { label: 'Aadhaar card', ready: false },
          { label: 'PAN card', ready: false },
          { label: 'Bank proof (cancelled cheque or statement)', ready: false },
        ],
        agreementAccepted: false,
        canSubmit: false,
      },
    });

    const none = await post(v.cookie, '/vendor-portal/verification/submit');
    expect(none.status).toBe(409);
    expect(none.body.message).toBe(
      'Upload Aadhaar card, PAN card, Bank proof (cancelled cheque or statement) before you submit for approval.',
    );

    // A file sent back for correction is missing again.
    await sendDocument(v.id, 'IDENTITY_PROOF', 'Aadhaar card', 'ACCEPTED');
    await sendDocument(v.id, 'PAN_CARD', 'PAN card');
    const bank = await sendDocument(
      v.id,
      'BANK_PROOF',
      'Bank proof (cancelled cheque or statement)',
      'CORRECTION_NEEDED',
    );
    const partial = await post(v.cookie, '/vendor-portal/verification/submit');
    expect(partial.status).toBe(409);
    expect(partial.body.message).toBe(
      'Upload Bank proof (cancelled cheque or statement) before you submit for approval.',
    );
    await prisma.vendorDocumentRequest.update({
      where: { id: bank.id },
      data: { status: 'SUBMITTED' },
    });

    // Every document in, the agreement not accepted yet.
    const noAgreement = await post(
      v.cookie,
      '/vendor-portal/verification/submit',
    );
    expect(noAgreement.status).toBe(409);
    expect(noAgreement.body.message).toBe(VENDOR_AGREEMENT_REQUIRED);
    expect(
      (
        await prisma.vendor.findUniqueOrThrow({
          where: { id: v.id },
          select: { verificationStatus: true },
        })
      ).verificationStatus,
    ).toBe('NOT_SUBMITTED');

    await accept(v.cookie);
    // T-2340 (D-22340): the numbers of the type are needed too.
    const untyped = await post(v.cookie, '/vendor-portal/verification/submit');
    expect(untyped.status).toBe(409);
    expect(untyped.body.message).toBe(
      'Enter Aadhaar number, PAN, Bank account number, IFSC code, Account holder name, Bank name under Your details before you submit for approval.',
    );
    await typeIdentity(v.cookie);
    const ready = await get(v.cookie, '/vendor-portal/verification').expect(
      200,
    );
    expect(ready.body.submission).toMatchObject({
      agreementAccepted: true,
      canSubmit: true,
    });

    const done = await post(
      v.cookie,
      '/vendor-portal/verification/submit',
    ).expect(201);
    expect(done.body).toMatchObject({
      status: 'PENDING_REVIEW',
      onboardingState: 'SUBMITTED',
      submission: null,
    });
    const events = await prisma.vendorVerificationEvent.findMany({
      where: { vendorId: v.id },
      select: { kind: true, fromStatus: true, toStatus: true, actorId: true },
    });
    expect(events).toEqual([
      {
        kind: 'SUBMITTED',
        fromStatus: 'NOT_SUBMITTED',
        toStatus: 'PENDING_REVIEW',
        actorId: null,
      },
    ]);
    // Staff see the vendor's own submission in the log, with no person.
    const log = await get(
      managerCookie,
      `/vendors/${v.id}/verification/events`,
    ).expect(200);
    expect(log.body.items[0]).toMatchObject({ kind: 'SUBMITTED', actor: null });

    // T-2089, D-2291: the vendor's manager is told once; the Owner is not, while the manager is active.
    const notices = await prisma.notification.findMany({
      where: {
        kind: 'VENDOR_APPROVAL_ASKED',
        userId: { in: [manager.id, boss.id] },
      },
      select: { userId: true, message: true },
    });
    expect(notices).toHaveLength(1);
    expect(notices[0].userId).toBe(manager.id);
    expect(notices[0].message).toContain('submitted for approval');

    const again = await post(v.cookie, '/vendor-portal/verification/submit');
    expect(again.status).toBe(409);
    expect(again.body.message).toBe('You have already submitted for approval.');

    // Now staff can review it.
    await post(managerCookie, `/vendors/${v.id}/verification/steps`, {
      step: 'BANK',
      result: 'FAILED',
      note: 'Deepa: blurred cheque.',
    }).expect(200);
  });

  it('tells the Owner when the managing staff member is archived (T-2089)', async () => {
    const gone = await createDeepa('MANAGER', boss.id, { agencyId });
    const v = await registered('orphan');
    await prisma.vendor.update({
      where: { id: v.id },
      data: { ownerId: gone.id },
    });
    await prisma.user.update({
      where: { id: gone.id },
      data: { archivedAt: new Date() },
    });
    await sendDocument(v.id, 'IDENTITY_PROOF', 'Aadhaar card');
    await sendDocument(v.id, 'PAN_CARD', 'PAN card');
    await sendDocument(
      v.id,
      'BANK_PROOF',
      'Bank proof (cancelled cheque or statement)',
    );
    await accept(v.cookie);
    await typeIdentity(v.cookie);
    await post(v.cookie, '/vendor-portal/verification/submit').expect(201);
    const notices = await prisma.notification.findMany({
      where: {
        kind: 'VENDOR_APPROVAL_ASKED',
        documentKey: `vendor-submitted:${v.id}`,
      },
      select: { userId: true },
    });
    expect(notices).toEqual([{ userId: boss.id }]);
    await prisma.vendor.update({
      where: { id: v.id },
      data: { ownerId: manager.id },
    });
  });

  it('keeps a vendor that has not submitted out of every staff review step', async () => {
    const v = await registered('held back');
    for (const [path, body] of [
      ['steps', { step: 'BANK', result: 'FAILED', note: 'Deepa note.' }],
      ['approve', {}],
      ['reject', { reason: 'Deepa reason.' }],
      ['reopen', { reason: 'Deepa reason.' }],
    ] as const) {
      const res = await post(
        bossCookie,
        `/vendors/${v.id}/verification/${path}`,
        body,
      );
      expect(res.status).toBe(409);
      expect(res.body.message).toBe(NOT_SUBMITTED);
    }
    const tracked = await get(
      managerCookie,
      `/vendor-onboarding/${v.id}`,
    ).expect(200);
    expect(tracked.body).toMatchObject({
      state: 'NOT_SUBMITTED',
      submittedAt: null,
    });
    const listed = await get(
      managerCookie,
      `/vendor-onboarding?state=NOT_SUBMITTED&q=${encodeURIComponent(`Deepa ${run}`)}`,
    ).expect(200);
    expect(listed.body.items.map((i: { id: string }) => i.id)).toContain(v.id);
  });

  it('matches the company PAN by its label, and lets only the main login submit', async () => {
    const v = await registered('agency', 'AGENCY');
    await sendDocument(v.id, 'OTHER', 'Some other paper');
    await sendDocument(
      v.id,
      'IDENTITY_PROOF',
      "Authorised person's Aadhaar card",
    );
    await sendDocument(v.id, 'PAN_CARD', "Authorised person's PAN card");
    await sendDocument(
      v.id,
      'BANK_PROOF',
      'Bank proof (cancelled cheque or statement)',
    );
    await accept(v.cookie);
    const check = await get(v.cookie, '/vendor-portal/verification').expect(
      200,
    );
    expect(check.body.submission.documents[0]).toEqual({
      label: 'Company PAN card',
      ready: false,
    });
    expect(check.body.submission.canSubmit).toBe(false);
    await sendDocument(v.id, 'OTHER', 'Company PAN card');
    await typeIdentity(v.cookie, 'AGENCY');

    await post(v.seatCookie, '/vendor-portal/verification/submit').expect(403);
    await post(managerCookie, '/vendor-portal/verification/submit').expect(401);
    await post(v.cookie, '/vendor-portal/verification/submit').expect(201);
  });
});
