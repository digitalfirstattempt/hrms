import { BOOTSTRAP_AGENCY_ID } from './../src/common/agency.js';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { INestApplication } from '@nestjs/common';
import {
  CLIENT_ONBOARDING_MAX_DOCUMENTS,
  EMPLOYEE_DOCUMENT_MAX_BYTES,
  ROLES,
} from '@fa/shared';
import request from 'supertest';
import { MAIL_TRANSPORT_FACTORY } from './../src/mail/mail.service.js';
import { IntakeThrottle } from './../src/client-onboarding/intake-throttle.js';
import {
  hashOnboardingToken,
  newOnboardingToken,
} from './../src/client-onboarding/onboarding-token.js';
import { PrismaService } from './../src/prisma/prisma.service.js';
import {
  type TestUser,
  bootApp,
  createDeepa,
  sessionFor,
  userIds,
} from './helpers.js';

const PDF = Buffer.from('%PDF-1.7\nDeepa onboarding document\n%%EOF\n');
const PNG = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  Buffer.from('Deepa png body'),
]);

function binary(
  res: request.Response,
  done: (err: Error | null, body: Buffer) => void,
) {
  const chunks: Buffer[] = [];
  res.on('data', (chunk: Buffer) => chunks.push(chunk));
  res.on('end', () => done(null, Buffer.concat(chunks)));
}

const MAIL_ENV = {
  SMTP_HOST: 'smtp.example.test',
  SMTP_PORT: '587',
  SMTP_USER: 'deepa',
  SMTP_PASSWORD: 'deepa-smtp-password',
  MAIL_FROM: 'First Attempt <hello@example.test>',
};
const sentMail: { to: string; text: string }[] = [];

const DETAILS = {
  companyName: 'Deepa Textiles Pvt Ltd',
  industry: 'Textiles',
  gstin: '27AAPFU0939F1ZV',
  address: '1 Mill Road',
  city: 'Pune',
  state: 'Maharashtra',
  contacts: [
    { name: 'Deepa', designation: 'HR head', email: 'deepa@example.test' },
    { name: 'Deepa Two', phone: '+91 98765 43210' },
  ],
};

