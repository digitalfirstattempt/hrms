import { randomInt, randomUUID } from 'node:crypto';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { INestApplication } from '@nestjs/common';
import { ROLES } from '@fa/shared';
import request from 'supertest';
import { hashPassword } from './../src/auth/password.js';
import { IntakeThrottle } from './../src/client-onboarding/intake-throttle.js';
import { newOnboardingToken } from './../src/client-onboarding/onboarding-token.js';
import { BOOTSTRAP_AGENCY_ID } from './../src/common/agency.js';
import { PrismaService } from './../src/prisma/prisma.service.js';
import { AGREEMENT_MAX_BYTES } from './../src/vendors/agreement-file.js';
import {
  acceptedAgreement,
  bootApp,
  createDeepa,
  sessionFor,
  userIds,
} from './helpers.js';

const PDF = Buffer.from('%PDF-1.7\nDeepa vendor agreement\n%%EOF\n');
const VENDOR_PASSWORD = 'deepa-vendor-password';

/** Collects a binary response body into a Buffer (supertest only parses text and JSON). */
function binary(
  res: request.Response,
  done: (err: Error | null, body: Buffer) => void,
) {
  const chunks: Buffer[] = [];
  res.on('data', (chunk: Buffer) => chunks.push(chunk));
  res.on('end', () => done(null, Buffer.concat(chunks)));
}

