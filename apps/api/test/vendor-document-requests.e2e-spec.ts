import { BOOTSTRAP_AGENCY_ID } from './../src/common/agency.js';
import { randomInt, randomUUID } from 'node:crypto';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { INestApplication } from '@nestjs/common';
import { ROLES } from '@fa/shared';
import request from 'supertest';
import { PrismaService } from './../src/prisma/prisma.service.js';
import {
  PASSWORD,
  type TestUser,
  bootApp,
  createDeepa,
  sessionFor,
  userIds,
  acceptedAgreement,
} from './helpers.js';

function randomPhone(): string {
  return `8${String(randomInt(0, 1_000_000_000)).padStart(9, '0')}`;
}

const PDF = Buffer.from('%PDF-1.7\nDeepa document\n%%EOF\n');
const PDF2 = Buffer.from('%PDF-1.7\nDeepa corrected document\n%%EOF\n');
const EXE = Buffer.from('MZ not a document');

// T-877 (F-144, D-333 to D-335): staff ask a vendor for documents, comment, send a file back for correction and
// accept it; the vendor sends and resubmits from the portal; every step is in the history; approval waits for them.
describe('Vendor document requests (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  const http = () => request(app.getHttpServer());
  const run = randomUUID().slice(0, 8);
  const vendorIds: string[] = [];
  const previousUploadDir = process.env.UPLOAD_DIR;
  let uploadDir: string;
  let boss: TestUser;
  let manager: TestUser;
  let otherManager: TestUser;
  const c: Record<string, string> = {};

  const get = (cookie: string, path: string) =>
    http().get(`/api/v1${path}`).set('Cookie', cookie);
  const post = (cookie: string, path: string, body: object = {}) =>
    http()
      .post(`/api/v1${path}`)
      .set('Cookie', cookie)
      .set('X-Requested-With', 'fetch')
      .send(body);
  const attach = (cookie: string, path: string, data: Buffer, name: string) =>
    http()
      .post(`/api/v1${path}`)
      .set('Cookie', cookie)
      .set('X-Requested-With', 'fetch')
      .attach('file', data, name);

  async function vendorWithLogin(
    label: string,
    ownerId = manager.id,
    verificationStatus:
      'APPROVED' | 'PENDING_REVIEW' | 'REJECTED' = 'PENDING_REVIEW',
  ) {
    const vendor = await prisma.vendor.create({
      data: {
        agencyId: BOOTSTRAP_AGENCY_ID,
        name: `Deepa ${run} ${label}`,
        city: 'Pune',
        contactName: 'Deepa',
        contactPhone: randomPhone(),
        ownerId,
        createdById: boss.id,
        agreementAcceptances: await acceptedAgreement(prisma, boss.id),
        verificationStatus,
      },
      select: { id: true },
    });
    vendorIds.push(vendor.id);
    const email = `deepa.${label}.${run}@agency.test`;
    await post(c.boss, `/vendors/${vendor.id}/login`, {
      email,
      password: PASSWORD,
    }).expect(201);
    const res = await http()
      .post('/api/v1/vendor-portal/auth/login')
      .set('X-Requested-With', 'fetch')
      .send({ email, password: PASSWORD })
      .expect(200);
    const header = res.headers['set-cookie'] as unknown as string[];
    const cookie = header
      .find((h) => h.startsWith('fa_vendor_session='))!
      .split(';')[0];
    return { id: vendor.id, cookie };
  }

  const ask = (vendorId: string, body: object, cookie = c.manager) =>
    post(cookie, `/vendors/${vendorId}/document-requests`, body);

  let a: { id: string; cookie: string };
  let b: { id: string; cookie: string };

  beforeAll(async () => {
    uploadDir = await mkdtemp(join(tmpdir(), 'fa-t877-uploads-'));
    process.env.UPLOAD_DIR = uploadDir;
    ({ app, prisma } = await bootApp());
    boss = await createDeepa('BOSS');
    manager = await createDeepa('MANAGER', boss.id);
    otherManager = await createDeepa('MANAGER', boss.id);
    const tl = await createDeepa('TL', manager.id);
    const recruiter = await createDeepa('RECRUITER', tl.id);
    const accounts = await createDeepa('ACCOUNTS', manager.id);
    c.boss = await sessionFor(boss);
    c.manager = await sessionFor(manager);
    c.other = await sessionFor(otherManager);
    c.tl = await sessionFor(tl);
    c.recruiter = await sessionFor(recruiter);
    c.accounts = await sessionFor(accounts);
    a = await vendorWithLogin('a');
    b = await vendorWithLogin('b', otherManager.id);
  });

  afterAll(async () => {
    // Events, files and requests go with the vendor (cascade).
    await prisma.vendorUser.deleteMany({
      where: { vendorId: { in: vendorIds } },
    });
    await prisma.vendorAgreementAcceptance.deleteMany({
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

  describe('the whole correction flow', () => {
    let id: string;

    it('staff ask for a document and the vendor sees the request and the message', async () => {
      const made = await ask(a.id, {
        kind: 'PAN_CARD',
        comment: 'Send both sides of the company PAN.',
      });
      expect(made.status, JSON.stringify(made.body)).toBe(201);
      id = made.body.id as string;
      expect(made.body).toMatchObject({
        kind: 'PAN_CARD',
        label: 'PAN card',
        status: 'REQUESTED',
        latestComment: 'Send both sides of the company PAN.',
        canAct: true,
        files: [],
      });
      const mine = await get(
        a.cookie,
        '/vendor-portal/document-requests',
      ).expect(200);
      expect(mine.body.total).toBe(1);
      expect(mine.body.items[0]).toMatchObject({
        id,
        status: 'REQUESTED',
        canUpload: true,
      });
      expect(mine.body.items[0].history).toEqual([
        expect.objectContaining({
          kind: 'REQUESTED',
          comment: 'Send both sides of the company PAN.',
          byVendor: false,
        }),
      ]);
      // The vendor view names no staff member and no vendor.
      expect(JSON.stringify(mine.body)).not.toContain(manager.name);
      expect(mine.body.items[0]).not.toHaveProperty('requestedBy');
    });

    it('the vendor sends a file; it waits for staff and cannot be replaced meanwhile', async () => {
      const sent = await attach(
        a.cookie,
        `/vendor-portal/document-requests/${id}/file`,
        PDF,
        'pan.pdf',
      );
      expect(sent.status, JSON.stringify(sent.body)).toBe(201);
      expect(sent.body).toMatchObject({
        status: 'SUBMITTED',
        canUpload: false,
      });
      expect(sent.body.files).toEqual([
        expect.objectContaining({ version: 1, fileName: 'pan.pdf' }),
      ]);
      expect(sent.body.history.at(-1)).toMatchObject({
        kind: 'SUBMITTED',
        fileVersion: 1,
        byVendor: true,
      });
      await attach(
        a.cookie,
        `/vendor-portal/document-requests/${id}/file`,
        PDF2,
        'again.pdf',
      ).expect(409);
    });

    it('staff comment, then send it back for correction; the vendor reads the comments', async () => {
      await post(
        c.manager,
        `/vendors/${a.id}/document-requests/${id}/comment`,
        {
          comment: 'Looks blurry.',
        },
      ).expect(200);
      const back = await post(
        c.manager,
        `/vendors/${a.id}/document-requests/${id}/request-correction`,
        { comment: 'Scan it again in colour.' },
      );
      expect(back.status, JSON.stringify(back.body)).toBe(200);
      expect(back.body).toMatchObject({
        status: 'CORRECTION_NEEDED',
        latestComment: 'Scan it again in colour.',
      });
      const mine = await get(
        a.cookie,
        `/vendor-portal/document-requests/${id}`,
      ).expect(200);
      expect(mine.body.canUpload).toBe(true);
      expect(
        mine.body.history.map((h: { comment: string | null }) => h.comment),
      ).toEqual([
        'Send both sides of the company PAN.',
        null,
        'Looks blurry.',
        'Scan it again in colour.',
      ]);
    });

    it('the vendor resubmits a corrected file; both versions are kept and download', async () => {
      const sent = await attach(
        a.cookie,
        `/vendor-portal/document-requests/${id}/file`,
        PDF2,
        'pan-colour.pdf',
      );
      expect(sent.status, JSON.stringify(sent.body)).toBe(201);
      expect(sent.body.status).toBe('SUBMITTED');
      expect(
        sent.body.files.map((f: { version: number }) => f.version),
      ).toEqual([1, 2]);
      expect(sent.body.history.at(-1).kind).toBe('RESUBMITTED');
      for (const [i, buffer] of [PDF, PDF2].entries()) {
        const fileId = sent.body.files[i].id as string;
        const own = await get(
          a.cookie,
          `/vendor-portal/document-requests/${id}/files/${fileId}`,
        ).expect(200);
        expect(Buffer.from(own.body).equals(buffer)).toBe(true);
        await get(
          c.accounts,
          `/vendors/${a.id}/document-requests/${id}/files/${fileId}`,
        ).expect(200);
      }
    });

    it('staff accept; it is final and the history lists who did what, newest first', async () => {
      const done = await post(
        c.manager,
        `/vendors/${a.id}/document-requests/${id}/accept`,
        { comment: 'Clear now.' },
      );
      expect(done.status, JSON.stringify(done.body)).toBe(200);
      expect(done.body).toMatchObject({ status: 'ACCEPTED', canAct: false });
      for (const path of ['accept', 'cancel']) {
        await post(
          c.manager,
          `/vendors/${a.id}/document-requests/${id}/${path}`,
        ).expect(409);
      }
      await post(
        c.manager,
        `/vendors/${a.id}/document-requests/${id}/comment`,
        {
          comment: 'Too late.',
        },
      ).expect(409);
      await attach(
        a.cookie,
        `/vendor-portal/document-requests/${id}/file`,
        PDF,
        'late.pdf',
      ).expect(409);
      const history = await get(
        c.accounts,
        `/vendors/${a.id}/document-requests/history?requestId=${id}`,
      ).expect(200);
      expect(history.body.items.map((e: { kind: string }) => e.kind)).toEqual([
        'ACCEPTED',
        'RESUBMITTED',
        'CORRECTION_REQUESTED',
        'COMMENTED',
        'SUBMITTED',
        'REQUESTED',
      ]);
      expect(history.body.items[0]).toMatchObject({
        by: { id: manager.id },
        requestLabel: 'PAN card',
        fileVersion: 2,
      });
      expect(history.body.items[1].by).toBeNull();
      const events = await prisma.vendorDocumentRequestEvent.count({
        where: { requestId: id },
      });
      expect(events).toBe(6);
    });
  });

  describe('rules of a request', () => {
    it('allows one open request per kind, but any number of OTHER ones, and OTHER needs a name', async () => {
      const v = await vendorWithLogin('rules');
      await ask(v.id, { kind: 'GST_CERTIFICATE' }).expect(201);
      const dup = await ask(v.id, { kind: 'GST_CERTIFICATE' });
      expect(dup.status).toBe(409);
      await ask(v.id, { kind: 'OTHER' }).expect(400);
      const one = await ask(v.id, { kind: 'OTHER', label: 'Office lease' });
      expect(one.body.label).toBe('Office lease');
      await ask(v.id, { kind: 'OTHER', label: 'Cancelled cheque' }).expect(201);
    });

    it('a cancelled request frees the kind again', async () => {
      const v = await vendorWithLogin('cancel');
      const first = await ask(v.id, { kind: 'BANK_PROOF' });
      await post(
        c.manager,
        `/vendors/${v.id}/document-requests/${first.body.id}/cancel`,
        { comment: 'Asked by mistake.' },
      ).expect(200);
      await ask(v.id, { kind: 'BANK_PROOF' }).expect(201);
    });

    it('accepting a request verifies the matching document and sets its next review day (T-1010)', async () => {
      const v = await vendorWithLogin('reverify');
      const send = async (kind: string) => {
        const made = await ask(v.id, { kind }).expect(201);
        await attach(
          v.cookie,
          `/vendor-portal/document-requests/${made.body.id}/file`,
          PDF,
          'proof.pdf',
        ).expect(201);
        return made.body.id as string;
      };
      const docs = () =>
        get(c.manager, `/vendors/${v.id}/documents`).expect(200);
      const before = await docs();
      const bank = before.body.find((d: { kind: string }) => d.kind === 'BANK');
      expect(bank.lastVerifiedAt).toBeNull();
      await post(c.manager, `/vendors/${v.id}/documents/BANK/change`, {
        note: 'New account.',
      }).expect(200);

      const bankReq = await send('BANK_PROOF');
      await post(
        c.manager,
        `/vendors/${v.id}/document-requests/${bankReq}/accept`,
      ).expect(200);
      const after = await docs();
      const bankAfter = after.body.find(
        (d: { kind: string }) => d.kind === 'BANK',
      );
      expect(bankAfter.lastVerifiedAt).not.toBeNull();
      expect(bankAfter.verifiedBy.id).toBe(manager.id);
      expect(bankAfter.changeReportedOn).toBeNull();
      expect(bankAfter.dueOn > bankAfter.lastVerifiedAt.slice(0, 10)).toBe(
        true,
      );
      const gst = after.body.find((d: { kind: string }) => d.kind === 'GST');
      expect(gst.lastVerifiedAt).toBeNull();
      const events = await get(
        c.manager,
        `/vendors/${v.id}/documents/events`,
      ).expect(200);
      expect(
        events.body.items.filter(
          (e: { kind: string; documentKind: string }) =>
            e.kind === 'VERIFIED' && e.documentKind === 'BANK',
        ),
      ).toHaveLength(1);

      // An expired document is not verified by an accept; the accept itself still works.
      await http()
        .put(`/api/v1/vendors/${v.id}/documents/GST/schedule`)
        .set('Cookie', c.manager)
        .set('X-Requested-With', 'fetch')
        .send({ expiresOn: '2020-01-01' })
        .expect(200);
      const gstReq = await send('GST_CERTIFICATE');
      await post(
        c.manager,
        `/vendors/${v.id}/document-requests/${gstReq}/accept`,
      ).expect(200);
      const last = await docs();
      expect(
        last.body.find((d: { kind: string }) => d.kind === 'GST')
          .lastVerifiedAt,
      ).toBeNull();

      // OTHER has no document row.
      const other = await ask(v.id, { kind: 'OTHER', label: 'Lease' });
      await attach(
        v.cookie,
        `/vendor-portal/document-requests/${other.body.id}/file`,
        PDF,
        'lease.pdf',
      ).expect(201);
      await post(
        c.manager,
        `/vendors/${v.id}/document-requests/${other.body.id}/accept`,
      ).expect(200);
    });

    it('accepts or corrects only a submitted file', async () => {
      const v = await vendorWithLogin('state');
      const made = await ask(v.id, { kind: 'AGREEMENT' });
      for (const [path, body] of [
        ['accept', {}],
        ['request-correction', { comment: 'x' }],
      ] as const) {
        await post(
          c.manager,
          `/vendors/${v.id}/document-requests/${made.body.id}/${path}`,
          body,
        ).expect(409);
      }
    });

    it('validates comments and file kinds', async () => {
      const v = await vendorWithLogin('validate');
      await ask(v.id, { kind: 'NOPE' }).expect(400);
      await ask(v.id, { kind: 'PAN_CARD', comment: 'x'.repeat(501) }).expect(
        400,
      );
      const made = await ask(v.id, { kind: 'IDENTITY_PROOF' });
      await post(
        c.manager,
        `/vendors/${v.id}/document-requests/${made.body.id}/comment`,
        { comment: '   ' },
      ).expect(400);
      await post(
        c.manager,
        `/vendors/${v.id}/document-requests/${made.body.id}/comment`,
        { comment: 'ok', other: 1 },
      ).expect(400);
    });

    it('refuses a bad file without leaving one on disk, and holds at most ten versions', async () => {
      const v = await vendorWithLogin('files');
      const made = await ask(v.id, { kind: 'COMPANY_REGISTRATION' });
      const path = `/vendor-portal/document-requests/${made.body.id}/file`;
      const before = (await readdir(uploadDir)).length;
      await attach(v.cookie, path, EXE, 'virus.pdf').expect(400);
      await attach(v.cookie, path, Buffer.alloc(0), 'empty.pdf').expect(400);
      await http()
        .post(`/api/v1${path}`)
        .set('Cookie', v.cookie)
        .set('X-Requested-With', 'fetch')
        .expect(400);
      expect((await readdir(uploadDir)).length).toBe(before);
      for (let i = 1; i <= 10; i += 1) {
        await attach(v.cookie, path, PDF, `v${i}.pdf`).expect(201);
        if (i < 10) {
          await post(
            c.manager,
            `/vendors/${v.id}/document-requests/${made.body.id}/request-correction`,
            { comment: `again ${i}` },
          ).expect(200);
        }
      }
      await post(
        c.manager,
        `/vendors/${v.id}/document-requests/${made.body.id}/request-correction`,
        { comment: 'once more' },
      ).expect(200);
      const files = (await readdir(uploadDir)).length;
      const over = await attach(v.cookie, path, PDF, 'v11.pdf');
      expect(over.status).toBe(409);
      expect((await readdir(uploadDir)).length).toBe(files);
    });

    it('caps staff comments per request', async () => {
      const v = await vendorWithLogin('comments');
      const made = await ask(v.id, { kind: 'AGREEMENT' });
      const path = `/vendors/${v.id}/document-requests/${made.body.id}/comment`;
      for (let i = 0; i < 50; i += 1) {
        await post(c.manager, path, { comment: `Note ${i}` }).expect(200);
      }
      const over = await post(c.manager, path, { comment: 'One more' });
      expect(over.status).toBe(409);
      expect(over.body.message).toMatch(/at most 50 comments/);
    });

    it('re-checks a rejected review under the vendor lock: a rejection that lands first wins', async () => {
      const v = await vendorWithLogin('race');
      const made = await ask(v.id, { kind: 'PAN_CARD' });
      // Both calls pass the early check; the rejection commits between that check and the lock.
      await Promise.all([
        post(c.boss, `/vendors/${v.id}/verification/reject`, { reason: 'No.' }),
        ask(v.id, { kind: 'GST_CERTIFICATE' }),
        attach(
          v.cookie,
          `/vendor-portal/document-requests/${made.body.id}/file`,
          PDF,
          'pan.pdf',
        ),
      ]);
      const status = (
        await prisma.vendor.findUniqueOrThrow({
          where: { id: v.id },
          select: { verificationStatus: true },
        })
      ).verificationStatus;
      expect(status).toBe('REJECTED');
      // Whatever order they ran in, nothing was written after the rejection.
      const rejectedAt = (
        await prisma.vendorVerificationEvent.findFirstOrThrow({
          where: { vendorId: v.id, kind: 'REJECTED' },
          select: { createdAt: true },
        })
      ).createdAt;
      const late = await prisma.vendorDocumentRequestEvent.count({
        where: { vendorId: v.id, createdAt: { gt: rejectedAt } },
      });
      expect(late).toBe(0);
    });

    it('caps open requests per vendor', async () => {
      const v = await vendorWithLogin('cap');
      for (let i = 0; i < 20; i += 1) {
        await ask(v.id, { kind: 'OTHER', label: `Document ${i}` }).expect(201);
      }
      const over = await ask(v.id, { kind: 'OTHER', label: 'One more' });
      expect(over.status).toBe(409);
    });
  });

  describe('the review (T-846 gates)', () => {
    it('blocks approval while a request is open, allows it once every one is closed', async () => {
      const v = await vendorWithLogin('approve');
      await prisma.vendorVerificationStep.createMany({
        data: ['IDENTITY', 'TAX', 'BANK'].map((step) => ({
          vendorId: v.id,
          step: step as 'IDENTITY' | 'TAX' | 'BANK',
          status: 'VERIFIED' as const,
          decidedById: manager.id,
          decidedAt: new Date(),
        })),
      });
      const made = await ask(v.id, { kind: 'PAN_CARD' });
      const blocked = await post(
        c.manager,
        `/vendors/${v.id}/verification/approve`,
      );
      expect(blocked.status).toBe(409);
      expect(blocked.body.message).toMatch(/open document request/);
      await post(
        c.manager,
        `/vendors/${v.id}/document-requests/${made.body.id}/cancel`,
      ).expect(200);
      await post(c.manager, `/vendors/${v.id}/verification/approve`).expect(
        200,
      );
    });

    it('a vendor under review can send documents; a rejected one cannot, nor can staff ask it', async () => {
      const v = await vendorWithLogin('rejected');
      const made = await ask(v.id, { kind: 'PAN_CARD' });
      await prisma.vendor.update({
        where: { id: v.id },
        data: { verificationStatus: 'REJECTED' },
      });
      const path = `/vendor-portal/document-requests/${made.body.id}/file`;
      const refused = await attach(v.cookie, path, PDF, 'pan.pdf');
      expect(refused.status).toBe(409);
      expect(refused.body.message).toMatch(/rejected/);
      const read = await get(
        v.cookie,
        `/vendor-portal/document-requests/${made.body.id}`,
      ).expect(200);
      expect(read.body.canUpload).toBe(false);
      await ask(v.id, { kind: 'GST_CERTIFICATE' }).expect(409);
      await prisma.vendor.update({
        where: { id: v.id },
        data: { verificationStatus: 'IN_VERIFICATION' },
      });
      await attach(v.cookie, path, PDF, 'pan.pdf').expect(201);
    });

    it('an archived vendor takes no new request', async () => {
      const v = await vendorWithLogin('archived');
      await prisma.vendor.update({
        where: { id: v.id },
        data: { archivedAt: new Date() },
      });
      await ask(v.id, { kind: 'PAN_CARD' }).expect(404);
    });
  });

  describe('roles and scope', () => {
    let id: string;
    beforeAll(async () => {
      const made = await ask(b.id, { kind: 'PAN_CARD' }, c.other);
      id = made.body.id as string;
    });

    it('Owner and Manager write, Accounts only reads, TL and Recruiter get 403', async () => {
      await ask(a.id, { kind: 'GST_CERTIFICATE' }, c.boss).expect(201);
      await ask(a.id, { kind: 'AGREEMENT' }, c.accounts).expect(403);
      for (const cookie of [c.tl, c.recruiter]) {
        await ask(a.id, { kind: 'AGREEMENT' }, cookie).expect(403);
        await get(cookie, `/vendors/${a.id}/document-requests`).expect(403);
        await get(cookie, `/vendors/${a.id}/document-requests/history`).expect(
          403,
        );
        // KYC files themselves (NEW-029, T-2152): the role is refused before any lookup.
        await get(
          cookie,
          `/vendors/${a.id}/document-requests/${id}/files/${randomUUID()}`,
        ).expect(403);
      }
      const read = await get(
        c.accounts,
        `/vendors/${a.id}/document-requests`,
      ).expect(200);
      expect(read.body.items.every((r: { canAct: boolean }) => !r.canAct)).toBe(
        true,
      );
      await get(c.boss, `/vendors/${b.id}/document-requests`).expect(200);
    });

    it("a Manager cannot see or touch another Manager's vendor: 404", async () => {
      await get(c.manager, `/vendors/${b.id}/document-requests`).expect(404);
      await get(c.manager, `/vendors/${b.id}/document-requests/history`).expect(
        404,
      );
      await ask(b.id, { kind: 'GST_CERTIFICATE' }).expect(404);
      for (const path of [
        'accept',
        'cancel',
        'comment',
        'request-correction',
      ]) {
        await post(
          c.manager,
          `/vendors/${b.id}/document-requests/${id}/${path}`,
          {
            comment: 'x',
          },
        ).expect(404);
      }
      // A request of one vendor is not reachable through another vendor's path.
      await post(
        c.manager,
        `/vendors/${a.id}/document-requests/${id}/cancel`,
      ).expect(404);
    });

    it('a vendor sees and changes only its own requests, and a staff session is not a vendor session', async () => {
      const mine = await get(
        a.cookie,
        '/vendor-portal/document-requests',
      ).expect(200);
      expect(mine.body.items.map((r: { id: string }) => r.id)).not.toContain(
        id,
      );
      await get(a.cookie, `/vendor-portal/document-requests/${id}`).expect(404);
      await attach(
        a.cookie,
        `/vendor-portal/document-requests/${id}/file`,
        PDF,
        'x.pdf',
      ).expect(404);
      await get(
        a.cookie,
        `/vendor-portal/document-requests/${id}/files/${randomUUID()}`,
      ).expect(404);
      await get(c.manager, '/vendor-portal/document-requests').expect(401);
      await get(a.cookie, `/vendors/${a.id}/document-requests`).expect(401);
      await http().get('/api/v1/vendor-portal/document-requests').expect(401);
    });

    it('a write without X-Requested-With is refused', async () => {
      await http()
        .post(`/api/v1/vendors/${a.id}/document-requests`)
        .set('Cookie', c.manager)
        .send({ kind: 'PAN_CARD' })
        .expect(403);
    });
  });

  describe('lists', () => {
    it('are paginated on the server and filter by status', async () => {
      const v = await vendorWithLogin('lists');
      for (let i = 0; i < 3; i += 1) {
        await ask(v.id, { kind: 'OTHER', label: `Doc ${i}` }).expect(201);
      }
      const page = await get(
        c.manager,
        `/vendors/${v.id}/document-requests?page=2&pageSize=2`,
      ).expect(200);
      expect(page.body).toMatchObject({ total: 3, page: 2, pageSize: 2 });
      expect(page.body.items).toHaveLength(1);
      const none = await get(
        c.manager,
        `/vendors/${v.id}/document-requests?status=ACCEPTED`,
      ).expect(200);
      expect(none.body.total).toBe(0);
      const history = await get(
        c.manager,
        `/vendors/${v.id}/document-requests/history?pageSize=2`,
      ).expect(200);
      expect(history.body).toMatchObject({ total: 3, pageSize: 2 });
      await get(
        c.manager,
        `/vendors/${v.id}/document-requests?pageSize=100000`,
      ).expect(400);
      const portal = await get(
        v.cookie,
        '/vendor-portal/document-requests?status=REQUESTED',
      ).expect(200);
      expect(portal.body.total).toBe(3);
    });
  });

  it('shows request steps in the Owner audit trail, the vendor steps with no actor', async () => {
    const res = await get(
      c.boss,
      `/audit-events?area=VENDORS&q=${run}&pageSize=100`,
    );
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const rows = res.body.items as { action: string; subject: string | null }[];
    expect(
      rows.some((r) => r.action.startsWith('Vendor document request: ')),
    ).toBe(true);
    expect(rows.every((r) => r.subject !== null)).toBe(true);
  });
});
