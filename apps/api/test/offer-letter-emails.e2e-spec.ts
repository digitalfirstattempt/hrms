import { BOOTSTRAP_AGENCY_ID } from './../src/common/agency.js';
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
  logInterested,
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
    await logInterested(prisma, candidate.body.id);
    const submission = await post(cookies.rec, '/submissions', {
      candidateId: candidate.body.id,
      requirementId,
    });
    expect(submission.status, JSON.stringify(submission.body)).toBe(201);
    await post(cookies.tl, `/submissions/${submission.body.id}/move`, {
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

  const put = (cookie: string, path: string, body: object) =>
    http()
      .put(`/api/v1${path}`)
      .set('Cookie', cookie)
      .set('X-Requested-With', 'fetch')
      .send(body);

  const SUBJECT = 'offerLetters.emailSubject';
  const BODY = 'offerLetters.emailText';
  const wordingKeys = { in: [SUBJECT, BODY] };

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
        agencyId: BOOTSTRAP_AGENCY_ID,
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

  beforeEach(async () => {
    // The wording settings are shared by every test here: each starts at the shipped text.
    await prisma.appSettingChange.deleteMany({
      where: { settingKey: wordingKeys },
    });
    await prisma.appSetting.deleteMany({ where: { key: wordingKeys } });
    relayRefuses = false;
    Object.assign(process.env, MAIL_ENV);
  });

  afterAll(async () => {
    await prisma.appSettingChange.deleteMany({
      where: { settingKey: wordingKeys },
    });
    await prisma.appSetting.deleteMany({ where: { key: wordingKeys } });
    const mine = { candidate: { ownerId: { in: userIds } } };
    await prisma.offerLetterEmail.deleteMany({
      where: { offerLetter: { submission: mine } },
    });
    await prisma.offerLetter.deleteMany({ where: { submission: mine } });
    await prisma.submissionStageChange.deleteMany({
      where: { submission: mine },
    });
    await prisma.submission.deleteMany({ where: mine });
    await prisma.candidateContact.deleteMany({
      where: { candidate: { ownerId: { in: userIds } } },
    });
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

  it("sends the Owner's saved subject and note with the letter's values filled in", async () => {
    const subject = await put(cookies.boss, `/settings/app/${SUBJECT}`, {
      value: 'Offer for {{designation}} at {{clientName}}',
    });
    expect(subject.status, JSON.stringify(subject.body)).toBe(200);
    const note = await put(cookies.boss, `/settings/app/${BODY}`, {
      value:
        'Hi {{ candidateName }},\n\nYour offer as {{designation}} is attached.',
    });
    expect(note.status, JSON.stringify(note.body)).toBe(200);

    const { letterId, name } = await makeLetter(
      `deepa.${randomUUID().slice(0, 8)}@example.test`,
    );
    const before = transports.length;
    const res = await post(cookies.rec, `/offer-letters/${letterId}/email`);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const message = transports.at(-1)!.sent[0]!;
    expect(transports).toHaveLength(before + 1);
    expect(res.body.subject).toBe(message.subject);
    expect(String(message.subject)).toMatch(
      /^Offer for Senior telecaller at Deepa Textiles /,
    );
    expect(message.text).toBe(
      `Hi ${name},\n\nYour offer as Senior telecaller is attached.`,
    );
    // The earlier mail's log row keeps its own subject when the wording changes again.
    await put(cookies.boss, `/settings/app/${SUBJECT}`, {
      value: 'Changed',
    }).expect(200);
    const list = await history(cookies.rec, letterId).expect(200);
    expect((list.body.items as OfferEmail[])[0]!.subject).toMatch(
      /^Offer for /,
    );
  });

  it("sends the agency's own template over the Owner settings, and the settings again after a reset (T-1530)", async () => {
    const tpl = '/agency-branding/templates/OFFER_LETTER_EMAIL';
    const saved = await put(cookies.boss, tpl, {
      subject: 'Welcome {{candidateName}} to {{clientName}}',
      body: 'From {{agencyName}}: {{designation}} offer attached.',
    });
    expect(saved.status, JSON.stringify(saved.body)).toBe(200);
    try {
      const { letterId, name } = await makeLetter(
        `deepa.${randomUUID().slice(0, 8)}@example.test`,
      );
      await post(cookies.rec, `/offer-letters/${letterId}/email`).expect(200);
      const message = transports.at(-1)!.sent[0]!;
      expect(message.subject).toMatch(
        new RegExp(`^Welcome ${name} to Deepa Textiles`),
      );
      expect(String(message.text)).toMatch(
        /^From .+: Senior telecaller offer attached\.$/,
      );
      expect(String(message.text)).not.toContain('{{');
      await post(cookies.boss, `${tpl}/reset`).expect(200);
      await post(cookies.rec, `/offer-letters/${letterId}/email`).expect(200);
      // No template row: the retired Owner setting reads as the default.
      expect(String(transports.at(-1)!.sent[0]!.subject)).not.toContain(
        'Welcome',
      );
    } finally {
      await prisma.agencyNotificationTemplate.deleteMany({
        where: { key: 'OFFER_LETTER_EMAIL' },
      });
    }
  });

  it('writes one audit row per change and reset returns to the shipped wording', async () => {
    await put(cookies.boss, `/settings/app/${SUBJECT}`, {
      value: 'Your offer',
    }).expect(200);
    await put(cookies.boss, `/settings/app/${SUBJECT}`, {
      value: 'Your offer',
    }).expect(200);
    const reset = await put(cookies.boss, `/settings/app/${SUBJECT}`, {
      value: 'Your offer letter from First Attempt',
    });
    expect(reset.status).toBe(200);
    const changes = await prisma.appSettingChange.findMany({
      where: { settingKey: SUBJECT },
      orderBy: { createdAt: 'asc' },
      select: { fromValue: true, toValue: true, changedById: true },
    });
    expect(changes).toEqual([
      {
        fromValue: 'Your offer letter from First Attempt',
        toValue: 'Your offer',
        changedById: boss.id,
      },
      {
        fromValue: 'Your offer',
        toValue: 'Your offer letter from First Attempt',
        changedById: boss.id,
      },
    ]);
    const { letterId } = await makeLetter(
      `deepa.${randomUUID().slice(0, 8)}@example.test`,
    );
    const res = await post(
      cookies.manager,
      `/offer-letters/${letterId}/email`,
    ).expect(200);
    expect(res.body.subject).toBe('Your offer letter from First Attempt');
  });

  it.each([
    ['manager', 'manager'],
    ['accounts', 'accounts'],
    ['recruiter', 'rec'],
  ] as const)(
    'is 403 for a %s changing the wording, and nothing changes',
    async (_name, who) => {
      const res = await put(cookies[who], `/settings/app/${BODY}`, {
        value: 'Hello',
      });
      expect(res.status).toBe(403);
      expect(await prisma.appSetting.count({ where: { key: BODY } })).toBe(0);
    },
  );

  it.each([
    [SUBJECT, '', 'Enter some text.'],
    [SUBJECT, '   ', 'Enter some text.'],
    [SUBJECT, 'Line one\nLine two', 'Use one line.'],
    [SUBJECT, 'x'.repeat(151), 'Use at most 150 characters.'],
    [SUBJECT, 'Offer for {{boss}}', 'Unknown placeholder {{boss}}'],
    [BODY, 'Your CTC is {{ctc}}', 'Unknown placeholder {{ctc}}'],
    [BODY, 'x'.repeat(2001), 'Use at most 2000 characters.'],
    [BODY, 42, 'Enter some text.'],
  ])(
    'refuses %s = %j with 400 and stores nothing',
    async (key, value, sentence) => {
      const res = await put(cookies.boss, `/settings/app/${key}`, { value });
      expect(res.status).toBe(400);
      expect(JSON.stringify(res.body.message)).toContain(sentence);
      expect(await prisma.appSetting.count({ where: { key } })).toBe(0);
      expect(
        await prisma.appSettingChange.count({ where: { settingKey: key } }),
      ).toBe(0);
    },
  );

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
