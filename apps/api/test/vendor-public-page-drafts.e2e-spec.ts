import { randomInt } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import {
  MAX_OPEN_REGISTRATION_DRAFTS_PER_LINK,
  ROLES,
  VENDOR_AGREEMENT_DEFAULT_VERSION,
} from '@fa/shared';
import {
  createTransport,
  type SendMailOptions,
  type Transporter,
} from 'nodemailer';
import request from 'supertest';
import { IntakeThrottle } from './../src/client-onboarding/intake-throttle.js';
import {
  hashOnboardingToken,
  newOnboardingToken,
} from './../src/client-onboarding/onboarding-token.js';
import {
  MAIL_TRANSPORT_FACTORY,
  type MailTransportFactory,
} from './../src/mail/mail.service.js';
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

const MAIL_ENV = {
  SMTP_HOST: 'smtp.example.test',
  SMTP_PORT: '587',
  SMTP_USER: 'accounts@example.test',
  SMTP_PASSWORD: 'e2e-secret-password',
  MAIL_FROM: 'First Attempt <accounts@example.test>',
};

const randomPhone = () =>
  `6${String(randomInt(0, 1_000_000_000)).padStart(9, '0')}`;

const VENDOR_EMAIL = 'deepa@page-drafts.test';

// T-2150a (D-22150a): a vendor on the agency's always-on public registration page saves its form, gets the link to
// finish mailed to the address it typed, resumes it without a session and registers. The draft is the agency's (owned
// by its Owner, on the onboarding tracker for the Owner only); a bad token is the one 404; the cap is per agency.
describe('Vendor public page drafts (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let agencyId: string;
  let boss: TestUser;
  let manager: TestUser;
  let bossCookie: string;
  let managerCookie: string;
  let pageToken: string;
  let linkToken: string;
  let agreementVersion = VENDOR_AGREEMENT_DEFAULT_VERSION;
  const savedEnv = new Map<string, string | undefined>();
  const sent: { to: string; subject: string; text: string }[] = [];

  const http = () => request(app.getHttpServer());
  const base = (token: string) => `/api/v1/vendor-registration/agency/${token}`;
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
  const mailsTo = (email: string) => sent.filter((m) => m.to === email);
  /** The resume token in the link of the latest mail to `email`, checked to open this page. */
  const mailedToken = (email: string) => {
    const mails = mailsTo(email);
    const text = mails[mails.length - 1]!.text;
    const match = new RegExp(
      `/vendor-join/${pageToken}#resume=([A-Za-z0-9_-]{43})`,
    ).exec(text);
    return match![1]!;
  };

  const factory: MailTransportFactory = () => {
    const json = createTransport({ jsonTransport: true });
    return {
      sendMail: async (message: SendMailOptions) => {
        const info = (await json.sendMail(message)) as unknown as {
          message: string;
        };
        const parsed = JSON.parse(info.message) as {
          to: { address: string }[];
          subject: string;
          text: string;
        };
        sent.push({
          to: parsed.to[0]!.address,
          subject: parsed.subject,
          text: parsed.text,
        });
        return info;
      },
      close: () => undefined,
    } as unknown as Transporter;
  };

  beforeAll(async () => {
    for (const [key, value] of Object.entries(MAIL_ENV)) {
      savedEnv.set(key, process.env[key]);
      process.env[key] = value;
    }
    ({ app, prisma } = await bootApp({
      overrides: [
        { provide: IntakeThrottle, useValue: { hit: () => {} } },
        { provide: MAIL_TRANSPORT_FACTORY, useValue: factory },
      ],
    }));
    agencyId = await useOwnAgency();
    boss = await createDeepa('BOSS');
    manager = await createDeepa('MANAGER', boss.id);
    [bossCookie, managerCookie] = await Promise.all(
      [boss, manager].map((u) => sessionFor(u)),
    );
    pageToken = (
      await http()
        .post('/api/v1/vendor-registration/public-page/link')
        .set('Cookie', bossCookie)
        .set('X-Requested-With', 'fetch')
        .expect(201)
    ).body.token as string;
    linkToken = (
      await http()
        .post('/api/v1/vendor-registration/links')
        .set('Cookie', managerCookie)
        .set('X-Requested-With', 'fetch')
        .send({ label: 'Deepa page drafts' })
        .expect(201)
    ).body.token as string;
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
    await prisma.vendorAgreementAcceptance.deleteMany({
      where: { vendor: { agencyId } },
    });
    await prisma.vendor.deleteMany({ where: { agencyId } });
    await prisma.vendorRegistrationLink.deleteMany({
      where: { createdById: { in: userIds } },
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
    for (const [key, value] of savedEnv) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });

  it('saves, mails the link to the address typed, resumes without a session and saves again without a second mail', async () => {
    const first = await save(pageToken, {
      vendorType: 'FREELANCER',
      name: 'Deepa Page Draft',
      contactEmail: 'Deepa@Page-Drafts.test',
      workingLocations: [{ city: 'Pune' }],
    }).expect(201);
    expect(first.body.emailed).toBe(true);
    expect(first.body.token).toHaveLength(43);

    // One plain-text mail, to the typed address (lower-cased), with the page's own resume link.
    expect(mailsTo(VENDOR_EMAIL)).toHaveLength(1);
    const mail = mailsTo(VENDOR_EMAIL)[0]!;
    expect(mail.subject).toBe(
      'Finish your vendor registration with Deepa Staffing',
    );
    expect(mail.text).not.toContain('Deepa Page Draft');
    const token = mailedToken(VENDOR_EMAIL);
    expect(token).toBe(first.body.token);

    // The draft is the agency's, owned by its Owner, stored as a hash only.
    const row = await prisma.vendorOnboardingDraft.findFirstOrThrow({
      where: { linkTokenHash: hashOnboardingToken(token) },
    });
    expect(row.publicPageAgencyId).toBe(agencyId);
    expect(row.registrationLinkId).toBeNull();
    expect(row.ownerId).toBe(boss.id);
    expect(JSON.stringify(row)).not.toContain(token);

    const opened = await resume(pageToken, token).expect(200);
    expect(opened.body.data).toEqual({
      vendorType: 'FREELANCER',
      name: 'Deepa Page Draft',
      contactEmail: 'Deepa@Page-Drafts.test',
      workingLocations: [{ city: 'Pune' }],
    });

    await update(pageToken, token, {
      vendorType: 'FREELANCER',
      name: 'Deepa Page Draft',
      city: 'Pune',
    }).expect(200);
    expect(mailsTo(VENDOR_EMAIL)).toHaveLength(1);
    const again = await resume(pageToken, token).expect(200);
    expect(again.body.data).toEqual({
      vendorType: 'FREELANCER',
      name: 'Deepa Page Draft',
      city: 'Pune',
    });
  });

  it('needs an email address to send the link to, and refuses fields the form does not have', async () => {
    await save(pageToken, { name: 'Deepa No Email' }).expect(400);
    await save(pageToken, { contactEmail: 'not an address' }).expect(400);
    await save(pageToken, {
      contactEmail: VENDOR_EMAIL,
      payoutPercent: '8',
    }).expect(400);
    await http()
      .post(`${base(pageToken)}/drafts`)
      .send({ data: { contactEmail: VENDOR_EMAIL } })
      .expect(403);
  });

  it('never mails a staff address, and answers it like any other address so the page cannot test who is staff', async () => {
    const before = sent.length;
    const res = await save(pageToken, {
      name: 'Deepa Staff Address',
      contactEmail: manager.email,
    }).expect(201);
    const plain = await save(pageToken, {
      name: 'Deepa Plain Address',
      contactEmail: VENDOR_EMAIL,
    }).expect(201);
    expect(res.body.emailed).toBe(true);
    expect(Object.keys(res.body).sort()).toEqual(
      Object.keys(plain.body).sort(),
    );
    expect(plain.body.emailed).toBe(true);
    expect(mailsTo(manager.email)).toHaveLength(0);
    // Only the plain address was mailed.
    expect(sent).toHaveLength(before + 1);
    expect(res.body.token).toHaveLength(43);
    await resume(pageToken, res.body.token).expect(200);
  });

  it('every bad resume is the one 404: unknown, malformed, a shared-link draft, expired, the other draft stays its own, closed page', async () => {
    const a = await save(pageToken, {
      name: 'Deepa A',
      contactEmail: VENDOR_EMAIL,
    }).expect(201);
    const b = await save(pageToken, {
      name: 'Deepa B',
      contactEmail: VENDOR_EMAIL,
    }).expect(201);
    // Each token opens its own draft only.
    expect((await resume(pageToken, a.body.token)).body.data.name).toBe(
      'Deepa A',
    );
    expect((await resume(pageToken, b.body.token)).body.data.name).toBe(
      'Deepa B',
    );

    const message = (await resume(pageToken, newOnboardingToken()).expect(404))
      .body.message;
    expect((await resume(pageToken, 'short').expect(404)).body.message).toBe(
      message,
    );
    await update(pageToken, newOnboardingToken(), { name: 'Deepa' }).expect(
      404,
    );

    // A draft saved on a shared link does not open on the page, nor a page draft on a shared link.
    const onLink = await http()
      .post(`/api/v1/vendor-registration/public/${linkToken}/drafts`)
      .set('X-Requested-With', 'fetch')
      .send({ data: { name: 'Deepa Link' } })
      .expect(201);
    expect(
      (await resume(pageToken, onLink.body.token).expect(404)).body.message,
    ).toBe(message);
    await http()
      .post(`/api/v1/vendor-registration/public/${linkToken}/drafts/resume`)
      .set('X-Requested-With', 'fetch')
      .send({ token: a.body.token })
      .expect(404);
    // An unknown page token is the 404 too.
    await resume(newOnboardingToken(), a.body.token).expect(404);

    // An expired resume link stops working.
    await prisma.vendorOnboardingDraft.updateMany({
      where: { linkTokenHash: hashOnboardingToken(b.body.token) },
      data: { linkExpiresAt: new Date(Date.now() - 1000) },
    });
    expect(
      (await resume(pageToken, b.body.token).expect(404)).body.message,
    ).toBe(message);

    // The Owner closes the page: its drafts close with it, and open again with it.
    const setPage = (on: boolean) =>
      http()
        .put('/api/v1/settings/app/vendors.publicRegistration')
        .set('Cookie', bossCookie)
        .set('X-Requested-With', 'fetch')
        .send({ value: on })
        .expect(200);
    await setPage(false);
    await resume(pageToken, a.body.token).expect(404);
    await save(pageToken, { contactEmail: VENDOR_EMAIL }).expect(404);
    await setPage(true);
    await resume(pageToken, a.body.token).expect(200);
  });

  it("the Owner sees a page draft on the onboarding tracker, marked as the vendor's; a Manager does not; staff draft routes never reach it", async () => {
    const saved = await save(pageToken, {
      name: 'Deepa Tracker',
      contactEmail: VENDOR_EMAIL,
    }).expect(201);
    const row = await prisma.vendorOnboardingDraft.findFirstOrThrow({
      where: { linkTokenHash: hashOnboardingToken(saved.body.token) },
      select: { id: true },
    });
    const tracker = (cookie: string) =>
      staff(cookie, '/vendor-onboarding?state=DRAFT&pageSize=100').expect(200);
    const owners = (await tracker(bossCookie)).body.items as {
      id: string;
      name: string;
      savedByVendor: boolean;
    }[];
    expect(owners.find((i) => i.id === row.id)).toMatchObject({
      name: 'Deepa Tracker',
      savedByVendor: true,
    });
    const managers = (await tracker(managerCookie)).body.items as {
      id: string;
    }[];
    expect(managers.map((i) => i.id)).not.toContain(row.id);

    for (const cookie of [bossCookie, managerCookie]) {
      const list = await staff(cookie, '/vendors/drafts?pageSize=100').expect(
        200,
      );
      expect(
        (list.body.items as { id: string }[]).map((d) => d.id),
      ).not.toContain(row.id);
      await staff(cookie, `/vendors/drafts/${row.id}`).expect(404);
      await http()
        .post('/api/v1/vendors/drafts/resume')
        .set('Cookie', cookie)
        .set('X-Requested-With', 'fetch')
        .send({ token: saved.body.token })
        .expect(404);
    }

    // A page draft does not use up the Owner's own staff draft allowance: the Owner can still start one.
    await http()
      .post('/api/v1/vendors/drafts')
      .set('Cookie', bossCookie)
      .set('X-Requested-With', 'fetch')
      .send({ step: 0, data: { name: 'Deepa Staff Draft' } })
      .expect(201);
  });

  it('registering with the resume token ends the draft and clears what it held', async () => {
    const saved = await save(pageToken, {
      name: 'Deepa Page Submit',
      contactEmail: VENDOR_EMAIL,
    }).expect(201);
    const token = mailedToken(VENDOR_EMAIL);
    expect(token).toBe(saved.body.token);
    const res = await sendRegistration(
      http().post(base(pageToken)).set('X-Requested-With', 'fetch'),
      {
        acceptedAgreementVersion: agreementVersion,
        vendorType: 'AGENCY',
        name: 'Deepa Page Submit',
        city: 'Pune',
        contactName: 'Deepa',
        contactPhone: randomPhone(),
        contactEmail: VENDOR_EMAIL,
        registeredAddress: '12 Station Road, Pune',
        baseState: 'Maharashtra',
        basePin: '411001',
        resumeToken: token,
      },
    ).expect(201);
    expect(res.body.reference).toMatch(/^VEN-\d{4,}$/);

    const ended = await prisma.vendorOnboardingDraft.findFirstOrThrow({
      where: { publicPageAgencyId: agencyId, vendorId: { not: null } },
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
      name: 'Deepa Page Submit',
      registrationSource: 'PUBLIC_LINK',
    });
    await resume(pageToken, token).expect(404);
  });

  it('a stale resume token does not stop the registration', async () => {
    await sendRegistration(
      http().post(base(pageToken)).set('X-Requested-With', 'fetch'),
      {
        acceptedAgreementVersion: agreementVersion,
        vendorType: 'AGENCY',
        name: 'Deepa Page Stale',
        city: 'Pune',
        contactName: 'Deepa',
        contactPhone: randomPhone(),
        contactEmail: 'deepa@stale-page.test',
        registeredAddress: '12 Station Road, Pune',
        baseState: 'Maharashtra',
        basePin: '411001',
        resumeToken: newOnboardingToken(),
      },
    ).expect(201);
  });

  it('caps the open drafts of one agency page', async () => {
    const open = await prisma.vendorOnboardingDraft.count({
      where: {
        publicPageAgencyId: agencyId,
        submittedAt: null,
        discardedAt: null,
        expiresAt: { gt: new Date() },
      },
    });
    const expiresAt = new Date(Date.now() + 86_400_000);
    await prisma.vendorOnboardingDraft.createMany({
      data: Array.from(
        { length: MAX_OPEN_REGISTRATION_DRAFTS_PER_LINK - open },
        () => ({
          ownerId: boss.id,
          publicPageAgencyId: agencyId,
          data: { name: 'Deepa Filler' },
          expiresAt,
        }),
      ),
    });
    const before = sent.length;
    await save(pageToken, {
      name: 'Deepa Over',
      contactEmail: VENDOR_EMAIL,
    }).expect(409);
    expect(sent).toHaveLength(before);
    // A shared link of the same agency has its own cap.
    await http()
      .post(`/api/v1/vendor-registration/public/${linkToken}/drafts`)
      .set('X-Requested-With', 'fetch')
      .send({ data: { name: 'Deepa Link Still' } })
      .expect(201);
  });
});
