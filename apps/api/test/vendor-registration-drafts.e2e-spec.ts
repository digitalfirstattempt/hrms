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
  sessionFor,
  userIds,
  type TestUser,
} from './helpers.js';

function randomPhone(): string {
  return `6${String(randomInt(0, 1_000_000_000)).padStart(9, '0')}`;
}

const DAY = 86_400_000;

// T-2150 (NEW-062, D-2430): a vendor on a shared registration link saves a half-filled form and resumes it from a
// hashed, expiring resume link, without a staff session. The draft is the staff draft row (T-875) with the link set.
describe('Vendor registration drafts (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let boss: TestUser;
  let manager: TestUser;
  let bossCookie: string;
  let managerCookie: string;
  let linkToken: string;
  let linkId: string;
  let otherLinkToken: string;
  let agreementVersion = VENDOR_AGREEMENT_DEFAULT_VERSION;

  const http = () => request(app.getHttpServer());
  const base = (token: string) => `/api/v1/vendor-registration/public/${token}`;
  const save = (token: string, data: object) =>
    http()
      .post(`${base(token)}/drafts`)
      .set('X-Requested-With', 'fetch')
      .send({ data });
  const update = (token: string, resume: string, data: object) =>
    http()
      .put(`${base(token)}/drafts`)
      .set('X-Requested-With', 'fetch')
      .send({ token: resume, data });
  const resume = (token: string, resumeToken: string) =>
    http()
      .post(`${base(token)}/drafts/resume`)
      .set('X-Requested-With', 'fetch')
      .send({ token: resumeToken });
  const staff = (cookie: string, path: string) =>
    http().get(`/api/v1${path}`).set('Cookie', cookie);
  const issueLink = async (cookie: string) => {
    const res = await http()
      .post('/api/v1/vendor-registration/links')
      .set('Cookie', cookie)
      .set('X-Requested-With', 'fetch')
      .send({ label: 'Deepa drafts' })
      .expect(201);
    return res.body as { id: string; token: string };
  };

  beforeAll(async () => {
    ({ app, prisma } = await bootApp({
      overrides: [{ provide: IntakeThrottle, useValue: { hit: () => {} } }],
    }));
    boss = await createDeepa('BOSS');
    manager = await createDeepa('MANAGER', boss.id);
    [bossCookie, managerCookie] = await Promise.all(
      [boss, manager].map((u) => sessionFor(u)),
    );
    ({ id: linkId, token: linkToken } = await issueLink(managerCookie));
    ({ token: otherLinkToken } = await issueLink(managerCookie));
    agreementVersion =
      (
        await prisma.vendorAgreementTerm.findFirst({
          orderBy: { version: 'desc' },
          select: { version: true },
        })
      )?.version ?? VENDOR_AGREEMENT_DEFAULT_VERSION;
  });

  afterAll(async () => {
    await prisma.vendorOnboardingDraft.deleteMany({
      where: { ownerId: { in: userIds } },
    });
    const vendors = await prisma.vendor.findMany({
      where: { createdById: { in: userIds } },
      select: { id: true },
    });
    await prisma.vendorAgreementAcceptance.deleteMany({
      where: { vendorId: { in: vendors.map((v) => v.id) } },
    });
    await prisma.vendor.deleteMany({
      where: { id: { in: vendors.map((v) => v.id) } },
    });
    await prisma.vendorRegistrationLink.deleteMany({
      where: { createdById: { in: userIds } },
    });
    for (const role of [...ROLES].reverse()) {
      await prisma.user.deleteMany({
        where: { id: { in: userIds }, role, reportsToId: { not: null } },
      });
    }
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await app.close();
  });

  it('saves a half-filled form, resumes it without a session, saves again and keeps the same token', async () => {
    const first = await save(linkToken, {
      vendorType: 'FREELANCER',
      name: 'Deepa Resume',
      contactPhone: '98765',
      workingLocations: [{ city: 'Pune' }],
    }).expect(201);
    expect(first.body.token).toHaveLength(43);
    expect(first.body.data).toEqual({
      vendorType: 'FREELANCER',
      name: 'Deepa Resume',
      contactPhone: '98765',
      workingLocations: [{ city: 'Pune' }],
    });
    const linkEnds = new Date(first.body.expiresAt).getTime();
    expect(linkEnds - Date.now()).toBeGreaterThan(6 * DAY);
    expect(linkEnds - Date.now()).toBeLessThanOrEqual(7 * DAY + 60_000);

    // Only the hash is stored, and the draft belongs to the link and its managing staff member.
    const row = await prisma.vendorOnboardingDraft.findFirstOrThrow({
      where: { linkTokenHash: hashOnboardingToken(first.body.token) },
    });
    expect(row.registrationLinkId).toBe(linkId);
    expect(row.ownerId).toBe(manager.id);
    expect(JSON.stringify(row)).not.toContain(first.body.token);

    const opened = await resume(linkToken, first.body.token).expect(200);
    expect(opened.body.data.name).toBe('Deepa Resume');

    await update(linkToken, first.body.token, {
      vendorType: 'FREELANCER',
      name: 'Deepa Resume',
      city: 'Pune',
    }).expect(200);
    const again = await resume(linkToken, first.body.token).expect(200);
    expect(again.body.data).toEqual({
      vendorType: 'FREELANCER',
      name: 'Deepa Resume',
      city: 'Pune',
    });
  });

  it('refuses commercial terms, a status and unknown fields in a saved form', async () => {
    for (const data of [
      { payoutPercent: '8' },
      { status: 'ACTIVE' },
      { ownerId: manager.id },
    ]) {
      await save(linkToken, data).expect(400);
    }
    await save(linkToken, { name: 'x'.repeat(501) }).expect(400);
  });

  it('every bad resume is the one 404: unknown, malformed, other link, expired, closed link', async () => {
    const saved = await save(linkToken, { name: 'Deepa Bad' }).expect(201);
    const token = saved.body.token as string;
    const message = (await resume(linkToken, newOnboardingToken()).expect(404))
      .body.message;
    expect((await resume(linkToken, 'short').expect(404)).body.message).toBe(
      message,
    );
    expect((await resume(otherLinkToken, token).expect(404)).body.message).toBe(
      message,
    );
    await update(otherLinkToken, token, { name: 'Deepa' }).expect(404);
    await update(linkToken, newOnboardingToken(), { name: 'Deepa' }).expect(
      404,
    );

    // An expired resume link and an idled-out draft both stop working.
    await prisma.vendorOnboardingDraft.updateMany({
      where: { linkTokenHash: hashOnboardingToken(token) },
      data: { linkExpiresAt: new Date(Date.now() - 1000) },
    });
    expect((await resume(linkToken, token).expect(404)).body.message).toBe(
      message,
    );
    const idle = await save(linkToken, { name: 'Deepa Idle' }).expect(201);
    await prisma.vendorOnboardingDraft.updateMany({
      where: { linkTokenHash: hashOnboardingToken(idle.body.token) },
      data: { expiresAt: new Date(Date.now() - 1000) },
    });
    await resume(linkToken, idle.body.token).expect(404);

    // A revoked shared link closes its drafts too.
    const closing = await issueLink(managerCookie);
    const kept = await save(closing.token, { name: 'Deepa Closed' }).expect(
      201,
    );
    await http()
      .post(`/api/v1/vendor-registration/links/${closing.id}/revoke`)
      .set('Cookie', managerCookie)
      .set('X-Requested-With', 'fetch')
      .expect(200);
    await resume(closing.token, kept.body.token).expect(404);
    await save(closing.token, { name: 'Deepa' }).expect(404);
  });

  it('needs X-Requested-With like every other write', async () => {
    await http()
      .post(`${base(linkToken)}/drafts`)
      .send({ data: { name: 'Deepa' } })
      .expect(403);
  });

  it('staff draft lists and routes never reach a vendor draft', async () => {
    const saved = await save(linkToken, { name: 'Deepa Hidden' }).expect(201);
    const row = await prisma.vendorOnboardingDraft.findFirstOrThrow({
      where: { linkTokenHash: hashOnboardingToken(saved.body.token) },
      select: { id: true },
    });
    for (const cookie of [bossCookie, managerCookie]) {
      const list = await staff(cookie, '/vendors/drafts?pageSize=100').expect(
        200,
      );
      expect(
        (list.body.items as { id: string }[]).map((d) => d.id),
      ).not.toContain(row.id);
      await staff(cookie, `/vendors/drafts/${row.id}`).expect(404);
      const tracker = await staff(
        cookie,
        '/vendor-onboarding?state=DRAFT&pageSize=100',
      ).expect(200);
      expect(
        (tracker.body.items as { id: string }[]).map((d) => d.id),
      ).not.toContain(row.id);
      await http()
        .post('/api/v1/vendors/drafts/resume')
        .set('Cookie', cookie)
        .set('X-Requested-With', 'fetch')
        .send({ token: saved.body.token })
        .expect(404);
    }
  });

  it('registering with the resume token ends the draft and clears what it held', async () => {
    const saved = await save(linkToken, { name: 'Deepa Submit' }).expect(201);
    const token = saved.body.token as string;
    const res = await sendRegistration(
      http().post(base(linkToken)).set('X-Requested-With', 'fetch'),
      {
        acceptedAgreementVersion: agreementVersion,
        vendorType: 'AGENCY',
        name: 'Deepa Submit',
        city: 'Pune',
        contactName: 'Deepa',
        contactPhone: randomPhone(),
        contactEmail: 'deepa@drafts.test',
        registeredAddress: '12 Station Road, Pune',
        baseState: 'Maharashtra',
        basePin: '411001',
        resumeToken: token,
      },
    ).expect(201);
    expect(res.body.reference).toMatch(/^VEN-\d{4,}$/);

    const ended = await prisma.vendorOnboardingDraft.findFirstOrThrow({
      where: { registrationLinkId: linkId, vendorId: { not: null } },
      select: {
        submittedAt: true,
        data: true,
        linkTokenHash: true,
        vendor: { select: { name: true, registrationSource: true } },
      },
    });
    expect(ended.submittedAt).not.toBeNull();
    expect(ended.data).toEqual({});
    expect(ended.linkTokenHash).toBeNull();
    expect(ended.vendor).toEqual({
      name: 'Deepa Submit',
      registrationSource: 'SHARED_LINK',
    });
    await resume(linkToken, token).expect(404);
  });

  it('a stale resume token does not stop the registration', async () => {
    await sendRegistration(
      http().post(base(linkToken)).set('X-Requested-With', 'fetch'),
      {
        acceptedAgreementVersion: agreementVersion,
        vendorType: 'AGENCY',
        name: 'Deepa Stale',
        city: 'Pune',
        contactName: 'Deepa',
        contactPhone: randomPhone(),
        contactEmail: 'deepa@stale.test',
        registeredAddress: '12 Station Road, Pune',
        baseState: 'Maharashtra',
        basePin: '411001',
        resumeToken: newOnboardingToken(),
      },
    ).expect(201);
  });
});
