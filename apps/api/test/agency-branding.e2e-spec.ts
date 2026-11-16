import { randomInt, randomUUID } from 'node:crypto';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { INestApplication } from '@nestjs/common';
import { LOGO_MAX_BYTES, ROLES, type Role } from '@fa/shared';
import {
  createTransport,
  type SendMailOptions,
  type Transporter,
} from 'nodemailer';
import request from 'supertest';
import { addDays, indiaDay, toDbDate } from './../src/common/date-only.js';
import {
  MAIL_TRANSPORT_FACTORY,
  type MailTransportFactory,
} from './../src/mail/mail.service.js';
import { PrismaService } from './../src/prisma/prisma.service.js';
import {
  COMPANY_STATUTORY,
  ensureCompanySettings,
} from './company-settings-fixture.js';
import {
  type TestUser,
  bootApp,
  createDeepa,
  sessionFor,
  userIds,
  deleteAgencySubscriptions,
} from './helpers.js';
import { solidPng } from './logo-fixture.js';

type Branding = {
  agencyName: string;
  accentColor: string | null;
  tagline: string | null;
  footerNote: string | null;
  logo: {
    fileName: string;
    mimeType: string;
    sizeBytes: number;
    width: number;
    height: number;
  } | null;
  updatedAt: string | null;
};

type Template = {
  key: string;
  subject: string;
  body: string;
  isDefault: boolean;
  previewSubject: string;
  previewBody: string;
};

const MAIL_ENV = {
  SMTP_HOST: 'smtp.example.test',
  SMTP_PORT: '587',
  SMTP_USER: 'accounts@example.test',
  SMTP_PASSWORD: 'e2e-secret-password',
  MAIL_FROM: 'Deepa Staffing <accounts@example.test>',
  MAIL_REPLY_TO: 'help@example.test',
};

function binary(
  res: request.Response,
  done: (err: Error | null, body: Buffer) => void,
) {
  const chunks: Buffer[] = [];
  res.on('data', (chunk: Buffer) => chunks.push(chunk));
  res.on('end', () => done(null, Buffer.concat(chunks)));
}

function randomPhone(): string {
  return `7${String(randomInt(0, 1_000_000_000)).padStart(9, '0')}`;
}

