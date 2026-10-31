import { randomInt, randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { ROLES } from '@fa/shared';
import {
  createTransport,
  type SendMailOptions,
  type Transporter,
} from 'nodemailer';
import request from 'supertest';
import {
  MAIL_TRANSPORT_FACTORY,
  type MailTransportFactory,
} from './../src/mail/mail.service.js';
import { PrismaService } from './../src/prisma/prisma.service.js';
import {
  type TestUser,
  bootApp,
  createDeepa,
  sessionFor,
  userIds,
} from './helpers.js';

type OfferEmail = {
  id: string;
  offerLetterId: string;
  version: number;
  toEmail: string;
  subject: string;
  status: string;
  error: string | null;
  sentBy: { id: string; name: string; role: string };
  createdAt: string;
};

const MAIL_ENV = {
  SMTP_HOST: 'smtp.example.test',
  SMTP_PORT: '587',
  SMTP_USER: 'accounts@example.test',
  SMTP_PASSWORD: 'e2e-secret-password',
  MAIL_FROM: 'First Attempt <accounts@example.test>',
  MAIL_REPLY_TO: 'help@example.test',
};

function randomPhone(): string {
  return `9${String(randomInt(0, 1_000_000_000)).padStart(9, '0')}`;
}

// T-790 (D-123): mailing an offer letter version to its candidate, logged like invoice emails.
// No network: the transport is nodemailer's jsonTransport, or one that refuses.
describe('Offer letter emails (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  const savedEnv = new Map<string, string | undefined>();

  const transports: { sent: Record<string, unknown>[] }[] = [];
  let relayRefuses = false;

  let boss: TestUser;
  let manager: TestUser;
  let tl: TestUser;
  let rec: TestUser;
  let otherRec: TestUser;
  let accounts: TestUser;
  let requirementId: string;
  let cookies: Record<
    'boss' | 'manager' | 'tl' | 'rec' | 'otherRec' | 'accounts',
    string
  >;

  const http = () => request(app.getHttpServer());
  const get = (cookie: string, path: string) =>
    http().get(`/api/v1${path}`).set('Cookie', cookie);
  const post = (cookie: string, path: string, body: object = {}) =>
    http()
      .post(`/api/v1${path}`)
      .set('Cookie', cookie)
      .set('X-Requested-With', 'fetch')
      .send(body);

  const factory: MailTransportFactory = (): Transporter => {
    const record = { sent: [] as Record<string, unknown>[] };
    transports.push(record);
    if (relayRefuses) {
      return {
        sendMail: () =>
          Promise.reject(
            new Error(
              `535 Authentication failed for ${MAIL_ENV.SMTP_PASSWORD}`,
            ),
          ),
        close: () => undefined,
      } as unknown as Transporter;
    }
    const json = createTransport({ jsonTransport: true });
    return {
      sendMail: async (message: SendMailOptions) => {
        const info = (await json.sendMail(message)) as unknown as {
          message: string;
        };
        record.sent.push(JSON.parse(info.message) as Record<string, unknown>);
        return info;
      },
      close: () => undefined,
    } as unknown as Transporter;
  };

  /** `rec`'s selected candidate with a saved letter; `email` null leaves the candidate without one. */
  async function makeLetter(email: string | null) {
    const name = `Deepa ${randomUUID().slice(0, 8)}`;
    const candidate = await post(cookies.rec, '/candidates', {
      name,
      phone: randomPhone(),
      ...(email && { email }),
    });
    expect(candidate.status, JSON.stringify(candidate.body)).toBe(201);
    const submission = await post(cookies.rec, '/submissions', {
      candidateId: candidate.body.id,
      requirementId,
    });
    expect(submission.status, JSON.stringify(submission.body)).toBe(201);
    await post(cookies.rec, `/submissions/${submission.body.id}/move`, {
      stage: 'SELECTED',
    }).expect(200);
    const letter = await post(cookies.rec, '/offer-letters', {
      submissionId: submission.body.id,
      joiningDate: '2099-01-05',
      designation: 'Senior telecaller',
      annualCtcPaise: 60_000_000,
    });
    expect(letter.status, JSON.stringify(letter.body)).toBe(201);
    return { name, letterId: letter.body.id as string };
  }

  const history = (cookie: string, id: string) =>
    get(cookie, `/offer-letters/${id}/emails`);

  beforeAll(async () => {
    for (const key of Object.keys(MAIL_ENV)) {
      savedEnv.set(key, process.env[key]);
    }
    Object.assign(process.env, MAIL_ENV);
    ({ app, prisma } = await bootApp({
      overrides: [{ provide: MAIL_TRANSPORT_FACTORY, useValue: factory }],
    }));
    boss = await createDeepa('BOSS');
    manager = await createDeepa('MANAGER', boss.id);
    tl = await createDeepa('TL', manager.id);
    const otherTl = await createDeepa('TL', manager.id);
    rec = await createDeepa('RECRUITER', tl.id);
    otherRec = await createDeepa('RECRUITER', otherTl.id);
    accounts = await createDeepa('ACCOUNTS', manager.id);
    cookies = {
      boss: await sessionFor(boss),
      manager: await sessionFor(manager),
      tl: await sessionFor(tl),
      rec: await sessionFor(rec),
      otherRec: await sessionFor(otherRec),
      accounts: await sessionFor(accounts),
    };
    const client = await prisma.client.create({
      data: {
        name: `Deepa Textiles ${randomUUID().slice(0, 8)}`,
        managerId: manager.id,
        createdById: boss.id,
      },
      select: { id: true },
    });
    const requirement = await prisma.requirement.create({
      data: {
        clientId: client.id,
        title: `Telecaller ${randomUUID().slice(0, 8)}`,
        createdById: manager.id,
        assignments: {
          create: [{ userId: rec.id, assignedById: manager.id }],
        },
      },
      select: { id: true },
    });
    requirementId = requirement.id;
  });

  beforeEach(() => {
    relayRefuses = false;
    Object.assign(process.env, MAIL_ENV);
  });

  afterAll(async () => {
    const mine = { candidate: { ownerId: { in: userIds } } };
    await prisma.offerLetterEmail.deleteMany({
      where: { offerLetter: { submission: mine } },
    });
    await prisma.offerLetter.deleteMany({ where: { submission: mine } });
    await prisma.submissionStageChange.deleteMany({
      where: { submission: mine },
    });
    await prisma.submission.deleteMany({ where: mine });
    await prisma.candidate.deleteMany({ where: { ownerId: { in: userIds } } });
    await prisma.requirementAssignment.deleteMany({
      where: { userId: { in: userIds } },
    });
    await prisma.requirement.deleteMany({
      where: { createdById: { in: userIds } },
    });
    await prisma.client.deleteMany({ where: { managerId: { in: userIds } } });
    for (const role of [...ROLES].reverse()) {
      await prisma.user.deleteMany({
        where: { id: { in: userIds }, role, reportsToId: { not: null } },
      });
    }
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await app.close();
    for (const [key, value] of savedEnv) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });

  it('mails the PDF to the candidate and logs who, when, where, which version and the result', async () => {
    const { letterId, name } = await makeLetter(
      `deepa.${randomUUID().slice(0, 8)}@example.test`,
    );
    const to = (
      await prisma.offerLetter.findUniqueOrThrow({
        where: { id: letterId },
        select: { submission: { select: { candidate: true } } },
      })
    ).submission.candidate.email!;
    const before = transports.length;
    const res = await post(cookies.manager, `/offer-letters/${letterId}/email`);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const row = res.body as OfferEmail;
    expect(row).toMatchObject({
      offerLetterId: letterId,
      version: 1,
      toEmail: to,
      subject: 'Your offer letter from First Attempt',
      status: 'SENT',
      error: null,
      sentBy: { id: manager.id, role: 'MANAGER' },
    });
    expect(Date.parse(row.createdAt)).not.toBeNaN();

    expect(transports).toHaveLength(before + 1);
    const message = transports.at(-1)!.sent[0]!;
    expect(message).toMatchObject({
      subject: row.subject,
      from: { address: 'accounts@example.test', name: 'First Attempt' },
      to: [{ address: to }],
      replyTo: [{ address: 'help@example.test' }],
    });
    expect(String(message.text)).toContain(`Hello ${name},`);
    expect(String(message.text)).toContain('Senior telecaller');
    const attachments = message.attachments as {
      filename: string;
      contentType: string;
      content: string;
    }[];
    expect(attachments).toHaveLength(1);
    expect(attachments[0]).toMatchObject({
      filename: expect.stringMatching(/^offer-letter-deepa-.*-v1\.pdf$/),
      contentType: 'application/pdf',
    });
    expect(
      Buffer.from(attachments[0]!.content, 'base64')
        .subarray(0, 5)
        .toString('latin1'),
    ).toBe('%PDF-');

    const stored = await prisma.offerLetterEmail.findUniqueOrThrow({
      where: { id: row.id },
    });
    expect(stored.providerMessageId).toEqual(expect.any(String));
  });

  it('allows sending again: each send is its own row, newest first, in pages', async () => {
    const { letterId } = await makeLetter(
      `deepa.${randomUUID().slice(0, 8)}@example.test`,
    );
    expect((await history(cookies.manager, letterId).expect(200)).body).toEqual(
      { items: [], total: 0, page: 1, pageSize: 20 },
    );
    const first = await post(cookies.rec, `/offer-letters/${letterId}/email`);
    const second = await post(cookies.boss, `/offer-letters/${letterId}/email`);
    expect([first.status, second.status]).toEqual([200, 200]);
    const list = await history(cookies.tl, letterId).expect(200);
    expect((list.body.items as OfferEmail[]).map((i) => i.id)).toEqual([
      second.body.id,
      first.body.id,
    ]);
    const page = await get(
      cookies.manager,
      `/offer-letters/${letterId}/emails?page=2&pageSize=1`,
    ).expect(200);
    expect(page.body.total).toBe(2);
    expect((page.body.items as OfferEmail[]).map((i) => i.id)).toEqual([
      first.body.id,
    ]);
  });

  it('is 400 "The candidate has no email address…" without an email, and logs nothing', async () => {
    const { letterId } = await makeLetter(null);
    const before = transports.length;
    const res = await post(cookies.manager, `/offer-letters/${letterId}/email`);
    expect(res.status).toBe(400);
    expect(res.body.message).toContain('candidate has no email');
    expect(transports).toHaveLength(before);
    expect(
      (await history(cookies.manager, letterId).expect(200)).body.total,
    ).toBe(0);
  });

  it('logs a FAILED attempt and answers 502 when the relay refuses, without the password', async () => {
    const { letterId } = await makeLetter(
      `deepa.${randomUUID().slice(0, 8)}@example.test`,
    );
    relayRefuses = true;
    const res = await post(cookies.manager, `/offer-letters/${letterId}/email`);
    expect(res.status).toBe(502);
    expect(JSON.stringify(res.body)).not.toContain(MAIL_ENV.SMTP_PASSWORD);
    const list = await history(cookies.manager, letterId).expect(200);
    const [row] = list.body.items as OfferEmail[];
    expect(row).toMatchObject({ status: 'FAILED', version: 1 });
    expect(row!.error).toContain('535 Authentication failed');
    expect(row!.error).not.toContain(MAIL_ENV.SMTP_PASSWORD);
  });

  it.each([
    ['blank', { SMTP_HOST: '' }],
    ['missing', { SMTP_PASSWORD: undefined }],
  ])(
    'is 409 "Email is not set up." with a %s setting, and logs nothing',
    async (_, change) => {
      const { letterId } = await makeLetter(
        `deepa.${randomUUID().slice(0, 8)}@example.test`,
      );
      for (const [key, value] of Object.entries(change)) {
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      }
      const before = transports.length;
      const res = await post(
        cookies.manager,
        `/offer-letters/${letterId}/email`,
      );
      expect(res.status).toBe(409);
      expect(res.body.message).toBe('Email is not set up.');
      expect(transports).toHaveLength(before);
      expect(
        (await history(cookies.manager, letterId).expect(200)).body.total,
      ).toBe(0);
    },
  );

  it("is 404 for a recruiter's letter outside the caller's scope, on send and history, and 403 for Accounts", async () => {
    const { letterId } = await makeLetter(
      `deepa.${randomUUID().slice(0, 8)}@example.test`,
    );
    const before = transports.length;
    expect(
      (await post(cookies.otherRec, `/offer-letters/${letterId}/email`)).status,
    ).toBe(404);
    expect((await history(cookies.otherRec, letterId)).status).toBe(404);
    expect(
      (await post(cookies.accounts, `/offer-letters/${letterId}/email`)).status,
    ).toBe(403);
    expect((await history(cookies.accounts, letterId)).status).toBe(403);
    expect(
      (await post(cookies.manager, `/offer-letters/${randomUUID()}/email`))
        .status,
    ).toBe(404);
    expect(transports).toHaveLength(before);
  });

  it('refuses a write without X-Requested-With and an anonymous call', async () => {
    const { letterId } = await makeLetter(
      `deepa.${randomUUID().slice(0, 8)}@example.test`,
    );
    await http()
      .post(`/api/v1/offer-letters/${letterId}/email`)
      .set('Cookie', cookies.manager)
      .expect(403);
    await http()
      .post(`/api/v1/offer-letters/${letterId}/email`)
      .set('X-Requested-With', 'fetch')
      .expect(401);
  });
});