// T-2066 (D-2202): a vendor agreement version may carry a PDF, given when a platform admin publishes it. Whoever may
// read the agreement opens it: staff who add vendors, the vendor's main login before accepting, and a vendor on an open
// registration link. Serial (vitest.config.e2e.ts): publishing changes the version in force for every agency, so it runs
// alone, and its versions are removed afterwards so other files keep version 1 in force.
describe('Vendor agreement PDF (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let uploadDir: string;
  const previousUploadDir = process.env.UPLOAD_DIR;
  let startVersion: number;
  let admin: string;
  let boss: string;
  let manager: string;
  let tl: string;
  let managerId: string;
  const vendorIds: string[] = [];

  const http = () => request(app.getHttpServer());
  const publish = (cookie: string) =>
    http()
      .post('/api/v1/vendor-agreement-terms')
      .set('Cookie', cookie)
      .set('X-Requested-With', 'fetch');
  const pdfOf = (path: string, cookie?: string) => {
    const req = http().get(`/api/v1${path}`);
    if (cookie) req.set('Cookie', cookie);
    return req.buffer(true).parse(binary);
  };

  async function signIn(email: string) {
    const res = await http()
      .post('/api/v1/vendor-portal/auth/login')
      .set('X-Requested-With', 'fetch')
      .send({ email, password: VENDOR_PASSWORD })
      .expect(200);
    return (res.headers['set-cookie'] as unknown as string[])
      .find((c) => c.startsWith('fa_vendor_session='))!
      .split(';')[0];
  }

  /** A vendor with no acceptance, its main login and a recruiter seat, both signed in. */
  async function vendorCookies() {
    const email = `vendor+${randomUUID()}@agency.test`;
    const seatEmail = `seat+${randomUUID()}@agency.test`;
    const passwordHash = await hashPassword(VENDOR_PASSWORD);
    const v = await prisma.vendor.create({
      data: {
        agencyId: BOOTSTRAP_AGENCY_ID,
        name: `Deepa Staffing ${randomUUID().slice(0, 8)}`,
        city: 'Pune',
        contactName: 'Deepa',
        contactPhone: `7${String(randomInt(0, 1_000_000_000)).padStart(9, '0')}`,
        ownerId: managerId,
        createdById: managerId,
        logins: {
          create: { email, isMain: true, passwordHash, createdById: managerId },
        },
      },
      select: { id: true, logins: { select: { id: true } } },
    });
    vendorIds.push(v.id);
    await prisma.vendorUser.create({
      data: {
        vendorId: v.id,
        email: seatEmail,
        name: 'Deepa Seat',
        isMain: false,
        passwordHash,
        createdByVendorUserId: v.logins[0]!.id,
      },
    });
    return { main: await signIn(email), seat: await signIn(seatEmail) };
  }

  beforeAll(async () => {
    uploadDir = await mkdtemp(join(tmpdir(), 'fa-t2066-uploads-'));
    process.env.UPLOAD_DIR = uploadDir;
    ({ app, prisma } = await bootApp({
      overrides: [{ provide: IntakeThrottle, useValue: { hit: () => {} } }],
    }));
    const platform = await createDeepa('BOSS', null, { platformAdmin: true });
    const owner = await createDeepa('BOSS');
    const m = await createDeepa('MANAGER', owner.id);
    const t = await createDeepa('TL', m.id);
    managerId = m.id;
    [admin, boss, manager, tl] = await Promise.all(
      [platform, owner, m, t].map((u) => sessionFor(u)),
    );
    startVersion =
      (
        await prisma.vendorAgreementTerm.findFirst({
          orderBy: { version: 'desc' },
          select: { version: true },
        })
      )?.version ?? 1;
  });

  afterAll(async () => {
    // Only this file's versions: the next files see the version in force they started with.
    await prisma.vendorAgreementTerm.deleteMany({
      where: { version: { gt: startVersion } },
    });
    await prisma.vendorRegistrationLink.deleteMany({
      where: { createdById: { in: userIds } },
    });
    await prisma.vendorAgreementAcceptance.deleteMany({
      where: { vendorId: { in: vendorIds } },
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
    await app.close();
    await rm(uploadDir, { recursive: true, force: true });
    if (previousUploadDir === undefined) delete process.env.UPLOAD_DIR;
    else process.env.UPLOAD_DIR = previousUploadDir;
  });

  it('refuses a file that is not a real PDF, too large or empty, and anyone but a platform admin; nothing is stored', async () => {
    const bad: [Buffer, string][] = [
      [Buffer.from('Deepa plain text'), 'agreement.pdf'],
      [PDF, 'agreement.docx'],
      [Buffer.alloc(0), 'agreement.pdf'],
      [
        Buffer.concat([PDF, Buffer.alloc(AGREEMENT_MAX_BYTES)]),
        'agreement.pdf',
      ],
    ];
    for (const [bytes, name] of bad) {
      const res = await publish(admin)
        .field('body', 'Deepa agreement text')
        .attach('file', bytes, name);
      expect(res.status, JSON.stringify(res.body)).toBe(400);
    }
    for (const cookie of [boss, manager]) {
      await publish(cookie)
        .field('body', 'Deepa agreement text')
        .attach('file', PDF, 'agreement.pdf')
        .expect(403);
    }
    expect(await readdir(uploadDir)).toEqual([]);
    const current = await http()
      .get('/api/v1/vendor-agreement-terms/current')
      .set('Cookie', manager)
      .expect(200);
    expect(current.body.version).toBe(startVersion);
  });

  it('a platform admin publishes a version with its PDF; staff see and download it, a TL may not', async () => {
    const made = await publish(admin)
      .field('body', 'Deepa agreement, version with a PDF')
      .attach('file', PDF, 'Deepa Agreement.pdf')
      .expect(201);
    expect(made.body).toMatchObject({
      version: startVersion + 1,
      pdf: { fileName: 'Deepa Agreement.pdf', sizeBytes: PDF.length },
    });
    const current = await http()
      .get('/api/v1/vendor-agreement-terms/current')
      .set('Cookie', manager)
      .expect(200);
    expect(current.body.pdf).toEqual(made.body.pdf);
    for (const cookie of [boss, manager]) {
      const file = await pdfOf('/vendor-agreement-terms/current/pdf', cookie);
      expect(file.status).toBe(200);
      expect(file.headers['content-type']).toBe('application/pdf');
      expect(file.headers['content-disposition']).toContain('attachment');
      expect(Buffer.compare(file.body as Buffer, PDF)).toBe(0);
    }
    expect(
      (await pdfOf('/vendor-agreement-terms/current/pdf', tl)).status,
    ).toBe(403);
  });

  it('the vendor sees and downloads the PDF before accepting; a recruiter seat may not', async () => {
    const { main, seat } = await vendorCookies();
    const state = await http()
      .get('/api/v1/vendor-portal/agreement')
      .set('Cookie', main)
      .expect(200);
    expect(state.body).toMatchObject({
      required: true,
      currentVersion: startVersion + 1,
      pdf: { fileName: 'Deepa Agreement.pdf', sizeBytes: PDF.length },
    });
    const file = await pdfOf('/vendor-portal/agreement/pdf', main);
    expect(file.status).toBe(200);
    expect(Buffer.compare(file.body as Buffer, PDF)).toBe(0);
    expect((await pdfOf('/vendor-portal/agreement/pdf', seat)).status).toBe(
      403,
    );
    expect((await pdfOf('/vendor-portal/agreement/pdf')).status).toBe(401);
  });

  it('a vendor on an open registration link downloads it; a bad token is 404', async () => {
    const link = await http()
      .post('/api/v1/vendor-registration/links')
      .set('Cookie', manager)
      .set('X-Requested-With', 'fetch')
      .send({})
      .expect(201);
    const token = link.body.token as string;
    const info = await http()
      .get(`/api/v1/vendor-registration/public/${token}`)
      .expect(200);
    expect(info.body.agreement.pdf).toMatchObject({ sizeBytes: PDF.length });
    const file = await pdfOf(
      `/vendor-registration/public/${token}/agreement/pdf`,
    );
    expect(file.status).toBe(200);
    expect(Buffer.compare(file.body as Buffer, PDF)).toBe(0);
    for (const path of [
      `/vendor-registration/public/${newOnboardingToken()}/agreement/pdf`,
      `/vendor-registration/agency/${newOnboardingToken()}/agreement/pdf`,
    ]) {
      expect((await pdfOf(path)).status).toBe(404);
    }
  });

  it('a version published as text only has no PDF: the download is 404', async () => {
    const made = await publish(admin)
      .send({ body: 'Deepa agreement, text only' })
      .expect(201);
    expect(made.body.pdf).toBeNull();
    const res = await pdfOf('/vendor-agreement-terms/current/pdf', manager);
    expect(res.status).toBe(404);
  });

  // T-2106: the version history for a platform admin, and the test helper accepts the version in force.
  it('lists every published version newest first for a platform admin only, with publisher, PDF and acceptances', async () => {
    const helperVendor = await prisma.vendor.create({
      data: {
        agencyId: BOOTSTRAP_AGENCY_ID,
        name: `Deepa Staffing ${randomUUID().slice(0, 8)}`,
        city: 'Pune',
        contactName: 'Deepa',
        contactPhone: `7${String(randomInt(0, 1_000_000_000)).padStart(9, '0')}`,
        ownerId: managerId,
        createdById: managerId,
        agreementAcceptances: await acceptedAgreement(prisma, managerId),
      },
      select: { id: true, agreementAcceptances: { select: { version: true } } },
    });
    vendorIds.push(helperVendor.id);
    // The two versions above were published by this file, so the one in force is startVersion + 2.
    expect(helperVendor.agreementAcceptances).toEqual([
      { version: startVersion + 2 },
    ]);

    const list = await http()
      .get('/api/v1/vendor-agreement-terms/versions?pageSize=2')
      .set('Cookie', admin)
      .expect(200);
    expect(list.body.page).toBe(1);
    expect(list.body.pageSize).toBe(2);
    expect(list.body.total).toBeGreaterThanOrEqual(2);
    expect(list.body.items).toHaveLength(2);
    expect(list.body.items[0]).toMatchObject({
      version: startVersion + 2,
      body: 'Deepa agreement, text only',
      pdf: null,
      acceptedCount: 1,
      publishedBy: { name: expect.any(String) },
    });
    expect(list.body.items[1]).toMatchObject({
      version: startVersion + 1,
      pdf: { fileName: 'Deepa Agreement.pdf', sizeBytes: PDF.length },
    });
    for (const cookie of [boss, manager, tl]) {
      await http()
        .get('/api/v1/vendor-agreement-terms/versions')
        .set('Cookie', cookie)
        .expect(403);
    }
  });
});