// T-830 (F-097, D-324): a client company opens a staff-issued link and sends details and documents.
// Staff review it and approve it into a Client (through ClientsService) or reject it. The public side
// has no session, answers one 404 for every bad link and never returns a client.
describe('Client self-onboarding (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let uploadDir: string;
  const previousUploadDir = process.env.UPLOAD_DIR;
  const inviteIds: string[] = [];
  const matchClientIds: string[] = [];

  let boss: TestUser;
  let manager: TestUser;
  let otherManager: TestUser;
  let tl: TestUser;
  let recruiter: TestUser;
  let accounts: TestUser;
  const c: Record<string, string> = {};

  const http = () => request(app.getHttpServer());
  const staffGet = (cookie: string, path: string) =>
    http().get(`/api/v1/client-onboarding${path}`).set('Cookie', cookie);
  const staffPost = (cookie: string, path: string, body: object = {}) =>
    http()
      .post(`/api/v1/client-onboarding${path}`)
      .set('Cookie', cookie)
      .set('X-Requested-With', 'fetch')
      .send(body);
  const pubGet = (token: string) =>
    http().get(`/api/v1/client-onboarding/public/${token}`);
  const pubSubmit = (token: string, body: object = DETAILS) =>
    http()
      .post(`/api/v1/client-onboarding/public/${token}`)
      .set('X-Requested-With', 'fetch')
      .send(body);
  const pubUpload = (
    token: string,
    file: Buffer,
    filename: string,
    kind = 'GST_CERTIFICATE',
  ) =>
    http()
      .post(`/api/v1/client-onboarding/public/${token}/documents`)
      .query({ kind })
      .set('X-Requested-With', 'fetch')
      .attach('file', file, filename);

  /** A link issued through the API by `cookie`; returns its id and token. */
  async function issue(cookie: string, body: object = {}) {
    const res = await staffPost(cookie, '/invites', body).expect(201);
    inviteIds.push(res.body.id);
    return { id: res.body.id as string, token: res.body.token as string };
  }

  /** A link with a submission, made through the public API. */
  async function submitted(cookie: string) {
    const link = await issue(cookie, { companyHint: 'Deepa Textiles' });
    const res = await pubSubmit(link.token).expect(201);
    const sub = await prisma.clientOnboardingSubmission.findUniqueOrThrow({
      where: { inviteId: link.id },
      select: { id: true },
    });
    return { ...link, submissionId: sub.id, reference: res.body.reference };
  }

  beforeAll(async () => {
    uploadDir = await mkdtemp(join(tmpdir(), 'fa-onboarding-'));
    process.env.UPLOAD_DIR = uploadDir;
    // The real limits get their own test below; the rest of the file makes many requests from one IP.
    ({ app, prisma } = await bootApp({
      overrides: [
        { provide: IntakeThrottle, useValue: { hit: () => {} } },
        {
          provide: MAIL_TRANSPORT_FACTORY,
          useValue: () => ({
            sendMail: (m: { to: string; text: string }) => {
              sentMail.push(m);
              return Promise.resolve({ messageId: '<m@test>' });
            },
            close: () => {},
          }),
        },
      ],
    }));
    boss = await createDeepa('BOSS');
    manager = await createDeepa('MANAGER', boss.id);
    otherManager = await createDeepa('MANAGER', boss.id);
    tl = await createDeepa('TL', manager.id);
    recruiter = await createDeepa('RECRUITER', tl.id);
    accounts = await createDeepa('ACCOUNTS', manager.id);
    c.boss = await sessionFor(boss);
    c.manager = await sessionFor(manager);
    c.otherManager = await sessionFor(otherManager);
    c.tl = await sessionFor(tl);
    c.recruiter = await sessionFor(recruiter);
    c.accounts = await sessionFor(accounts);
  });

  afterAll(async () => {
    const submissions = await prisma.clientOnboardingSubmission.findMany({
      where: { inviteId: { in: inviteIds } },
      select: { clientId: true },
    });
    const clientIds = submissions.flatMap((s) =>
      s.clientId ? [s.clientId] : [],
    );
    await prisma.clientOnboardingEvent.deleteMany({
      where: { inviteId: { in: inviteIds } },
    });
    await prisma.clientOnboardingDocument.deleteMany({
      where: { submission: { inviteId: { in: inviteIds } } },
    });
    await prisma.clientOnboardingContact.deleteMany({
      where: { submission: { inviteId: { in: inviteIds } } },
    });
    await prisma.clientOnboardingSubmission.deleteMany({
      where: { inviteId: { in: inviteIds } },
    });
    await prisma.clientOnboardingInvite.deleteMany({
      where: { id: { in: inviteIds } },
    });
    await prisma.clientAgreementVersion.deleteMany({
      where: { agreement: { clientId: { in: clientIds } } },
    });
    await prisma.clientAgreement.deleteMany({
      where: { clientId: { in: clientIds } },
    });
    await prisma.clientGstCertificate.deleteMany({
      where: { clientId: { in: clientIds } },
    });
    await prisma.clientCommercialSnapshot.deleteMany({
      where: { clientId: { in: clientIds } },
    });
    await prisma.clientChange.deleteMany({
      where: { clientId: { in: clientIds } },
    });
    await prisma.clientContact.deleteMany({
      where: { clientId: { in: clientIds } },
    });
    await prisma.client.deleteMany({
      where: { id: { in: [...clientIds, ...matchClientIds] } },
    });
    for (const role of [...ROLES].reverse()) {
      await prisma.user.deleteMany({
        where: { id: { in: userIds }, role, reportsToId: { not: null } },
      });
    }
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await app.close();
    await rm(uploadDir, { recursive: true, force: true });
    if (previousUploadDir === undefined) delete process.env.UPLOAD_DIR;
    else process.env.UPLOAD_DIR = previousUploadDir;
  });

  describe('staff routes', () => {
    it('are closed to everyone but the Owner and Managers', async () => {
      await http().get('/api/v1/client-onboarding/invites').expect(401);
      for (const role of ['tl', 'recruiter', 'accounts']) {
        await staffGet(c[role]!, '/invites').expect(403);
        await staffGet(c[role]!, '/submissions').expect(403);
        await staffPost(c[role]!, '/invites').expect(403);
      }
    });

    it('issue a link that shows its token once and keeps only a hash', async () => {
      const { id, token } = await issue(c.manager!, {
        companyHint: 'Deepa Textiles',
        days: 7,
      });
      expect(token).toHaveLength(43);
      const row = await prisma.clientOnboardingInvite.findUniqueOrThrow({
        where: { id },
      });
      expect(row.tokenHash).toBe(hashOnboardingToken(token));
      expect(row.tokenHash).not.toContain(token);
      const list = await staffGet(c.manager!, '/invites').expect(200);
      const item = list.body.items.find((i: { id: string }) => i.id === id);
      expect(item).toMatchObject({
        state: 'OPEN',
        companyHint: 'Deepa Textiles',
      });
      expect(JSON.stringify(list.body)).not.toContain(token);
      await staffPost(c.boss!, '/invites', { days: 0 }).expect(400);
      await staffPost(c.boss!, '/invites', { days: 61 }).expect(400);
      await staffPost(c.boss!, '/invites', { nope: 1 }).expect(400);
    });

    it('scope links to the Manager who issued them (404 outside, the Owner sees all)', async () => {
      const { id } = await issue(c.manager!);
      const mine = await staffGet(c.manager!, '/invites?pageSize=100').expect(
        200,
      );
      expect(mine.body.items.some((i: { id: string }) => i.id === id)).toBe(
        true,
      );
      const theirs = await staffGet(
        c.otherManager!,
        '/invites?pageSize=100',
      ).expect(200);
      expect(theirs.body.items.some((i: { id: string }) => i.id === id)).toBe(
        false,
      );
      await staffPost(c.otherManager!, `/invites/${id}/revoke`).expect(404);
      const all = await staffGet(c.boss!, '/invites?pageSize=100').expect(200);
      expect(all.body.items.some((i: { id: string }) => i.id === id)).toBe(
        true,
      );
    });

    it('revoke an open link once, and a revoked link is closed to the client', async () => {
      const { id, token } = await issue(c.manager!);
      const res = await staffPost(c.manager!, `/invites/${id}/revoke`).expect(
        200,
      );
      expect(res.body.state).toBe('REVOKED');
      await staffPost(c.manager!, `/invites/${id}/revoke`).expect(409);
      await pubGet(token).expect(404);
      await pubSubmit(token).expect(404);
      const events = await prisma.clientOnboardingEvent.findMany({
        where: { inviteId: id },
        orderBy: { createdAt: 'asc' },
      });
      expect(events.map((e) => e.kind)).toEqual(['INVITED', 'REVOKED']);
      const revoked = await staffGet(
        c.manager!,
        '/invites?state=REVOKED&pageSize=100',
      ).expect(200);
      expect(
        revoked.body.items.every(
          (i: { state: string }) => i.state === 'REVOKED',
        ),
      ).toBe(true);
    });
  });

  describe('emailing the link (T-830d)', () => {
    const saved = Object.fromEntries(
      Object.keys(MAIL_ENV).map((k) => [k, process.env[k]]),
    );
    const restore = () => {
      for (const [k, v] of Object.entries(saved)) {
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
      }
    };
    afterEach(restore);

    it('is 409 and makes no link while mail is not set up', async () => {
      for (const k of Object.keys(MAIL_ENV)) process.env[k] = '';
      const before = await prisma.clientOnboardingInvite.count();
      const res = await staffPost(c.manager, '/invites', {
        email: 'deepa@example.test',
      });
      expect(res.status).toBe(409);
      expect(res.body.message).toBe('Email is not set up.');
      expect(await prisma.clientOnboardingInvite.count()).toBe(before);
    });

    it('rejects a bad address with 400', async () => {
      await staffPost(c.manager, '/invites', { email: 'not-an-email' }).expect(
        400,
      );
    });

    it('emails the link and logs an EMAILED event', async () => {
      Object.assign(process.env, MAIL_ENV);
      sentMail.length = 0;
      const res = await staffPost(c.manager, '/invites', {
        email: 'deepa@example.test',
        companyHint: 'Deepa Textiles',
      }).expect(201);
      inviteIds.push(res.body.id);
      expect(res.body.emailedTo).toBe('deepa@example.test');
      expect(sentMail).toHaveLength(1);
      expect(sentMail[0]!.to).toBe('deepa@example.test');
      expect(sentMail[0]!.text).toContain(`/onboard/${res.body.token}`);
      const events = await prisma.clientOnboardingEvent.findMany({
        where: { inviteId: res.body.id },
        select: { kind: true, reason: true },
        orderBy: { createdAt: 'asc' },
      });
      expect(events.map((e) => e.kind).sort()).toEqual(['EMAILED', 'INVITED']);
    });

    it('makes a link and sends nothing without an email', async () => {
      Object.assign(process.env, MAIL_ENV);
      sentMail.length = 0;
      const res = await staffPost(c.manager, '/invites', {}).expect(201);
      inviteIds.push(res.body.id);
      expect(res.body.emailedTo).toBeNull();
      expect(sentMail).toHaveLength(0);
    });
  });

  describe('public intake', () => {
    it('answers one 404 for a malformed, unknown, expired or revoked link', async () => {
      const expiredToken = newOnboardingToken();
      const expired = await prisma.clientOnboardingInvite.create({
        data: {
          tokenHash: hashOnboardingToken(expiredToken),
          expiresAt: new Date(Date.now() - 1000),
          createdById: boss.id,
        },
      });
      inviteIds.push(expired.id);
      const bodies: unknown[] = [];
      for (const token of [
        'short',
        'x'.repeat(43),
        newOnboardingToken(),
        expiredToken,
      ]) {
        const res = await pubGet(token).expect(404);
        bodies.push(res.body);
      }
      expect(new Set(bodies.map((b) => JSON.stringify(b))).size).toBe(1);
      await pubSubmit(expiredToken).expect(404);
      await pubUpload(expiredToken, PDF, 'a.pdf').expect(404);
    });

    it('greets with the hint and exposes nothing else', async () => {
      const { token } = await issue(c.manager!, {
        companyHint: 'Deepa Textiles',
      });
      const res = await pubGet(token).expect(200);
      expect(Object.keys(res.body).sort()).toEqual([
        'companyHint',
        'documentCount',
        'expiresAt',
        'maxDocuments',
        'submitted',
      ]);
      expect(res.body).toMatchObject({
        companyHint: 'Deepa Textiles',
        submitted: false,
      });
    });

    it('needs X-Requested-With on writes', async () => {
      const { token } = await issue(c.manager!);
      await http()
        .post(`/api/v1/client-onboarding/public/${token}`)
        .send(DETAILS)
        .expect(403);
    });

    it('validates the details', async () => {
      const { token } = await issue(c.manager!);
      const bad = async (body: object) =>
        (await pubSubmit(token, body).expect(400)).body;
      expect(
        (await bad({ ...DETAILS, companyName: '  ' })).fields,
      ).toHaveProperty('companyName');
      expect((await bad({ ...DETAILS, gstin: 'nope' })).fields).toHaveProperty(
        'gstin',
      );
      expect((await bad({ ...DETAILS, contacts: [] })).fields).toHaveProperty(
        'contacts',
      );
      expect(
        (await bad({ ...DETAILS, contacts: [{ name: 'Deepa', email: 'x' }] }))
          .fields,
      ).toHaveProperty(['contacts.0.email']);
      expect(
        (
          await bad({
            ...DETAILS,
            contacts: Array.from({ length: 6 }, () => ({ name: 'Deepa' })),
          })
        ).fields,
      ).toHaveProperty('contacts');
      await bad({ ...DETAILS, status: 'APPROVED' });
      await bad({ ...DETAILS, managerId: boss.id });
      expect(
        await prisma.clientOnboardingSubmission.count({
          where: {
            inviteId: (
              await prisma.clientOnboardingInvite.findFirstOrThrow({
                where: { tokenHash: hashOnboardingToken(token) },
              })
            ).id,
          },
        }),
      ).toBe(0);
    });

    it('takes the details once, makes a pending submission and no client', async () => {
      const startedAt = new Date();
      const link = await issue(c.manager!);
      const res = await pubSubmit(link.token).expect(201);
      expect(res.body.reference).toMatch(/^ONB-\d{4,}$/);
      expect(Object.keys(res.body)).toEqual(['reference']);
      await pubSubmit(link.token).expect(409);
      expect((await pubGet(link.token).expect(200)).body.submitted).toBe(true);
      const sub = await prisma.clientOnboardingSubmission.findUniqueOrThrow({
        where: { inviteId: link.id },
        include: { contacts: true },
      });
      expect(sub.status).toBe('PENDING');
      expect(
        sub.contacts.filter((x) => x.isPrimary).map((x) => x.name),
      ).toEqual(['Deepa']);
      // Parallel specs make clients too, so look only for one this link could have made.
      expect(
        await prisma.client.count({
          where: { name: DETAILS.companyName, createdAt: { gte: startedAt } },
        }),
      ).toBe(0);
      const state = await staffGet(
        c.manager!,
        '/invites?state=USED&pageSize=100',
      ).expect(200);
      expect(
        state.body.items.some((i: { id: string }) => i.id === link.id),
      ).toBe(true);
    });

    it('needs the details before documents, then checks type, size, kind and the cap', async () => {
      const link = await issue(c.manager!);
      await pubUpload(link.token, PDF, 'a.pdf').expect(409);
      await pubSubmit(link.token).expect(201);
      await pubUpload(link.token, PDF, 'gst.pdf', 'NOPE').expect(400);
      await pubUpload(link.token, Buffer.from('not a pdf'), 'fake.pdf').expect(
        400,
      );
      await pubUpload(link.token, PDF, 'macro.exe').expect(400);
      await pubUpload(link.token, Buffer.alloc(0), 'empty.pdf').expect(400);
      await pubUpload(
        link.token,
        Buffer.concat([PDF, Buffer.alloc(EMPLOYEE_DOCUMENT_MAX_BYTES)]),
        'big.pdf',
      ).expect(400);
      await http()
        .post(`/api/v1/client-onboarding/public/${link.token}/documents`)
        .query({ kind: 'OTHER' })
        .set('X-Requested-With', 'fetch')
        .expect(400);
      expect(await readdir(uploadDir)).toHaveLength(0);

      const ok = await pubUpload(
        link.token,
        PDF,
        'C:\\fakepath\\gst.pdf',
      ).expect(201);
      expect(ok.body).toMatchObject({
        kind: 'GST_CERTIFICATE',
        fileName: 'gst.pdf',
      });
      expect(Object.keys(ok.body).sort()).toEqual([
        'fileName',
        'kind',
        'sizeBytes',
      ]);
      for (let i = 1; i < CLIENT_ONBOARDING_MAX_DOCUMENTS; i++) {
        await pubUpload(link.token, PNG, `p${i}.png`, 'OTHER').expect(201);
      }
      await pubUpload(link.token, PNG, 'one-too-many.png', 'OTHER').expect(400);
      expect((await pubGet(link.token).expect(200)).body.documentCount).toBe(
        CLIENT_ONBOARDING_MAX_DOCUMENTS,
      );
      // The refused ones left no file behind.
      expect(await readdir(uploadDir)).toHaveLength(
        CLIENT_ONBOARDING_MAX_DOCUMENTS,
      );
    });

    it('takes no document once the link expired or was revoked after the details', async () => {
      const link = await issue(c.manager!);
      await pubSubmit(link.token).expect(201);
      await pubUpload(link.token, PDF, 'a.pdf').expect(201);
      const before = await readdir(uploadDir);
      await prisma.clientOnboardingInvite.update({
        where: { id: link.id },
        data: { expiresAt: new Date(Date.now() - 1000) },
      });
      await pubUpload(link.token, PDF, 'b.pdf').expect(404);
      await prisma.clientOnboardingInvite.update({
        where: { id: link.id },
        data: {
          expiresAt: new Date(Date.now() + 60_000),
          revokedAt: new Date(),
        },
      });
      await pubUpload(link.token, PDF, 'c.pdf').expect(404);
      expect(await readdir(uploadDir)).toEqual(before);
      expect(
        await prisma.clientOnboardingDocument.count({
          where: { submission: { inviteId: link.id } },
        }),
      ).toBe(1);
    });
  });

  describe('review', () => {
    it('shows a submission with its contacts and documents, and serves the file', async () => {
      const s = await submitted(c.manager!);
      await pubUpload(s.token, PDF, 'gst.pdf').expect(201);
      const list = await staffGet(
        c.manager!,
        `/submissions?q=${s.reference}`,
      ).expect(200);
      expect(list.body.items).toHaveLength(1);
      expect(list.body.items[0]).toMatchObject({
        status: 'PENDING',
        companyName: DETAILS.companyName,
        primaryContactName: 'Deepa',
        documentCount: 1,
      });
      const detail = await staffGet(
        c.manager!,
        `/submissions/${s.submissionId}`,
      ).expect(200);
      expect(detail.body.contacts).toHaveLength(2);
      expect(detail.body.documents).toHaveLength(1);
      expect(JSON.stringify(detail.body)).not.toMatch(/"key"/);
      const docId = detail.body.documents[0].id;
      const file = await staffGet(
        c.manager!,
        `/submissions/${s.submissionId}/documents/${docId}`,
      )
        .buffer(true)
        .parse(binary)
        .expect(200);
      expect(Buffer.from(file.body as Buffer).equals(PDF)).toBe(true);
      expect(file.headers['content-type']).toBe('application/pdf');
    });

    describe('duplicate warning (T-830e, D-580)', () => {
      const uniq = () => String(Math.floor(Math.random() * 9000) + 1000);
      const gstinOf = () => `27ABCDE${uniq()}F1Z5`;

      async function existing(data: {
        name: string;
        gstin?: string;
        managerId: string;
        archivedAt?: Date;
      }) {
        const { managerId, ...rest } = data;
        const row = await prisma.client.create({
          data: {
            agencyId: BOOTSTRAP_AGENCY_ID,
            ...rest,
            managerId,
            createdById: boss.id,
          },
          select: { id: true },
        });
        matchClientIds.push(row.id);
        return row.id;
      }

      /** A submission by `cookie`'s link with these company details. */
      async function submitWith(
        cookie: string,
        companyName: string,
        gstin?: string,
      ) {
        const link = await issue(cookie);
        await pubSubmit(link.token, {
          ...DETAILS,
          companyName,
          gstin: gstin ?? null,
        }).expect(201);
        const sub = await prisma.clientOnboardingSubmission.findUniqueOrThrow({
          where: { inviteId: link.id },
          select: { id: true },
        });
        return sub.id;
      }

      const matchesOf = async (cookie: string, id: string) =>
        (await staffGet(cookie, `/submissions/${id}`).expect(200)).body
          .matches as {
          id: string;
          matchedOn: string[];
          archived: boolean;
          name: string;
          gstin: string | null;
        }[];

      it('is an empty list when nothing matches', async () => {
        const id = await submitWith(
          c.manager!,
          `Deepa Nomatch ${uniq()}${uniq()}`,
          gstinOf(),
        );
        expect(await matchesOf(c.manager!, id)).toEqual([]);
        expect(await matchesOf(c.boss!, id)).toEqual([]);
      });

      it('never matches two missing GSTINs', async () => {
        const tag = `${uniq()}${uniq()}`;
        await existing({
          name: `Deepa Nogstin Old ${tag}`,
          managerId: manager.id,
        });
        const id = await submitWith(c.manager!, `Deepa Nogstin New ${tag}`);
        expect(await matchesOf(c.manager!, id)).toEqual([]);
        expect(await matchesOf(c.boss!, id)).toEqual([]);
      });

      it('refuses the detail route to TL, Recruiter and Accounts', async () => {
        const id = await submitWith(
          c.manager!,
          `Deepa Roles ${uniq()}${uniq()}`,
        );
        for (const role of ['tl', 'recruiter', 'accounts']) {
          await staffGet(c[role]!, `/submissions/${id}`).expect(403);
        }
      });

      it('lists ten and says there are more', async () => {
        const tag = `${uniq()}${uniq()}`;
        for (let i = 0; i < 11; i++) {
          await existing({ name: `Deepa Many ${tag}`, managerId: manager.id });
        }
        const id = await submitWith(c.manager!, `Deepa Many ${tag}`);
        const res = await staffGet(c.manager!, `/submissions/${id}`).expect(
          200,
        );
        expect(res.body.matches).toHaveLength(10);
        expect(res.body.matchesTruncated).toBe(true);
        const few = await submitWith(c.manager!, `Deepa Nomatch ${tag}`);
        const none = await staffGet(c.manager!, `/submissions/${few}`).expect(
          200,
        );
        expect(none.body.matchesTruncated).toBe(false);
      });

      it('matches by GSTIN and by name, ignoring case and spacing, archived ones marked', async () => {
        const tag = `${uniq()}${uniq()}`;
        const gstin = gstinOf();
        const byGstin = await existing({
          name: `Other Name ${tag}`,
          gstin,
          managerId: manager.id,
        });
        const byName = await existing({
          name: `Deepa Match ${tag}`,
          managerId: manager.id,
        });
        const both = await existing({
          name: `deepa   MATCH ${tag}`,
          gstin,
          managerId: manager.id,
          archivedAt: new Date(),
        });
        const near = await existing({
          name: `Deepa Match ${tag} Ltd`,
          managerId: manager.id,
        });
        const id = await submitWith(c.manager!, ` Deepa  match ${tag} `, gstin);
        const matches = await matchesOf(c.manager!, id);
        const by = (cid: string) => matches.find((m) => m.id === cid);
        expect(by(byGstin)).toMatchObject({
          matchedOn: ['GSTIN'],
          archived: false,
          gstin,
        });
        expect(by(byName)).toMatchObject({
          matchedOn: ['NAME'],
          archived: false,
          gstin: null,
        });
        expect(by(both)).toMatchObject({
          matchedOn: ['GSTIN', 'NAME'],
          archived: true,
        });
        expect(by(near)).toBeUndefined();
        expect(matches).toHaveLength(3);
        expect(matches[0]).toEqual(
          expect.objectContaining({ code: expect.any(Number) }),
        );
      });

      it('shows the Owner every match and a Manager only the clients they run', async () => {
        const tag = `${uniq()}${uniq()}`;
        const gstin = gstinOf();
        const mine = await existing({
          name: `Deepa Scope ${tag}`,
          gstin,
          managerId: manager.id,
        });
        const theirs = await existing({
          name: `Deepa Scope ${tag}`,
          gstin,
          managerId: otherManager.id,
        });
        const id = await submitWith(c.manager!, `Deepa Scope ${tag}`, gstin);
        const asManager = await matchesOf(c.manager!, id);
        expect(asManager.map((m) => m.id)).toEqual([mine]);
        const asOwner = await matchesOf(c.boss!, id);
        expect(asOwner.map((m) => m.id).sort()).toEqual([mine, theirs].sort());
        // Nothing of the other Manager's client leaks into the Manager's response.
        const raw = await staffGet(c.manager!, `/submissions/${id}`);
        expect(JSON.stringify(raw.body)).not.toContain(theirs);
      });

      it('keeps the warning off decided submissions and does not block approving', async () => {
        const tag = `${uniq()}${uniq()}`;
        const gstin = gstinOf();
        await existing({
          name: `Deepa Warn ${tag}`,
          gstin,
          managerId: manager.id,
        });
        const id = await submitWith(c.manager!, `Deepa Warn ${tag}`, gstin);
        expect(await matchesOf(c.manager!, id)).toHaveLength(1);
        const res = await staffPost(
          c.manager!,
          `/submissions/${id}/approve`,
        ).expect(200);
        expect(res.body.status).toBe('APPROVED');
        expect(res.body.matches).toEqual([]);
        expect(await matchesOf(c.manager!, id)).toEqual([]);
      });
    });

    it('keeps a Manager to their own links (404 outside, Owner sees all)', async () => {
      const s = await submitted(c.manager!);
      await staffGet(c.otherManager!, `/submissions/${s.submissionId}`).expect(
        404,
      );
      await staffPost(
        c.otherManager!,
        `/submissions/${s.submissionId}/approve`,
      ).expect(404);
      await staffPost(
        c.otherManager!,
        `/submissions/${s.submissionId}/reject`,
        { reason: 'x' },
      ).expect(404);
      const other = await staffGet(
        c.otherManager!,
        `/submissions?q=${s.reference}`,
      ).expect(200);
      expect(other.body.total).toBe(0);
      await staffGet(c.boss!, `/submissions/${s.submissionId}`).expect(200);
      const detail = await staffGet(c.boss!, `/submissions/${s.submissionId}`);
      expect(detail.body.documents).toEqual([]);
    });

    it('copies the AGREEMENT PDF into a draft agreement on approval when asked (T-830b)', async () => {
      const s = await submitted(c.manager!);
      await pubUpload(s.token, PDF, 'signed-agreement.pdf', 'AGREEMENT').expect(
        201,
      );
      await pubUpload(s.token, PNG, 'scan.png', 'AGREEMENT').expect(201);
      const res = await staffPost(
        c.manager!,
        `/submissions/${s.submissionId}/approve`,
        { copyAgreement: true },
      ).expect(200);
      const agreements = await prisma.clientAgreement.findMany({
        where: { clientId: res.body.clientId },
        include: { versions: true },
      });
      expect(agreements).toHaveLength(1);
      expect(agreements[0]).toMatchObject({ kind: 'MSA', status: 'DRAFT' });
      // Only the PDF is copied (agreements are PDF only).
      expect(agreements[0]!.versions).toMatchObject([
        {
          version: 1,
          fileName: 'signed-agreement.pdf',
          mimeType: 'application/pdf',
          sizeBytes: PDF.length,
        },
      ]);
      const file = await http()
        .get(
          `/api/v1/clients/${res.body.clientId}/agreements/${agreements[0]!.id}/versions/1/file`,
        )
        .set('Cookie', c.manager!)
        .buffer(true)
        .parse((r, cb) => {
          const chunks: Buffer[] = [];
          r.on('data', (d: Buffer) => chunks.push(d));
          r.on('end', () => cb(null, Buffer.concat(chunks)));
        })
        .expect(200);
      expect(Buffer.compare(file.body as Buffer, PDF)).toBe(0);
      // The submission keeps its own copy under its own key.
      const detail = await staffGet(
        c.manager!,
        `/submissions/${s.submissionId}`,
      );
      await staffGet(
        c.manager!,
        `/submissions/${s.submissionId}/documents/${detail.body.documents[0].id}`,
      ).expect(200);
    });

    it('creates no agreement without the option, and refuses the option with no PDF agreement', async () => {
      const a = await submitted(c.manager!);
      await pubUpload(a.token, PDF, 'signed.pdf', 'AGREEMENT').expect(201);
      const plain = await staffPost(
        c.manager!,
        `/submissions/${a.submissionId}/approve`,
      ).expect(200);
      expect(
        await prisma.clientAgreement.count({
          where: { clientId: plain.body.clientId },
        }),
      ).toBe(0);

      const b = await submitted(c.manager!);
      await pubUpload(b.token, PDF, 'gst.pdf').expect(201);
      const before = (await readdir(uploadDir)).length;
      await staffPost(c.manager!, `/submissions/${b.submissionId}/approve`, {
        copyAgreement: true,
      }).expect(400);
      await staffPost(c.manager!, `/submissions/${b.submissionId}/approve`, {
        copyAgreement: 'yes',
      }).expect(400);
      expect((await readdir(uploadDir)).length).toBe(before);
      const still = await staffGet(
        c.manager!,
        `/submissions/${b.submissionId}`,
      );
      expect(still.body.status).toBe('PENDING');
    });

    it('approves into a client with its contacts, once', async () => {
      const s = await submitted(c.manager!);
      const res = await staffPost(
        c.manager!,
        `/submissions/${s.submissionId}/approve`,
      ).expect(200);
      expect(res.body.status).toBe('APPROVED');
      expect(res.body.clientId).toEqual(expect.any(String));
      expect(res.body.decidedBy.id).toBe(manager.id);
      // T-2085 (D-2252): no certificate uploaded copies none; the city is the first location.
      expect(
        await prisma.clientGstCertificate.count({
          where: { clientId: res.body.clientId },
        }),
      ).toBe(0);
      const client = await staffGetClient(res.body.clientId);
      expect(client).toMatchObject({
        name: DETAILS.companyName,
        gstin: DETAILS.gstin,
        city: 'Pune',
        approvalStatus: 'PENDING',
        manager: { id: manager.id },
      });
      const contacts = await prisma.clientContact.findMany({
        where: { clientId: res.body.clientId },
        orderBy: { name: 'asc' },
      });
      expect(contacts.map((x) => [x.name, x.isPrimary])).toEqual([
        ['Deepa', true],
        ['Deepa Two', false],
      ]);
      await staffPost(
        c.manager!,
        `/submissions/${s.submissionId}/approve`,
      ).expect(409);
      await staffPost(c.manager!, `/submissions/${s.submissionId}/reject`, {
        reason: 'late',
      }).expect(409);
      await pubGet(s.token).expect(404);
      await pubUpload(s.token, PDF, 'late.pdf').expect(404);
      const events = await prisma.clientOnboardingEvent.findMany({
        where: { submissionId: s.submissionId },
      });
      expect(events.map((e) => [e.kind, e.changedById])).toEqual([
        ['APPROVED', manager.id],
      ]);
    });

    it('copies the GST certificates as versions oldest first and the city as a location (T-2085)', async () => {
      const s = await submitted(c.manager!);
      await pubUpload(s.token, PDF, 'gst-old.pdf').expect(201);
      await pubUpload(s.token, PDF, 'gst-new.pdf').expect(201);
      await pubUpload(s.token, PDF, 'pan.pdf', 'PAN_CARD').expect(201);
      const res = await staffPost(
        c.manager!,
        `/submissions/${s.submissionId}/approve`,
      ).expect(200);
      const clientId = res.body.clientId as string;
      const certs = await prisma.clientGstCertificate.findMany({
        where: { clientId },
        orderBy: { version: 'asc' },
      });
      expect(certs.map((x) => [x.version, x.fileName, x.uploadedById])).toEqual(
        [
          [1, 'gst-old.pdf', manager.id],
          [2, 'gst-new.pdf', manager.id],
        ],
      );
      const docs = await prisma.clientOnboardingDocument.findMany({
        where: { submissionId: s.submissionId, kind: 'GST_CERTIFICATE' },
      });
      // The client's copies are their own files; the submission keeps its own.
      expect(certs.map((x) => x.fileKey)).not.toContain(docs[0]!.key);
      const list = await http()
        .get(`/api/v1/clients/${clientId}/gst-certificates`)
        .set('Cookie', c.manager!)
        .expect(200);
      expect(list.body.items[0]).toMatchObject({ version: 2 });
      await http()
        .get(`/api/v1/clients/${clientId}/gst-certificates/1/file`)
        .set('Cookie', c.manager!)
        .expect(200);
      const locations = await prisma.clientLocation.findMany({
        where: { clientId },
      });
      expect(locations.map((l) => [l.city, l.state, l.address])).toEqual([
        [DETAILS.city, DETAILS.state, DETAILS.address],
      ]);
    });

    async function staffGetClient(id: string) {
      const res = await http()
        .get(`/api/v1/clients/${id}`)
        .set('Cookie', c.boss!)
        .expect(200);
      return res.body;
    }

    it('lets a Manager run only their own client and the Owner pick one', async () => {
      const a = await submitted(c.manager!);
      await staffPost(c.manager!, `/submissions/${a.submissionId}/approve`, {
        managerId: otherManager.id,
      }).expect(403);
      expect(
        (await staffGet(c.boss!, `/submissions/${a.submissionId}`)).body.status,
      ).toBe('PENDING');
      const res = await staffPost(
        c.boss!,
        `/submissions/${a.submissionId}/approve`,
        {
          managerId: otherManager.id,
        },
      ).expect(200);
      expect((await staffGetClient(res.body.clientId)).manager.id).toBe(
        otherManager.id,
      );
      await staffPost(c.boss!, `/submissions/${a.submissionId}/approve`, {
        managerId: 'nope',
      }).expect(400);
    });

    it('rejects with a reason, closes the link and writes the audit row', async () => {
      const s = await submitted(c.manager!);
      await staffPost(
        c.manager!,
        `/submissions/${s.submissionId}/reject`,
        {},
      ).expect(400);
      await staffPost(c.manager!, `/submissions/${s.submissionId}/reject`, {
        reason: '  ',
      }).expect(400);
      const res = await staffPost(
        c.manager!,
        `/submissions/${s.submissionId}/reject`,
        {
          reason: 'Not a company we can serve.',
        },
      ).expect(200);
      expect(res.body).toMatchObject({
        status: 'REJECTED',
        rejectionReason: 'Not a company we can serve.',
        clientId: null,
      });
      await staffPost(
        c.manager!,
        `/submissions/${s.submissionId}/approve`,
      ).expect(409);
      await pubGet(s.token).expect(404);
      const events = await prisma.clientOnboardingEvent.findMany({
        where: { submissionId: s.submissionId },
      });
      expect(events).toMatchObject([
        { kind: 'REJECTED', reason: 'Not a company we can serve.' },
      ]);
      const audit = await http()
        .get('/api/v1/audit-events')
        .query({ actorId: manager.id, area: 'CLIENTS', pageSize: 100 })
        .set('Cookie', c.boss!)
        .expect(200);
      expect(
        audit.body.items.some(
          (i: { action: string; detail: string | null }) =>
            i.action === 'Onboarding rejected' &&
            i.detail === 'Not a company we can serve.',
        ),
      ).toBe(true);
    });

    it('filters submissions by status', async () => {
      const list = await staffGet(
        c.boss!,
        '/submissions?status=REJECTED&pageSize=100',
      ).expect(200);
      expect(
        list.body.items.every(
          (i: { status: string }) => i.status === 'REJECTED',
        ),
      ).toBe(true);
      await staffGet(c.boss!, '/submissions?status=NOPE').expect(400);
    });
  });

  it('limits the public intake per IP with 429 and Retry-After', async () => {
    const real = await bootApp();
    try {
      const server = real.app.getHttpServer();
      const token = newOnboardingToken();
      const invite = await prisma.clientOnboardingInvite.create({
        data: {
          tokenHash: hashOnboardingToken(token),
          expiresAt: new Date(Date.now() + 60_000),
          createdById: boss.id,
        },
      });
      inviteIds.push(invite.id);
      const submit = () =>
        request(server)
          .post(`/api/v1/client-onboarding/public/${token}`)
          .set('X-Requested-With', 'fetch')
          .send({});
      for (let i = 0; i < 5; i++) await submit().expect(400);
      const refused = await submit().expect(429);
      expect(Number(refused.headers['retry-after'])).toBeGreaterThan(0);
      await request(server)
        .get(`/api/v1/client-onboarding/public/${token}`)
        .expect(200);
    } finally {
      await real.app.close();
    }
  });
});