// T-827 (F-094, D-690 to D-692): an agency's logo, invoice look and mail wording. Every write here is on
// two agencies made for this file, never the bootstrap one, which other files share while they run.
describe('Agency branding (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let uploadDir: string;
  const previousUploadDir = process.env.UPLOAD_DIR;
  const savedEnv = new Map<string, string | undefined>();
  const agencyIds: string[] = [];
  const clientIds: string[] = [];
  const sent: Record<string, unknown>[] = [];

  type Staff = Record<Role, TestUser>;
  let x: Staff;
  let y: Staff;
  let xAgencyId: string;
  let yAgencyId: string;
  let cookies: { x: Record<Role, string>; y: Record<Role, string> };

  const http = () => request(app.getHttpServer());
  const get = (cookie: string, path: string) =>
    http().get(`/api/v1${path}`).set('Cookie', cookie);
  const write = (
    method: 'put' | 'post',
    cookie: string,
    path: string,
    body: object = {},
  ) =>
    http()
      [method](`/api/v1${path}`)
      .set('Cookie', cookie)
      .set('X-Requested-With', 'fetch')
      .send(body);
  const del = (cookie: string, path: string) =>
    http()
      .delete(`/api/v1${path}`)
      .set('Cookie', cookie)
      .set('X-Requested-With', 'fetch');
  const upload = (cookie: string, data: Buffer, filename: string) =>
    http()
      .put('/api/v1/agency-branding/logo')
      .set('Cookie', cookie)
      .set('X-Requested-With', 'fetch')
      .attach('file', data, filename);
  const storedFiles = () => readdir(uploadDir).catch(() => [] as string[]);

  const factory: MailTransportFactory = (): Transporter => {
    const json = createTransport({ jsonTransport: true });
    return {
      sendMail: async (message: SendMailOptions) => {
        const info = (await json.sendMail(message)) as unknown as {
          message: string;
        };
        sent.push(JSON.parse(info.message) as Record<string, unknown>);
        return info;
      },
      close: () => undefined,
    } as unknown as Transporter;
  };

  async function staffOf(agencyId: string): Promise<Staff> {
    const extra = { agencyId };
    const boss = await createDeepa('BOSS', null, extra);
    const manager = await createDeepa('MANAGER', boss.id, extra);
    const tl = await createDeepa('TL', manager.id, extra);
    const recruiter = await createDeepa('RECRUITER', tl.id, extra);
    const accounts = await createDeepa('ACCOUNTS', manager.id, extra);
    return {
      BOSS: boss,
      MANAGER: manager,
      TL: tl,
      RECRUITER: recruiter,
      ACCOUNTS: accounts,
    };
  }

  async function cookiesOf(staff: Staff): Promise<Record<Role, string>> {
    return {
      BOSS: await sessionFor(staff.BOSS),
      MANAGER: await sessionFor(staff.MANAGER),
      TL: await sessionFor(staff.TL),
      RECRUITER: await sessionFor(staff.RECRUITER),
      ACCOUNTS: await sessionFor(staff.ACCOUNTS),
    };
  }

  beforeAll(async () => {
    uploadDir = await mkdtemp(join(tmpdir(), 'fa-t827-uploads-'));
    process.env.UPLOAD_DIR = uploadDir;
    for (const key of Object.keys(MAIL_ENV)) {
      savedEnv.set(key, process.env[key]);
    }
    Object.assign(process.env, MAIL_ENV);
    ({ app, prisma } = await bootApp({
      overrides: [{ provide: MAIL_TRANSPORT_FACTORY, useValue: factory }],
    }));
    await ensureCompanySettings(prisma);
    const a = await prisma.agency.create({
      data: { name: 'Deepa Staffing X' },
      select: { id: true },
    });
    const b = await prisma.agency.create({
      data: { name: 'Deepa Staffing Y' },
      select: { id: true },
    });
    xAgencyId = a.id;
    yAgencyId = b.id;
    agencyIds.push(a.id, b.id);
    x = await staffOf(xAgencyId);
    // Company details are per agency (T-1500): X raises invoices, so it has its own.
    await prisma.companySettings.create({
      data: {
        agencyId: xAgencyId,
        gstin: '27AAPFU0939F1ZV',
        state: 'Maharashtra',
        ...COMPANY_STATUTORY,
        updatedById: x.BOSS.id,
      },
    });
    y = await staffOf(yAgencyId);
    cookies = { x: await cookiesOf(x), y: await cookiesOf(y) };
  });

  afterAll(async () => {
    const mine = { clientId: { in: clientIds } };
    await prisma.invoiceEmail.deleteMany({ where: { invoice: mine } });
    await prisma.invoiceLine.deleteMany({ where: { invoice: mine } });
    await prisma.invoice.deleteMany({ where: mine });
    const submissions = { requirement: { clientId: { in: clientIds } } };
    await prisma.joining.deleteMany({ where: { submission: submissions } });
    await prisma.submissionStageChange.deleteMany({
      where: { submission: submissions },
    });
    await prisma.submission.deleteMany({ where: submissions });
    await prisma.candidate.deleteMany({ where: { ownerId: { in: userIds } } });
    await prisma.requirement.deleteMany({
      where: { clientId: { in: clientIds } },
    });
    await prisma.clientContact.deleteMany({
      where: { clientId: { in: clientIds } },
    });
    await prisma.client.deleteMany({ where: { id: { in: clientIds } } });
    await prisma.agencyNotificationTemplate.deleteMany({
      where: { agencyId: { in: agencyIds } },
    });
    await prisma.invoiceSeries.deleteMany({
      where: { agencyId: { in: agencyIds } },
    });
    await prisma.companySettings.deleteMany({
      where: { agencyId: { in: agencyIds } },
    });
    await prisma.agencyBranding.deleteMany({
      where: { agencyId: { in: agencyIds } },
    });
    for (const role of [...ROLES].reverse()) {
      await prisma.user.deleteMany({
        where: { id: { in: userIds }, role, reportsToId: { not: null } },
      });
    }
    await deleteAgencySubscriptions(prisma, agencyIds);
    await prisma.subscriptionChange.deleteMany({
      where: { subscription: { agencyId: { in: agencyIds } } },
    });
    await prisma.agencySubscription.deleteMany({
      where: { agencyId: { in: agencyIds } },
    });
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await prisma.agency.deleteMany({ where: { id: { in: agencyIds } } });
    await app.close();
    await rm(uploadDir, { recursive: true, force: true });
    if (previousUploadDir === undefined) delete process.env.UPLOAD_DIR;
    else process.env.UPLOAD_DIR = previousUploadDir;
    for (const [key, value] of savedEnv) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });

  describe('who may use it', () => {
    const routes = [
      ['get', '/agency-branding'],
      ['get', '/agency-branding/logo'],
      ['get', '/agency-branding/templates'],
    ] as const;

    it.each(['MANAGER', 'TL', 'RECRUITER'] as const)(
      'a %s can neither read nor write it',
      async (role) => {
        for (const [, path] of routes) {
          expect((await get(cookies.x[role], path)).status).toBe(403);
        }
        const attempts = [
          await write('put', cookies.x[role], '/agency-branding', {
            tagline: 'x',
          }),
          await upload(cookies.x[role], solidPng(4), 'logo.png'),
          await del(cookies.x[role], '/agency-branding/logo'),
          await write(
            'put',
            cookies.x[role],
            '/agency-branding/templates/INVOICE_EMAIL',
            {
              subject: 's',
              body: 'b',
            },
          ),
          await write(
            'post',
            cookies.x[role],
            '/agency-branding/templates/INVOICE_EMAIL/reset',
          ),
        ];
        expect(attempts.map((r) => r.status)).toEqual([
          403, 403, 403, 403, 403,
        ]);
      },
    );

    it('Accounts reads but cannot write', async () => {
      expect((await get(cookies.x.ACCOUNTS, '/agency-branding')).status).toBe(
        200,
      );
      expect(
        (await get(cookies.x.ACCOUNTS, '/agency-branding/templates')).status,
      ).toBe(200);
      const attempts = [
        await write('put', cookies.x.ACCOUNTS, '/agency-branding', {
          tagline: 'x',
        }),
        await upload(cookies.x.ACCOUNTS, solidPng(4), 'logo.png'),
        await del(cookies.x.ACCOUNTS, '/agency-branding/logo'),
      ];
      expect(attempts.map((r) => r.status)).toEqual([403, 403, 403]);
    });

    it('needs a session', async () => {
      expect((await http().get('/api/v1/agency-branding')).status).toBe(401);
    });
  });

  describe('the invoice look', () => {
    it('starts empty and carries the agency name', async () => {
      const res = await get(cookies.x.BOSS, '/agency-branding');
      expect(res.status).toBe(200);
      expect(res.body).toEqual({
        agencyName: 'Deepa Staffing X',
        accentColor: null,
        tagline: null,
        footerNote: null,
        logo: null,
        updatedAt: null,
      });
    });

    it('saves the colour in capitals, a one-line tagline and a footer, and clears them', async () => {
      const res = await write('put', cookies.x.BOSS, '/agency-branding', {
        accentColor: '#1f4e79',
        tagline: '  Hiring   made simple ',
        footerNote: 'deepa.example.test',
      });
      expect(res.status, JSON.stringify(res.body)).toBe(200);
      expect(res.body).toMatchObject({
        accentColor: '#1F4E79',
        tagline: 'Hiring made simple',
        footerNote: 'deepa.example.test',
      });
      // A field left out stays.
      const partial = await write('put', cookies.x.BOSS, '/agency-branding', {
        tagline: '',
      });
      expect(partial.body).toMatchObject({
        accentColor: '#1F4E79',
        tagline: null,
        footerNote: 'deepa.example.test',
      });
      const cleared = await write('put', cookies.x.BOSS, '/agency-branding', {
        accentColor: null,
        footerNote: null,
      });
      expect(cleared.body).toMatchObject({
        accentColor: null,
        footerNote: null,
      });
    });

    it('refuses a bad colour, a long text and unknown fields', async () => {
      const bad = await write('put', cookies.x.BOSS, '/agency-branding', {
        accentColor: 'blue',
      });
      expect(bad.status).toBe(400);
      expect(
        (bad.body as { fields: Record<string, string[]> }).fields,
      ).toHaveProperty('accentColor');
      expect(
        (
          await write('put', cookies.x.BOSS, '/agency-branding', {
            tagline: 'x'.repeat(121),
          })
        ).status,
      ).toBe(400);
      expect(
        (
          await write('put', cookies.x.BOSS, '/agency-branding', {
            agencyId: yAgencyId,
          })
        ).status,
      ).toBe(400);
    });
  });

  describe('the logo', () => {
    it('is 404 before there is one', async () => {
      expect((await get(cookies.x.BOSS, '/agency-branding/logo')).status).toBe(
        404,
      );
      expect((await del(cookies.x.BOSS, '/agency-branding/logo')).status).toBe(
        404,
      );
    });

    it('stores a PNG by its bytes and serves it back as it was', async () => {
      const png = solidPng(8);
      const res = await upload(cookies.x.BOSS, png, 'My Logo.png');
      expect(res.status, JSON.stringify(res.body)).toBe(200);
      expect((res.body as Branding).logo).toEqual({
        fileName: 'My Logo.png',
        mimeType: 'image/png',
        sizeBytes: png.length,
        width: 8,
        height: 8,
      });
      expect(await storedFiles()).toHaveLength(1);
      const file = await get(cookies.x.ACCOUNTS, '/agency-branding/logo')
        .buffer(true)
        .parse(binary);
      expect(file.status).toBe(200);
      expect(file.headers['content-type']).toContain('image/png');
      expect((file.body as Buffer).equals(png)).toBe(true);
    });

    it('a replacement removes the old file', async () => {
      const second = solidPng(16, [200, 0, 0, 255]);
      const res = await upload(cookies.x.BOSS, second, 'new.png');
      expect(res.status).toBe(200);
      expect((res.body as Branding).logo).toMatchObject({
        width: 16,
        height: 16,
      });
      expect(await storedFiles()).toHaveLength(1);
    });

    it('refuses what is not a usable image, whatever it is called', async () => {
      const before = await storedFiles();
      const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"></svg>');
      const pdf = Buffer.from('%PDF-1.4 not a logo');
      const refused = [
        await upload(cookies.x.BOSS, svg, 'logo.png'),
        await upload(cookies.x.BOSS, pdf, 'logo.png'),
        await upload(
          cookies.x.BOSS,
          solidPng(4, [1, 2, 3, 255], { interlace: 1 }),
          'logo.png',
        ),
        await upload(cookies.x.BOSS, solidPng(4).subarray(0, 40), 'logo.png'),
        await upload(cookies.x.BOSS, Buffer.alloc(0), 'logo.png'),
        await upload(
          cookies.x.BOSS,
          Buffer.alloc(LOGO_MAX_BYTES + 10, 1),
          'logo.png',
        ),
      ];
      expect(refused.map((r) => r.status)).toEqual([
        400, 400, 400, 400, 400, 400,
      ]);
      expect((refused[0]!.body as { message: string }).message).toContain(
        'PNG or a JPEG',
      );
      expect((refused[5]!.body as { message: string }).message).toContain(
        '512 KB',
      );
      expect(await storedFiles()).toEqual(before);
      // The stored logo is still the last good one.
      expect(
        ((await get(cookies.x.BOSS, '/agency-branding')).body as Branding).logo,
      ).toMatchObject({ width: 16 });
    });

    it('needs the file field', async () => {
      const res = await http()
        .put('/api/v1/agency-branding/logo')
        .set('Cookie', cookies.x.BOSS)
        .set('X-Requested-With', 'fetch');
      expect(res.status).toBe(400);
    });

    it('shows in the shell for every role of the agency and for no other agency (T-1531)', async () => {
      expect(
        (await upload(cookies.x.BOSS, solidPng(6), 'logo.png')).status,
      ).toBe(200);
      const shell = await get(cookies.x.RECRUITER, '/agency-branding/shell');
      expect(shell.status).toBe(200);
      expect(shell.body).toMatchObject({ agencyName: expect.any(String) });
      expect(
        (shell.body as { logoVersion: string | null }).logoVersion,
      ).not.toBeNull();
      const file = await get(
        cookies.x.RECRUITER,
        '/agency-branding/shell/logo',
      );
      expect(file.status).toBe(200);
      expect(file.headers['content-type']).toContain('image/png');
      // Another agency has its own shell and no logo of ours.
      const other = await get(cookies.y.RECRUITER, '/agency-branding/shell');
      expect(
        (other.body as { logoVersion: string | null }).logoVersion,
      ).not.toBe((shell.body as { logoVersion: string | null }).logoVersion);
      expect((await get('', '/agency-branding/shell')).status).toBe(401);
    });

    it('is removed with its file', async () => {
      const res = await del(cookies.x.BOSS, '/agency-branding/logo');
      expect(res.status).toBe(200);
      expect((res.body as Branding).logo).toBeNull();
      expect(await storedFiles()).toHaveLength(0);
      expect((await get(cookies.x.BOSS, '/agency-branding/logo')).status).toBe(
        404,
      );
    });
  });

  describe('mail templates', () => {
    const path = '/agency-branding/templates';

    it('lists the shipped wording with a preview until the agency writes its own', async () => {
      const res = await get(cookies.x.BOSS, path);
      expect(res.status).toBe(200);
      const items = (res.body as { items: Template[] }).items;
      expect(items.map((t) => t.key)).toEqual([
        'INVOICE_EMAIL',
        'INVOICE_REMINDER_EMAIL',
        'OFFER_LETTER_EMAIL',
        'SCHEDULED_REPORT_EMAIL',
      ]);
      expect(items.every((t) => t.isDefault)).toBe(true);
      expect(items[0]!.previewSubject).toBe(
        'Invoice FA/26-27/0001 from Your agency',
      );
      expect(items[0]!.previewBody).not.toContain('{{');
    });

    it('saves the agency’s own wording and previews it', async () => {
      const res = await write('put', cookies.x.BOSS, `${path}/INVOICE_EMAIL`, {
        subject: 'Bill {{invoiceNumber}} from {{agencyName}}',
        body: 'Dear {{contactName}}, please pay {{amount}} by {{dueDate}}.',
      });
      expect(res.status, JSON.stringify(res.body)).toBe(200);
      expect(res.body).toMatchObject({
        key: 'INVOICE_EMAIL',
        isDefault: false,
        previewSubject: 'Bill FA/26-27/0001 from Your agency',
        previewBody: 'Dear Deepa, please pay INR 42,480.00 by 30 Nov 2026.',
      });
    });

    it('refuses a name the mail does not fill in, and a subject on two lines', async () => {
      const unknown = await write(
        'put',
        cookies.x.BOSS,
        `${path}/INVOICE_EMAIL`,
        {
          subject: 'Bill {{invoiceNumber}}',
          body: 'Still owed: {{outstanding}} and {{secret}}',
        },
      );
      expect(unknown.status).toBe(400);
      const fields = (unknown.body as { fields: Record<string, string[]> })
        .fields;
      expect(fields['body']?.[0]).toContain('{{outstanding}}');
      expect(fields['body']?.[0]).toContain('{{secret}}');
      const lines = await write(
        'put',
        cookies.x.BOSS,
        `${path}/INVOICE_EMAIL`,
        {
          subject: 'Bill\nBcc: x@example.test',
          body: 'Hello',
        },
      );
      expect(lines.status).toBe(400);
      expect(
        (lines.body as { fields: Record<string, string[]> }).fields,
      ).toHaveProperty('subject');
      const empty = await write(
        'put',
        cookies.x.BOSS,
        `${path}/INVOICE_EMAIL`,
        {
          subject: '  ',
          body: '',
        },
      );
      expect(empty.status).toBe(400);
      // The saved wording is untouched.
      const list = (await get(cookies.x.BOSS, path)).body as {
        items: Template[];
      };
      expect(list.items[0]!.subject).toBe(
        'Bill {{invoiceNumber}} from {{agencyName}}',
      );
    });

    it('answers 404 for a mail that does not exist', async () => {
      expect(
        (
          await write('put', cookies.x.BOSS, `${path}/NOT_A_MAIL`, {
            subject: 's',
            body: 'b',
          })
        ).status,
      ).toBe(404);
      expect(
        (await write('post', cookies.x.BOSS, `${path}/NOT_A_MAIL/reset`))
          .status,
      ).toBe(404);
    });

    it('goes back to the shipped wording on reset', async () => {
      const res = await write(
        'post',
        cookies.x.BOSS,
        `${path}/INVOICE_EMAIL/reset`,
      );
      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({ isDefault: true });
      expect((res.body as Template).subject).toBe(
        'Invoice {{invoiceNumber}} from {{agencyName}}',
      );
    });
  });

  describe('one agency never sees or changes another’s', () => {
    it('keeps colour, logo and wording apart', async () => {
      await write('put', cookies.x.BOSS, '/agency-branding', {
        accentColor: '#112233',
        tagline: 'X tagline',
      });
      await write(
        'put',
        cookies.x.BOSS,
        '/agency-branding/templates/INVOICE_REMINDER_EMAIL',
        {
          subject: 'X reminder {{invoiceNumber}}',
          body: 'X body',
        },
      );
      const xLogo = solidPng(8, [10, 20, 30, 255]);
      expect((await upload(cookies.x.BOSS, xLogo, 'x.png')).status).toBe(200);

      // Y sees none of it.
      const yBranding = (await get(cookies.y.BOSS, '/agency-branding'))
        .body as Branding;
      expect(yBranding).toMatchObject({
        agencyName: 'Deepa Staffing Y',
        accentColor: null,
        tagline: null,
        logo: null,
      });
      expect(
        (await get(cookies.y.ACCOUNTS, '/agency-branding/logo')).status,
      ).toBe(404);
      const yTemplates = (
        await get(cookies.y.BOSS, '/agency-branding/templates')
      ).body as {
        items: Template[];
      };
      expect(yTemplates.items.every((t) => t.isDefault)).toBe(true);

      // Y's own save and logo do not touch X.
      const yLogo = solidPng(12, [200, 100, 0, 255]);
      expect((await upload(cookies.y.BOSS, yLogo, 'y.png')).status).toBe(200);
      await write('put', cookies.y.BOSS, '/agency-branding', {
        accentColor: '#AABBCC',
      });
      const xBranding = (await get(cookies.x.BOSS, '/agency-branding'))
        .body as Branding;
      expect(xBranding).toMatchObject({
        accentColor: '#112233',
        tagline: 'X tagline',
        logo: { width: 8 },
      });
      const fileX = await get(cookies.x.BOSS, '/agency-branding/logo')
        .buffer(true)
        .parse(binary);
      const fileY = await get(cookies.y.BOSS, '/agency-branding/logo')
        .buffer(true)
        .parse(binary);
      expect((fileX.body as Buffer).equals(xLogo)).toBe(true);
      expect((fileY.body as Buffer).equals(yLogo)).toBe(true);

      // Y removing its logo leaves X's.
      expect((await del(cookies.y.BOSS, '/agency-branding/logo')).status).toBe(
        200,
      );
      expect((await get(cookies.x.BOSS, '/agency-branding/logo')).status).toBe(
        200,
      );
    });

    it('a request cannot name another agency', async () => {
      const res = await write('put', cookies.y.BOSS, '/agency-branding', {
        agencyId: xAgencyId,
        tagline: 'hijack',
      });
      expect(res.status).toBe(400);
      expect(
        ((await get(cookies.x.BOSS, '/agency-branding')).body as Branding)
          .tagline,
      ).toBe('X tagline');
    });
  });

  describe('on the invoice and its mail', () => {
    async function invoiceInX() {
      const client = await prisma.client.create({
        data: {
          approvalStatus: 'APPROVED',
          agencyId: xAgencyId,
          name: `Deepa Textiles ${randomUUID().slice(0, 8)}`,
          gstin: '27BBBBB1111B1Z5',
          address: '7 Sample Lane, Pune, Maharashtra 411002',
          feePaise: 3_600_000,
          billingDays: 0,
          managerId: x.MANAGER.id,
          createdById: x.BOSS.id,
        },
        select: { id: true },
      });
      clientIds.push(client.id);
      await prisma.clientContact.create({
        data: {
          clientId: client.id,
          name: 'Deepa Billing',
          email: 'billing@deepa-textiles.example.test',
          isPrimary: true,
        },
      });
      const candidate = await prisma.candidate.create({
        data: {
          agencyId: xAgencyId,
          name: `Deepa Candidate ${randomUUID().slice(0, 8)}`,
          phone: randomPhone(),
          ownerId: x.RECRUITER.id,
        },
        select: { id: true },
      });
      const requirement = await prisma.requirement.create({
        data: {
          clientId: client.id,
          title: `Telecaller ${randomUUID().slice(0, 8)}`,
          createdById: x.MANAGER.id,
        },
        select: { id: true },
      });
      const submission = await prisma.submission.create({
        data: {
          candidateId: candidate.id,
          requirementId: requirement.id,
          ownerId: x.RECRUITER.id,
          stage: 'JOINED',
        },
        select: { id: true },
      });
      const joining = await prisma.joining.create({
        data: {
          submissionId: submission.id,
          joiningDate: toDbDate(addDays(indiaDay(new Date()), -5)),
          createdById: x.MANAGER.id,
        },
        select: { id: true },
      });
      const res = await write('post', cookies.x.ACCOUNTS, '/invoices', {
        clientId: client.id,
        joiningIds: [joining.id],
      });
      expect(res.status, JSON.stringify(res.body)).toBe(201);
      return res.body as { id: string; number: string };
    }

    it('prints the agency’s logo and colour on the PDF and mails its own wording', async () => {
      const invoice = await invoiceInX();
      await write(
        'put',
        cookies.x.BOSS,
        '/agency-branding/templates/INVOICE_EMAIL',
        {
          subject: 'Bill {{invoiceNumber}} from {{agencyName}}',
          body: 'Dear {{contactName}}, please pay {{amount}} by {{dueDate}}.',
        },
      );
      const pdf = await get(cookies.x.ACCOUNTS, `/invoices/${invoice.id}/pdf`)
        .buffer(true)
        .parse(binary);
      expect(pdf.status).toBe(200);
      const text = (pdf.body as Buffer).toString('latin1');
      expect(text).toContain('/Subtype /Image');
      expect(text).toContain('(X tagline)');
      expect(text).toContain('0.07 0.13 0.2 rg');

      const before = sent.length;
      const mail = await write(
        'post',
        cookies.x.ACCOUNTS,
        `/invoices/${invoice.id}/email`,
      );
      expect(mail.status, JSON.stringify(mail.body)).toBe(200);
      expect(sent).toHaveLength(before + 1);
      const message = sent.at(-1)!;
      expect(message.subject).toBe(
        `Bill ${invoice.number} from Deepa Staffing X`,
      );
      expect(String(message.text)).toMatch(
        /^Dear Deepa Billing, please pay INR /,
      );
      const attachments = message.attachments as { content: string }[];
      expect(
        Buffer.from(attachments[0]!.content, 'base64')
          .toString('latin1')
          .includes('/Subtype /Image'),
      ).toBe(true);
    });

    it('another agency’s Owner cannot reach the invoice, so never its branding either', async () => {
      const invoice = await invoiceInX();
      expect(
        (await get(cookies.y.ACCOUNTS, `/invoices/${invoice.id}/pdf`)).status,
      ).toBe(404);
    });
  });
});
