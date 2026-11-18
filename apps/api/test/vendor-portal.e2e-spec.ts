import { BOOTSTRAP_AGENCY_ID } from './../src/common/agency.js';
import { randomInt, randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { INestApplication } from '@nestjs/common';
import { ROLES } from '@fa/shared';
import request from 'supertest';
import { hashPassword } from './../src/auth/password.js';
import { MAX_FAILURES_PER_EMAIL } from './../src/auth/login-throttle.js';
import { PrismaService } from './../src/prisma/prisma.service.js';
import {
  ALREADY_IN_DATABASE,
  SUBMISSIONS_UNAVAILABLE,
} from './../src/vendor-portal/vendor-portal.service.js';
import {
  PASSWORD,
  type TestUser,
  bootApp,
  createDeepa,
  sessionFor,
  userIds,
  acceptedAgreement,
} from './helpers.js';

const VENDOR_PASSWORD = 'vendor-horse-battery';
const PDF = Buffer.from('%PDF-1.7\nDeepa resume\n%%EOF\n');

type TestVendor = { id: string; name: string; email: string; ownerId: string };

/** A random Indian mobile number in its stored form (10 digits). */
function randomPhone(): string {
  return `6${String(randomInt(0, 1_000_000_000)).padStart(9, '0')}`;
}

const SUBMISSION_KEYS = [
  'currentCtcPaise',
  'currentLocation',
  'email',
  'expectedCtcPaise',
  'experienceMonths',
  'id',
  'name',
  'noticePeriodDays',
  'phone',
  'rejection',
  'remark',
  'resume',
  'stage',
  'stageLabel',
  'status',
  'statusLabel',
  'submittedAt',
];

// T-701 (D-040): the vendor portal is a separate principal. A vendor submits candidates and sees
// only its own; staff routes never accept a vendor session and portal routes never a staff one.
describe('Vendor portal (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let uploadDir: string;
  const previousUploadDir = process.env.UPLOAD_DIR;
  const vendorIds: string[] = [];
  const clientIds: string[] = [];

  /** A vendor with a portal login, managed by `owner`. Created through Prisma. */
  async function createVendor(
    owner: TestUser,
    data: { status?: 'ACTIVE' | 'ON_HOLD' | 'INACTIVE' } = {},
  ): Promise<TestVendor> {
    const email = `vendor+${randomUUID()}@agency.test`;
    const vendor = await prisma.vendor.create({
      data: {
        agencyId: BOOTSTRAP_AGENCY_ID,
        name: `Deepa Staffing ${randomUUID().slice(0, 8)}`,
        city: 'Pune',
        contactName: 'Deepa',
        contactPhone: randomPhone(),
        ownerId: owner.id,
        createdById: owner.id,
        agreementAcceptances: await acceptedAgreement(prisma, owner.id),
        ...data,
        logins: {
          create: {
            email,
            isMain: true,
            passwordHash: await hashPassword(VENDOR_PASSWORD),
            createdById: owner.id,
          },
        },
      },
      select: { id: true, name: true },
    });
    vendorIds.push(vendor.id);
    return { id: vendor.id, name: vendor.name, email, ownerId: owner.id };
  }

  const http = () => request(app.getHttpServer());

  function vendorLogin(email: string, password = VENDOR_PASSWORD) {
    return http()
      .post('/api/v1/vendor-portal/auth/login')
      .set('X-Requested-With', 'fetch')
      .send({ email, password });
  }

  /** Signs in as this vendor and returns the `fa_vendor_session=...` cookie. */
  async function vendorSession(vendor: TestVendor) {
    const res = await vendorLogin(vendor.email).expect(200);
    const header = res.headers['set-cookie'] as unknown as string[];
    return header
      .find((c) => c.startsWith('fa_vendor_session='))!
      .split(';')[0];
  }

  function vget(cookie: string, path: string) {
    return http().get(`/api/v1/vendor-portal${path}`).set('Cookie', cookie);
  }

  function submit(cookie: string, body: object) {
    return http()
      .post('/api/v1/vendor-portal/submissions')
      .set('Cookie', cookie)
      .set('X-Requested-With', 'fetch')
      .send(body);
  }

  function validBody(extra: object = {}) {
    return {
      name: 'Deepa',
      phone: randomPhone(),
      email: `deepa+${randomUUID()}@candidate.test`,
      currentLocation: 'Pune',
      experienceMonths: 30,
      currentCtcPaise: 24_000_000,
      expectedCtcPaise: 30_000_000,
      noticePeriodDays: 15,
      consent: true,
      ...extra,
    };
  }

  /** Submits a candidate as this vendor and returns the response body. */
  async function addSubmission(cookie: string, extra: object = {}) {
    const res = await submit(cookie, validBody(extra));
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    return res.body as {
      id: string;
      name: string;
      phone: string;
      stage: string | null;
      remark: string | null;
    };
  }

  function uploadResume(
    cookie: string,
    id: string,
    data: Buffer,
    name: string,
  ) {
    return http()
      .put(`/api/v1/vendor-portal/submissions/${id}/resume`)
      .set('Cookie', cookie)
      .set('X-Requested-With', 'fetch')
      .attach('file', data, name);
  }

  /** An Owner, a Manager who manages two vendors, and another Manager with one. */
  async function world() {
    const boss = await createDeepa('BOSS');
    const manager = await createDeepa('MANAGER', boss.id);
    const otherManager = await createDeepa('MANAGER', boss.id);
    const vendorA = await createVendor(manager);
    const vendorB = await createVendor(manager);
    const vendorC = await createVendor(otherManager);
    return {
      boss,
      manager,
      otherManager,
      vendorA,
      vendorB,
      vendorC,
      a: await vendorSession(vendorA),
      b: await vendorSession(vendorB),
      c: await vendorSession(vendorC),
    };
  }

  beforeAll(async () => {
    uploadDir = await mkdtemp(join(tmpdir(), 'fa-t701-uploads-'));
    process.env.UPLOAD_DIR = uploadDir;
    ({ app, prisma } = await bootApp());
  });

  afterAll(async () => {
    const candidates = await prisma.candidate.findMany({
      where: {
        OR: [{ vendorId: { in: vendorIds } }, { ownerId: { in: userIds } }],
      },
      select: { id: true },
    });
    const candidateIds = candidates.map((c) => c.id);
    const submissions = await prisma.submission.findMany({
      where: { candidateId: { in: candidateIds } },
      select: { id: true },
    });
    const submissionIds = submissions.map((s) => s.id);
    await prisma.submissionStageChange.deleteMany({
      where: { submissionId: { in: submissionIds } },
    });
    await prisma.submission.deleteMany({
      where: { id: { in: submissionIds } },
    });
    await prisma.requirement.deleteMany({
      where: { clientId: { in: clientIds } },
    });
    await prisma.candidate.deleteMany({ where: { id: { in: candidateIds } } });
    await prisma.client.deleteMany({ where: { id: { in: clientIds } } });
    await prisma.vendorUser.deleteMany({
      where: { vendorId: { in: vendorIds } },
    });
    await prisma.vendorAgreementAcceptance.deleteMany({
      where: { vendorId: { in: vendorIds } },
    });
    await prisma.vendor.deleteMany({ where: { id: { in: vendorIds } } });
    // Lowest rung first: reportsToId restricts deletes.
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

  describe('vendor sign-in', () => {
    it('sets its own httpOnly cookie, returns the agency without staff data, never the token', async () => {
      const boss = await createDeepa('BOSS');
      const vendor = await createVendor(boss);
      const res = await vendorLogin(vendor.email.toUpperCase()).expect(200);
      expect(res.body).toEqual({
        id: vendor.id,
        code: expect.any(Number),
        name: vendor.name,
        contactName: 'Deepa',
        email: vendor.email,
        isMain: true,
      });
      expect(JSON.stringify(res.body)).not.toContain(boss.id);
      const cookies = res.headers['set-cookie'] as unknown as string[];
      expect(cookies).toHaveLength(1);
      expect(cookies[0]).toMatch(/^fa_vendor_session=/);
      expect(cookies[0]).toContain('HttpOnly');
      expect(cookies[0]).toContain('SameSite=Lax');
      expect(JSON.stringify(res.body)).not.toContain('eyJ');
    });

    it('gives a wrong password and an unknown email the same 401', async () => {
      const boss = await createDeepa('BOSS');
      const vendor = await createVendor(boss);
      const wrong = await vendorLogin(vendor.email, 'not-the-password');
      const unknown = await vendorLogin(
        `nobody+${randomUUID()}@agency.test`,
        'not-the-password',
      );
      expect(wrong.status).toBe(401);
      expect(unknown.status).toBe(401);
      expect(wrong.body.message).toBe(unknown.body.message);
    });

    it('refuses a vendor that is on hold, inactive or archived, with the same 401', async () => {
      const boss = await createDeepa('BOSS');
      for (const status of ['ON_HOLD', 'INACTIVE'] as const) {
        const vendor = await createVendor(boss, { status });
        expect((await vendorLogin(vendor.email)).status).toBe(401);
      }
      const archived = await createVendor(boss);
      await prisma.vendor.update({
        where: { id: archived.id },
        data: { archivedAt: new Date() },
      });
      expect((await vendorLogin(archived.email)).status).toBe(401);
    });

    it('a staff user cannot sign in to the portal, and a vendor cannot sign in as staff', async () => {
      const boss = await createDeepa('BOSS');
      const vendor = await createVendor(boss);
      expect((await vendorLogin(boss.email, PASSWORD)).status).toBe(401);
      const asStaff = await http()
        .post('/api/v1/auth/login')
        .set('X-Requested-With', 'fetch')
        .send({ email: vendor.email, password: VENDOR_PASSWORD });
      expect(asStaff.status).toBe(401);
    });

    it('throttles repeated failures (429 with Retry-After), even for the right password', async () => {
      const boss = await createDeepa('BOSS');
      const vendor = await createVendor(boss);
      for (let i = 0; i < MAX_FAILURES_PER_EMAIL; i += 1) {
        expect((await vendorLogin(vendor.email, 'wrong-password')).status).toBe(
          401,
        );
      }
      const locked = await vendorLogin(vendor.email);
      expect(locked.status).toBe(429);
      expect(Number(locked.headers['retry-after'])).toBeGreaterThan(0);
    });

    it('works at any hour: the shift window does not apply to vendors', async () => {
      // The owner has no shift; vendors have no shift columns at all.
      const boss = await createDeepa('BOSS');
      const vendor = await createVendor(boss);
      expect((await vendorLogin(vendor.email)).status).toBe(200);
    });

    it('GET /vendor-portal/auth/me returns the vendor; logout clears the cookie', async () => {
      const { a, vendorA } = await world();
      const me = await vget(a, '/auth/me').expect(200);
      expect(me.body).toMatchObject({ id: vendorA.id, name: vendorA.name });
      const out = await http()
        .post('/api/v1/vendor-portal/auth/logout')
        .set('X-Requested-With', 'fetch')
        .expect(204);
      const cleared = (out.headers['set-cookie'] as unknown as string[])[0];
      expect(cleared).toMatch(/^fa_vendor_session=;/);
      expect((await http().get('/api/v1/vendor-portal/auth/me')).status).toBe(
        401,
      );
    });

    it('stops working at once when the vendor is archived, put on hold, or its password is reset', async () => {
      const { boss, vendorA, a } = await world();
      await vget(a, '/submissions').expect(200);

      await prisma.vendor.update({
        where: { id: vendorA.id },
        data: { status: 'ON_HOLD' },
      });
      expect((await vget(a, '/submissions')).status).toBe(401);
      await prisma.vendor.update({
        where: { id: vendorA.id },
        data: { status: 'ACTIVE' },
      });
      await vget(a, '/submissions').expect(200);

      // A reset through the staff API ends the vendor's open sessions.
      const bossCookie = await sessionFor(boss);
      await http()
        .post(`/api/v1/vendors/${vendorA.id}/login/reset`)
        .set('Cookie', bossCookie)
        .set('X-Requested-With', 'fetch')
        .send({ password: 'a-brand-new-password' })
        .expect(200);
      expect((await vget(a, '/submissions')).status).toBe(401);
      expect((await vendorLogin(vendorA.email)).status).toBe(401);
      expect(
        (await vendorLogin(vendorA.email, 'a-brand-new-password')).status,
      ).toBe(200);

      await prisma.vendor.update({
        where: { id: vendorA.id },
        data: { archivedAt: new Date() },
      });
      expect((await vget(a, '/submissions')).status).toBe(401);
    });
  });

  describe('POST /vendor-portal/auth/password (T-706)', () => {
    const NEW_PASSWORD = 'a-brand-new-vendor-password';

    function change(cookie: string, body: object) {
      return http()
        .post('/api/v1/vendor-portal/auth/password')
        .set('Cookie', cookie)
        .set('X-Requested-With', 'fetch')
        .send(body);
    }

    it('changes the password, ends every other session and keeps the caller signed in', async () => {
      const boss = await createDeepa('BOSS');
      const vendor = await createVendor(boss);
      const phone = await vendorSession(vendor);
      const laptop = await vendorSession(vendor);

      const res = await change(phone, {
        currentPassword: VENDOR_PASSWORD,
        newPassword: NEW_PASSWORD,
      }).expect(204);
      const cookies = res.headers['set-cookie'] as unknown as string[];
      const fresh = cookies
        .find((c) => c.startsWith('fa_vendor_session='))!
        .split(';')[0];

      // The other open session and the old cookie of the caller end.
      expect((await vget(laptop, '/auth/me')).status).toBe(401);
      expect((await vget(phone, '/auth/me')).status).toBe(401);
      // The cookie set by the change works.
      await vget(fresh, '/auth/me').expect(200);
      // Only the new password signs in.
      expect((await vendorLogin(vendor.email)).status).toBe(401);
      expect((await vendorLogin(vendor.email, NEW_PASSWORD)).status).toBe(200);
    });

    it('refuses a wrong current password, an unchanged one and a short one, and changes nothing', async () => {
      const boss = await createDeepa('BOSS');
      const vendor = await createVendor(boss);
      const cookie = await vendorSession(vendor);

      const wrong = await change(cookie, {
        currentPassword: 'not-the-password',
        newPassword: NEW_PASSWORD,
      });
      expect(wrong.status).toBe(400);
      expect(wrong.body.message).toBe('Your current password is incorrect.');
      const same = await change(cookie, {
        currentPassword: VENDOR_PASSWORD,
        newPassword: VENDOR_PASSWORD,
      });
      expect(same.status).toBe(400);
      const short = await change(cookie, {
        currentPassword: VENDOR_PASSWORD,
        newPassword: 'short',
      });
      expect(short.status).toBe(400);
      expect(short.body.fields.newPassword).toBeDefined();

      await vget(cookie, '/auth/me').expect(200);
      expect((await vendorLogin(vendor.email)).status).toBe(200);
    });

    // The throttle itself is covered in the unit spec: five more failures here would pass the
    // per-IP limit the whole file shares.
    it('needs a vendor session', async () => {
      const body = { currentPassword: PASSWORD, newPassword: NEW_PASSWORD };
      expect((await change('', body)).status).toBe(401);
      expect(
        (await change(await sessionFor(await createDeepa('BOSS')), body))
          .status,
      ).toBe(401);
    });
  });

  describe('principals never cross (staff vs vendor)', () => {
    const STAFF_ROUTES = [
      '/auth/me',
      '/candidates',
      '/vendors',
      '/employees',
      '/clients',
      '/dashboard',
      '/leads',
    ];

    it('a vendor session gets 401 on every staff route', async () => {
      const { a } = await world();
      for (const path of STAFF_ROUTES) {
        const res = await http().get(`/api/v1${path}`).set('Cookie', a);
        expect(res.status, path).toBe(401);
      }
      // It is the vendor cookie under the wrong name that must fail too: same token in `fa_session`.
      const token = a.replace('fa_vendor_session=', '');
      for (const path of STAFF_ROUTES) {
        const res = await http()
          .get(`/api/v1${path}`)
          .set('Cookie', `fa_session=${token}`);
        expect(res.status, `${path} with the token as fa_session`).toBe(401);
      }
    });

    it('a staff session gets 401 on every portal route, even an Owner', async () => {
      const { boss } = await world();
      const cookie = await sessionFor(boss);
      for (const path of ['/auth/me', '/submissions']) {
        const res = await vget(cookie, path);
        expect(res.status, path).toBe(401);
      }
      const post = await http()
        .post('/api/v1/vendor-portal/submissions')
        .set('Cookie', cookie)
        .set('X-Requested-With', 'fetch')
        .send(validBody());
      expect(post.status).toBe(401);
      // The staff token placed in the vendor cookie fails as well.
      const staffToken = cookie.replace('fa_session=', '');
      const swapped = await vget(`fa_vendor_session=${staffToken}`, '/auth/me');
      expect(swapped.status).toBe(401);
    });

    it('no cookie gets 401 on every portal route', async () => {
      expect(
        (await http().get('/api/v1/vendor-portal/submissions')).status,
      ).toBe(401);
      expect(
        (
          await http()
            .post('/api/v1/vendor-portal/submissions')
            .set('X-Requested-With', 'fetch')
            .send(validBody())
        ).status,
      ).toBe(401);
    });

    it('portal writes still need X-Requested-With (403)', async () => {
      const { a } = await world();
      const res = await http()
        .post('/api/v1/vendor-portal/submissions')
        .set('Cookie', a)
        .send(validBody());
      expect(res.status).toBe(403);
    });
  });

  describe('POST /vendor-portal/submissions', () => {
    it('creates a candidate for the vendor, owned by the vendor’s manager, with the consent time', async () => {
      const { a, vendorA, manager } = await world();
      const phone = randomPhone();
      const body = validBody({
        name: '  Deepa  ',
        phone: `+91 ${phone.slice(0, 5)} ${phone.slice(5)}`,
        email: ' Deepa@Candidate.TEST ',
      });
      const res = await submit(a, body);
      expect(res.status, JSON.stringify(res.body)).toBe(201);
      expect(Object.keys(res.body).sort()).toEqual(SUBMISSION_KEYS);
      expect(res.body).toMatchObject({
        name: 'Deepa',
        phone,
        email: 'deepa@candidate.test',
        currentLocation: 'Pune',
        experienceMonths: 30,
        currentCtcPaise: 24_000_000,
        expectedCtcPaise: 30_000_000,
        noticePeriodDays: 15,
        resume: null,
        stage: null,
        remark: null,
      });
      const row = await prisma.candidate.findUniqueOrThrow({
        where: { id: res.body.id },
        select: {
          vendorId: true,
          ownerId: true,
          vendorConsentAt: true,
          archivedAt: true,
        },
      });
      expect(row.vendorId).toBe(vendorA.id);
      expect(row.ownerId).toBe(manager.id);
      expect(row.vendorConsentAt).toBeInstanceOf(Date);
      expect(row.archivedAt).toBeNull();
    });

    it('rejects a missing consent, missing fields, a bad phone and a vendor, owner or stage in the body (400)', async () => {
      const { a, vendorB, manager } = await world();
      const res = await submit(a, {
        name: '',
        phone: '12345',
        consent: false,
        vendorId: vendorB.id,
        ownerId: manager.id,
        stage: 'JOINED',
      });
      expect(res.status).toBe(400);
      const messages = JSON.stringify(res.body.message);
      expect(messages).toContain('Enter the full name.');
      expect(messages).toContain('10-digit mobile number');
      expect(messages).toContain('Confirm that the candidate agreed');
      expect(messages).toContain('Enter the current location.');
      expect(messages).toContain('property vendorId should not exist');
      expect(messages).toContain('property ownerId should not exist');
      expect(messages).toContain('property stage should not exist');
    });

    it('refuses a phone or email that is already a candidate with one vendor-safe sentence (409)', async () => {
      const { a, manager } = await world();
      const staffCandidate = await prisma.candidate.create({
        data: {
          agencyId: BOOTSTRAP_AGENCY_ID,
          name: 'Deepa Secret',
          phone: randomPhone(),
          email: `deepa+${randomUUID()}@candidate.test`,
          ownerId: manager.id,
        },
        select: { id: true, code: true, phone: true, email: true },
      });
      const byPhone = await submit(
        a,
        validBody({ phone: staffCandidate.phone }),
      );
      const byEmail = await submit(
        a,
        validBody({ email: staffCandidate.email!.toUpperCase() }),
      );
      for (const res of [byPhone, byEmail]) {
        expect(res.status).toBe(409);
        expect(res.body.message).toBe(ALREADY_IN_DATABASE);
        // Nothing about the existing record or who holds it.
        const text = JSON.stringify(res.body);
        expect(text).not.toContain('Secret');
        expect(text).not.toContain(staffCandidate.id);
        expect(text).not.toContain(manager.id);
        expect(text).not.toMatch(/CAND-?\d/i);
        expect(text).not.toMatch(/phone number|email/i);
      }
      // The refused submissions wrote nothing for this vendor.
      expect((await vget(a, '/submissions')).body.total).toBe(0);
    });

    it('refuses its own earlier submission the same way', async () => {
      const { a } = await world();
      const first = await addSubmission(a);
      const again = await submit(a, validBody({ phone: first.phone }));
      expect(again.status).toBe(409);
      expect(again.body.message).toBe(ALREADY_IN_DATABASE);
    });

    it('refuses with a vendor-safe 409, and creates no candidate, when the owner is archived or demoted (T-711)', async () => {
      const { manager, a } = await world();
      const body = validBody();
      await addSubmission(a);

      await prisma.user.update({
        where: { id: manager.id },
        data: { archivedAt: new Date() },
      });
      const archived = await submit(a, body);
      expect(archived.status).toBe(409);
      expect(archived.body.message).toBe(SUBMISSIONS_UNAVAILABLE);
      expect(JSON.stringify(archived.body)).not.toContain(manager.id);

      await prisma.user.update({
        where: { id: manager.id },
        data: { archivedAt: null, role: 'RECRUITER' },
      });
      const demoted = await submit(a, body);
      expect(demoted.status).toBe(409);
      expect(demoted.body.message).toBe(SUBMISSIONS_UNAVAILABLE);

      // Neither refusal created the candidate: it is still free for the vendor to submit later.
      await prisma.user.update({
        where: { id: manager.id },
        data: { role: 'MANAGER' },
      });
      expect((await submit(a, body)).status).toBe(201);
    });
  });

  describe('PUT /vendor-portal/submissions/:id/resume', () => {
    it('stores a PDF on the vendor’s own submission and shows it in the list', async () => {
      const { a } = await world();
      const sub = await addSubmission(a);
      const res = await uploadResume(a, sub.id, PDF, 'Deepa résumé.pdf');
      expect(res.status, JSON.stringify(res.body)).toBe(200);
      expect(res.body).toEqual({
        fileName: 'Deepa résumé.pdf',
        mimeType: 'application/pdf',
        sizeBytes: PDF.length,
        uploadedAt: expect.any(String),
      });
      const list = await vget(a, '/submissions');
      expect(list.body.items[0].resume).toMatchObject({
        fileName: 'Deepa résumé.pdf',
        mimeType: 'application/pdf',
      });
    });

    it('checks the type by magic bytes, like staff uploads (400)', async () => {
      const { a } = await world();
      const sub = await addSubmission(a);
      const fake = await uploadResume(
        a,
        sub.id,
        Buffer.from('MZ not a pdf'),
        'x.pdf',
      );
      expect(fake.status).toBe(400);
      expect(fake.body.message).toBe(
        'The resume must be a PDF, DOC or DOCX file.',
      );
      const wrongName = await uploadResume(a, sub.id, PDF, 'resume.exe');
      expect(wrongName.status).toBe(400);
    });

    it('is 404 for another vendor’s candidate, a staff candidate and an unknown id', async () => {
      const { a, b, manager } = await world();
      const mine = await addSubmission(a);
      const staffCandidate = await prisma.candidate.create({
        data: {
          agencyId: BOOTSTRAP_AGENCY_ID,
          name: 'Deepa',
          phone: randomPhone(),
          ownerId: manager.id,
        },
        select: { id: true },
      });
      expect((await uploadResume(b, mine.id, PDF, 'r.pdf')).status).toBe(404);
      expect(
        (await uploadResume(a, staffCandidate.id, PDF, 'r.pdf')).status,
      ).toBe(404);
      expect((await uploadResume(a, randomUUID(), PDF, 'r.pdf')).status).toBe(
        404,
      );
      // The refused uploads left nothing on the candidates.
      const after = await prisma.candidate.findMany({
        where: { id: { in: [mine.id, staffCandidate.id] } },
        select: { resumeKey: true },
      });
      expect(after.every((c) => c.resumeKey === null)).toBe(true);
    });
  });

  describe('GET /vendor-portal/submissions', () => {
    it('lists only the vendor’s own submissions; another vendor of the same manager sees none of them', async () => {
      const { a, b, c } = await world();
      const one = await addSubmission(a);
      const two = await addSubmission(a);
      const other = await addSubmission(b);

      const listA = await vget(a, '/submissions');
      expect(listA.status).toBe(200);
      expect(listA.body.total).toBe(2);
      expect(listA.body.items.map((i: { id: string }) => i.id).sort()).toEqual(
        [one.id, two.id].sort(),
      );
      const listB = await vget(b, '/submissions');
      expect(listB.body.items.map((i: { id: string }) => i.id)).toEqual([
        other.id,
      ]);
      // A vendor of another manager sees nothing of theirs either.
      expect((await vget(c, '/submissions')).body.total).toBe(0);
      // Searching for another vendor's candidate finds nothing.
      const probe = await vget(
        a,
        `/submissions?q=${encodeURIComponent(other.phone)}`,
      );
      expect(probe.body.total).toBe(0);
    });

    it('does not list candidates staff added, even with the same name, or archived ones', async () => {
      const { a, vendorA, manager } = await world();
      const mine = await addSubmission(a);
      await prisma.candidate.create({
        data: {
          agencyId: BOOTSTRAP_AGENCY_ID,
          name: 'Deepa',
          phone: randomPhone(),
          ownerId: manager.id,
        },
      });
      const archived = await addSubmission(a);
      await prisma.candidate.update({
        where: { id: archived.id },
        data: { archivedAt: new Date() },
      });
      const list = await vget(a, '/submissions');
      expect(list.body.items.map((i: { id: string }) => i.id)).toEqual([
        mine.id,
      ]);
      expect(vendorA.id).toBeTruthy();
    });

    it('shows the stage and the staff remark, and nothing about clients, requirements, owners or other vendors', async () => {
      const { a, manager, vendorA } = await world();
      const sub = await addSubmission(a);
      // Not in a pipeline yet.
      expect((await vget(a, '/submissions')).body.items[0].stage).toBeNull();

      const client = await prisma.client.create({
        data: {
          agencyId: BOOTSTRAP_AGENCY_ID,
          name: 'Deepa Secret Client',
          managerId: manager.id,
          createdById: manager.id,
        },
        select: { id: true },
      });
      clientIds.push(client.id);
      const requirement = await prisma.requirement.create({
        data: {
          clientId: client.id,
          title: 'Secret Role',
          createdById: manager.id,
        },
        select: { id: true },
      });
      await prisma.submission.create({
        data: {
          candidateId: sub.id,
          requirementId: requirement.id,
          ownerId: manager.id,
          stage: 'INTERVIEW_SCHEDULED',
        },
      });
      await prisma.candidate.update({
        where: { id: sub.id },
        data: { vendorRemark: 'Round 1 on Monday' },
      });

      const res = await vget(a, '/submissions');
      expect(res.status).toBe(200);
      const [row] = res.body.items;
      expect(Object.keys(row).sort()).toEqual(SUBMISSION_KEYS);
      expect(row).toMatchObject({
        id: sub.id,
        stage: 'INTERVIEW_SCHEDULED',
        stageLabel: 'Interview scheduled',
        remark: 'Round 1 on Monday',
      });
      const text = JSON.stringify(res.body);
      for (const secret of [
        'Secret',
        manager.id,
        client.id,
        requirement.id,
        vendorA.id,
      ]) {
        expect(text, secret).not.toContain(secret);
      }
    });

    it('is paginated and searchable', async () => {
      const { a } = await world();
      for (let i = 0; i < 3; i += 1) await addSubmission(a);
      const page = await vget(a, '/submissions?pageSize=2&page=2');
      expect(page.body).toMatchObject({ total: 3, page: 2, pageSize: 2 });
      expect(page.body.items).toHaveLength(1);
      expect((await vget(a, '/submissions?pageSize=1000')).status).toBe(400);
      const none = await vget(a, '/submissions?q=zzzz-no-match');
      expect(none.body.total).toBe(0);
    });
  });

  describe('what staff see', () => {
    it('the vendor’s manager finds the candidate in their list, with the vendor shown and owner = themselves', async () => {
      const { a, manager, vendorA } = await world();
      const sub = await addSubmission(a);
      const cookie = await sessionFor(manager);
      const detail = await http()
        .get(`/api/v1/candidates/${sub.id}`)
        .set('Cookie', cookie)
        .expect(200);
      expect(detail.body).toMatchObject({
        id: sub.id,
        owner: { id: manager.id },
        vendor: { id: vendorA.id, name: vendorA.name },
      });
    });
  });
});
