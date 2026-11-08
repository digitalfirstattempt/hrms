import { randomInt, randomUUID } from 'node:crypto';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { INestApplication } from '@nestjs/common';
import { ROLES } from '@fa/shared';
import request from 'supertest';
import { toDbDate } from './../src/common/date-only.js';
import { PrismaService } from './../src/prisma/prisma.service.js';
import {
  PASSWORD,
  type TestUser,
  bootApp,
  createDeepa,
  deleteAgencySubscriptions,
  sessionFor,
  userIds,
} from './helpers.js';

function randomPhone(): string {
  return `8${String(randomInt(0, 1_000_000_000)).padStart(9, '0')}`;
}

const PDF = Buffer.from('%PDF-1.7\nDeepa evidence\n%%EOF\n');
const EXE = Buffer.from('MZ not a document');

type Ticket = {
  id: string;
  code: number;
  status: string;
  kind: string;
  resolutionNote: string | null;
  canAct: boolean;
  evidence: { id: string; byVendor: boolean }[];
  steps: {
    fromStatus: string | null;
    toStatus: string;
    note: string | null;
    byVendor: boolean;
    by: { name: string } | null;
  }[];
};

// T-884 (F-151, D-219 to D-221): vendor support and payout dispute desk. A vendor raises a ticket
// about its own candidate or payout from the portal, adds evidence; staff review and decide it,
// every step is logged, and each side sees only its own.
describe('Vendor tickets (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let uploadDir: string;
  const previousUploadDir = process.env.UPLOAD_DIR;
  const run = randomUUID().slice(0, 8);
  const vendorIds: string[] = [];
  const candidateIds: string[] = [];
  // A private agency (T-963): every notice goes to the agency's Owner and Manager, so in the shared one a person another
  // spec deletes mid-request broke the notice insert (a foreign-key 409).
  let agencyId: string;

  const http = () => request(app.getHttpServer());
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

  let boss: TestUser;
  let manager: TestUser;
  let otherManager: TestUser;
  let accounts: TestUser;
  const c: Record<string, string> = {};

  async function vendorWithLogin(ownerId: string, label: string) {
    const vendor = await prisma.vendor.create({
      data: {
        agencyId,
        name: `Deepa ${run} ${label}`,
        city: 'Pune',
        contactName: 'Deepa',
        contactPhone: randomPhone(),
        ownerId,
        createdById: boss.id,
        payoutKind: 'FLAT',
        payoutFlatPaise: 500_000,
        payoutDays: 0,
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

  /** A vendor's candidate with a joining and a raised payout. */
  async function placement(vendorId: string, ownerId: string) {
    const candidate = await prisma.candidate.create({
      data: {
        agencyId,
        name: `Deepa ${run} ${randomUUID().slice(0, 6)}`,
        phone: randomPhone(),
        ownerId,
        vendorId,
        vendorConsentAt: new Date(),
      },
      select: { id: true },
    });
    candidateIds.push(candidate.id);
    const submission = await prisma.submission.create({
      data: {
        candidateId: candidate.id,
        requirementId: requirementId,
        ownerId,
        stage: 'JOINED',
      },
      select: { id: true },
    });
    const joining = await prisma.joining.create({
      data: {
        submissionId: submission.id,
        joiningDate: toDbDate('2026-11-03'),
        createdById: ownerId,
      },
      select: { id: true },
    });
    const payout = await prisma.vendorPayout.create({
      data: {
        vendorId,
        joiningId: joining.id,
        kind: 'FLAT',
        flatPaise: 500_000,
        amountPaise: 500_000,
        dueOn: toDbDate('2026-11-03'),
      },
      select: { id: true },
    });
    return { candidateId: candidate.id, payoutId: payout.id };
  }

  let clientId: string;
  let requirementId: string;
  let a: { id: string; cookie: string };
  let b: { id: string; cookie: string };
  let aWork: { candidateId: string; payoutId: string };
  let bWork: { candidateId: string; payoutId: string };

  const raise = (cookie: string, body: object) =>
    post(cookie, '/vendor-portal/tickets', {
      subject: 'Payout not received',
      description: 'The candidate joined but the payout is missing.',
      ...body,
    });

  beforeAll(async () => {
    uploadDir = await mkdtemp(join(tmpdir(), 'fa-t884-uploads-'));
    process.env.UPLOAD_DIR = uploadDir;
    ({ app, prisma } = await bootApp());
    agencyId = (
      await prisma.agency.create({ data: { name: `Deepa Vendor Desk ${run}` } })
    ).id;
    const here = { agencyId };
    boss = await createDeepa('BOSS', null, here);
    manager = await createDeepa('MANAGER', boss.id, here);
    otherManager = await createDeepa('MANAGER', boss.id, here);
    accounts = await createDeepa('ACCOUNTS', manager.id, here);
    const tl = await createDeepa('TL', manager.id, here);
    const rec = await createDeepa('RECRUITER', tl.id, here);
    c.boss = await sessionFor(boss);
    c.manager = await sessionFor(manager);
    c.other = await sessionFor(otherManager);
    c.accounts = await sessionFor(accounts);
    c.tl = await sessionFor(tl);
    c.rec = await sessionFor(rec);
    clientId = (
      await prisma.client.create({
        data: {
          agencyId,
          name: `Deepa ${run} Textiles`,
          managerId: manager.id,
          createdById: boss.id,
        },
        select: { id: true },
      })
    ).id;
    requirementId = (
      await prisma.requirement.create({
        data: { clientId, title: `Telecaller ${run}`, createdById: manager.id },
        select: { id: true },
      })
    ).id;
    a = await vendorWithLogin(manager.id, 'a');
    b = await vendorWithLogin(otherManager.id, 'b');
    aWork = await placement(a.id, manager.id);
    bWork = await placement(b.id, otherManager.id);
  });

  afterAll(async () => {
    const ticketWhere = { ticket: { vendorId: { in: vendorIds } } };
    await prisma.vendorTicketChange.deleteMany({ where: ticketWhere });
    await prisma.vendorTicketEvidence.deleteMany({ where: ticketWhere });
    await prisma.vendorTicket.deleteMany({
      where: { vendorId: { in: vendorIds } },
    });
    await prisma.notification.deleteMany({
      where: { userId: { in: userIds } },
    });
    await prisma.vendorPayoutPayment.deleteMany({
      where: { payout: { vendorId: { in: vendorIds } } },
    });
    await prisma.vendorPayoutAdjustment.deleteMany({
      where: { payout: { vendorId: { in: vendorIds } } },
    });
    await prisma.vendorPayout.deleteMany({
      where: { vendorId: { in: vendorIds } },
    });
    await prisma.joining.deleteMany({
      where: { submission: { candidateId: { in: candidateIds } } },
    });
    await prisma.submission.deleteMany({
      where: { candidateId: { in: candidateIds } },
    });
    await prisma.candidate.deleteMany({ where: { id: { in: candidateIds } } });
    await prisma.requirement.deleteMany({ where: { clientId } });
    await prisma.vendorUser.deleteMany({
      where: { vendorId: { in: vendorIds } },
    });
    await prisma.vendor.deleteMany({ where: { id: { in: vendorIds } } });
    await prisma.client.deleteMany({ where: { id: clientId } });
    for (const role of [...ROLES].reverse()) {
      await prisma.user.deleteMany({
        where: { id: { in: userIds }, role, reportsToId: { not: null } },
      });
    }
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await deleteAgencySubscriptions(prisma, [agencyId]);
    await prisma.agency.deleteMany({ where: { id: agencyId } });
    await app.close();
    await rm(uploadDir, { recursive: true, force: true });
    if (previousUploadDir === undefined) delete process.env.UPLOAD_DIR;
    else process.env.UPLOAD_DIR = previousUploadDir;
  });

  describe('raising', () => {
    it('opens a payout ticket on its own payout with an OPEN step and tells the Owner, the Manager and Accounts', async () => {
      const res = await raise(a.cookie, {
        kind: 'PAYOUT',
        payoutId: aWork.payoutId,
      });
      expect(res.status, JSON.stringify(res.body)).toBe(201);
      const ticket = res.body as Ticket;
      expect(ticket).toMatchObject({ status: 'OPEN', kind: 'PAYOUT' });
      expect(ticket.steps).toEqual([
        expect.objectContaining({
          fromStatus: null,
          toStatus: 'OPEN',
          byVendor: true,
        }),
      ]);
      // The vendor never gets a staff name or the vendor block.
      expect(JSON.stringify(res.body)).not.toContain('"by"');
      expect(res.body).not.toHaveProperty('vendor');

      for (const who of [boss, manager, accounts]) {
        const notices = await prisma.notification.findMany({
          where: { userId: who.id, kind: 'VENDOR_TICKET_RAISED' },
        });
        expect(notices, who.role).toHaveLength(1);
      }
      expect(
        await prisma.notification.count({
          where: { userId: otherManager.id, kind: 'VENDOR_TICKET_RAISED' },
        }),
      ).toBe(0);
    });

    it('refuses a second live ticket on the same payout (409)', async () => {
      const res = await raise(a.cookie, {
        kind: 'PAYOUT',
        payoutId: aWork.payoutId,
      });
      expect(res.status).toBe(409);
    });

    it('opens a submission ticket, and does not tell Accounts', async () => {
      const before = await prisma.notification.count({
        where: { userId: accounts.id, kind: 'VENDOR_TICKET_RAISED' },
      });
      const res = await raise(a.cookie, {
        kind: 'SUBMISSION',
        candidateId: aWork.candidateId,
        subject: 'Candidate credit',
      });
      expect(res.status, JSON.stringify(res.body)).toBe(201);
      expect(res.body.candidate).toMatchObject({ id: aWork.candidateId });
      expect(
        await prisma.notification.count({
          where: { userId: accounts.id, kind: 'VENDOR_TICKET_RAISED' },
        }),
      ).toBe(before);
    });

    it("404s another vendor's candidate and payout, and 400s a missing or mixed reference", async () => {
      expect(
        (
          await raise(a.cookie, {
            kind: 'PAYOUT',
            payoutId: bWork.payoutId,
          })
        ).status,
      ).toBe(404);
      expect(
        (
          await raise(a.cookie, {
            kind: 'SUBMISSION',
            candidateId: bWork.candidateId,
          })
        ).status,
      ).toBe(404);
      expect((await raise(a.cookie, { kind: 'PAYOUT' })).status).toBe(400);
      expect(
        (
          await raise(a.cookie, {
            kind: 'PAYOUT',
            payoutId: aWork.payoutId,
            candidateId: aWork.candidateId,
          })
        ).status,
      ).toBe(400);
    });

    it('validates the body (400)', async () => {
      const res = await raise(b.cookie, {
        kind: 'PAYOUT',
        payoutId: bWork.payoutId,
        subject: '   ',
      });
      expect(res.status).toBe(400);
      expect(res.body.fields.subject).toEqual([
        'Give the ticket a short subject.',
      ]);
      expect((await raise(b.cookie, { kind: 'OTHER' })).status).toBe(400);
    });
  });

  describe('who sees what', () => {
    let aTicket: string;
    beforeAll(async () => {
      const list = await get(a.cookie, '/vendor-portal/tickets');
      aTicket = (list.body.items as Ticket[]).find(
        (t) => t.kind === 'PAYOUT',
      )!.id;
      const made = await raise(b.cookie, {
        kind: 'SUBMISSION',
        candidateId: bWork.candidateId,
        subject: 'B ticket',
      });
      expect(made.status).toBe(201);
    });

    it("a vendor lists only its own tickets and 404s another vendor's", async () => {
      const mine = await get(a.cookie, '/vendor-portal/tickets');
      expect(mine.status).toBe(200);
      expect(mine.body.total).toBe(2);
      expect(
        (await get(b.cookie, `/vendor-portal/tickets/${aTicket}`)).status,
      ).toBe(404);
      expect(
        (
          await attach(
            b.cookie,
            `/vendor-portal/tickets/${aTicket}/evidence`,
            PDF,
            'x.pdf',
          )
        ).status,
      ).toBe(404);
    });

    it('a vendor session is 401 on the staff routes and a staff session on the portal ones', async () => {
      expect((await get(a.cookie, '/vendor-tickets')).status).toBe(401);
      expect((await get(c.boss, '/vendor-portal/tickets')).status).toBe(401);
    });

    it('scopes staff: Owner all, Manager own vendors, Accounts payout tickets, TL and Recruiter none', async () => {
      const total = async (cookie: string, q = '') =>
        (await get(cookie, `/vendor-tickets?pageSize=100&q=${run}${q}`)).body;
      const ownerAll = await total(c.boss, `&vendorId=${a.id}`);
      expect(ownerAll.total).toBe(2);
      expect((await total(c.manager, `&vendorId=${b.id}`)).total).toBe(0);
      expect((await total(c.other, `&vendorId=${b.id}`)).total).toBe(1);
      const acc = await total(c.accounts, `&vendorId=${a.id}`);
      expect(acc.total).toBe(1);
      expect(acc.items[0].kind).toBe('PAYOUT');
      expect((await get(c.tl, '/vendor-tickets')).status).toBe(403);
      expect((await get(c.rec, '/vendor-tickets')).status).toBe(403);
      // Out of scope is 404.
      expect((await get(c.other, `/vendor-tickets/${aTicket}`)).status).toBe(
        404,
      );
      expect(
        (await post(c.other, `/vendor-tickets/${aTicket}/review`)).status,
      ).toBe(404);
      expect(
        (
          await post(c.other, `/vendor-tickets/${aTicket}/resolve`, {
            outcome: 'RESOLVED',
            note: 'x',
          })
        ).status,
      ).toBe(404);
    });

    it('filters by status and kind', async () => {
      const res = await get(
        c.boss,
        `/vendor-tickets?vendorId=${a.id}&kind=SUBMISSION&status=OPEN`,
      );
      expect(res.body.total).toBe(1);
      expect(
        (await get(c.boss, `/vendor-tickets?vendorId=${a.id}&status=RESOLVED`))
          .body.total,
      ).toBe(0);
      expect((await get(c.boss, '/vendor-tickets?status=NOPE')).status).toBe(
        400,
      );
    });
  });

  describe('evidence', () => {
    let ticketId: string;
    beforeAll(async () => {
      const w = await placement(a.id, manager.id);
      const made = await raise(a.cookie, {
        kind: 'PAYOUT',
        payoutId: w.payoutId,
        subject: 'Evidence ticket',
      });
      expect(made.status, JSON.stringify(made.body)).toBe(201);
      ticketId = made.body.id as string;
    });

    it('takes a PDF from the vendor and from staff, and both can download it', async () => {
      const v = await attach(
        a.cookie,
        `/vendor-portal/tickets/${ticketId}/evidence`,
        PDF,
        'Deepa proof.pdf',
      );
      expect(v.status, JSON.stringify(v.body)).toBe(201);
      expect(v.body.evidence).toHaveLength(1);
      expect(v.body.evidence[0]).toMatchObject({
        fileName: 'Deepa proof.pdf',
        byVendor: true,
      });
      const s = await attach(
        c.accounts,
        `/vendor-tickets/${ticketId}/evidence`,
        PDF,
        'ledger.pdf',
      );
      expect(s.status, JSON.stringify(s.body)).toBe(201);
      expect(s.body.evidence).toHaveLength(2);
      expect(s.body.evidence[1].byVendor).toBe(false);

      const evidenceId = s.body.evidence[0].id as string;
      const fromVendor = await get(
        a.cookie,
        `/vendor-portal/tickets/${ticketId}/evidence/${evidenceId}`,
      );
      expect(fromVendor.status).toBe(200);
      expect(fromVendor.headers['content-type']).toContain('application/pdf');
      expect(
        (
          await get(
            c.boss,
            `/vendor-tickets/${ticketId}/evidence/${evidenceId}`,
          )
        ).status,
      ).toBe(200);
      expect(
        (
          await get(
            b.cookie,
            `/vendor-portal/tickets/${ticketId}/evidence/${evidenceId}`,
          )
        ).status,
      ).toBe(404);
    });

    it('refuses a wrong type, an empty file and no file (400) and leaves nothing on disk', async () => {
      const before = (await readdir(uploadDir)).length;
      const path = `/vendor-portal/tickets/${ticketId}/evidence`;
      expect((await attach(a.cookie, path, EXE, 'run.pdf')).status).toBe(400);
      expect(
        (await attach(a.cookie, path, Buffer.alloc(0), 'empty.pdf')).status,
      ).toBe(400);
      expect((await post(a.cookie, path)).status).toBe(400);
      const oversize = Buffer.concat([PDF, Buffer.alloc(2 * 1024 * 1024 + 1)]);
      expect((await attach(a.cookie, path, oversize, 'big.pdf')).status).toBe(
        400,
      );
      expect((await readdir(uploadDir)).length).toBe(before);
    });

    it('stops at five files (409) without keeping the refused one', async () => {
      const path = `/vendor-portal/tickets/${ticketId}/evidence`;
      for (let i = 0; i < 3; i += 1) {
        expect((await attach(a.cookie, path, PDF, `f${i}.pdf`)).status).toBe(
          201,
        );
      }
      const before = (await readdir(uploadDir)).length;
      expect((await attach(a.cookie, path, PDF, 'six.pdf')).status).toBe(409);
      expect((await readdir(uploadDir)).length).toBe(before);
    });
  });

  describe('review and decision', () => {
    let ticketId: string;
    beforeAll(async () => {
      const w = await placement(a.id, manager.id);
      const made = await raise(a.cookie, {
        kind: 'PAYOUT',
        payoutId: w.payoutId,
        subject: 'Decision ticket',
      });
      expect(made.status, JSON.stringify(made.body)).toBe(201);
      ticketId = made.body.id as string;
    });

    it('takes a ticket into review, resolves it, logs each step and shows the vendor the notes only', async () => {
      const review = await post(
        c.manager,
        `/vendor-tickets/${ticketId}/review`,
        {
          note: 'Checking with Accounts.',
        },
      );
      expect(review.status, JSON.stringify(review.body)).toBe(200);
      expect(review.body).toMatchObject({ status: 'IN_REVIEW', canAct: true });
      // A second review is a conflict.
      expect(
        (await post(c.manager, `/vendor-tickets/${ticketId}/review`)).status,
      ).toBe(409);

      const bad = await post(
        c.accounts,
        `/vendor-tickets/${ticketId}/resolve`,
        {
          outcome: 'RESOLVED',
          note: '  ',
        },
      );
      expect(bad.status).toBe(400);
      expect(
        (
          await post(c.accounts, `/vendor-tickets/${ticketId}/resolve`, {
            outcome: 'MAYBE',
            note: 'x',
          })
        ).status,
      ).toBe(400);

      const done = await post(
        c.accounts,
        `/vendor-tickets/${ticketId}/resolve`,
        {
          outcome: 'RESOLVED',
          note: 'Paid on 5 Nov, reference sent.',
        },
      );
      expect(done.status, JSON.stringify(done.body)).toBe(200);
      const ticket = done.body as Ticket;
      expect(ticket).toMatchObject({
        status: 'RESOLVED',
        resolutionNote: 'Paid on 5 Nov, reference sent.',
        canAct: false,
      });
      expect(ticket.steps.map((s) => [s.fromStatus, s.toStatus])).toEqual([
        [null, 'OPEN'],
        ['OPEN', 'IN_REVIEW'],
        ['IN_REVIEW', 'RESOLVED'],
      ]);
      expect(ticket.steps[1].by).toMatchObject({ name: manager.name });

      // Final: no reopen, no second decision, no review, no more evidence.
      const again = {
        review: {},
        resolve: { outcome: 'REJECTED', note: 'again' },
      };
      for (const [path, body] of Object.entries(again)) {
        expect(
          (await post(c.boss, `/vendor-tickets/${ticketId}/${path}`, body))
            .status,
        ).toBe(409);
      }
      expect(
        (
          await attach(
            c.boss,
            `/vendor-tickets/${ticketId}/evidence`,
            PDF,
            'late.pdf',
          )
        ).status,
      ).toBe(409);

      const portal = await get(a.cookie, `/vendor-portal/tickets/${ticketId}`);
      expect(portal.body).toMatchObject({
        status: 'RESOLVED',
        resolutionNote: 'Paid on 5 Nov, reference sent.',
      });
      expect(JSON.stringify(portal.body)).not.toContain(manager.name);

      const rows = await prisma.vendorTicketChange.findMany({
        where: { ticketId },
        orderBy: { createdAt: 'asc' },
      });
      expect(rows.map((r) => r.changedById)).toEqual([
        null,
        manager.id,
        accounts.id,
      ]);
    });

    it('rejects an open ticket straight away, and the same payout can be raised again once decided', async () => {
      const w = await placement(a.id, manager.id);
      const made = await raise(a.cookie, {
        kind: 'PAYOUT',
        payoutId: w.payoutId,
      });
      const id = made.body.id as string;
      const done = await post(c.boss, `/vendor-tickets/${id}/resolve`, {
        outcome: 'REJECTED',
        note: 'Payout was correct.',
      });
      expect(done.body.status).toBe('REJECTED');
      const again = await raise(a.cookie, {
        kind: 'PAYOUT',
        payoutId: w.payoutId,
      });
      expect(again.status, JSON.stringify(again.body)).toBe(201);
    });

    it('lets only one of two concurrent decisions through', async () => {
      const w = await placement(a.id, manager.id);
      const made = await raise(a.cookie, {
        kind: 'PAYOUT',
        payoutId: w.payoutId,
      });
      expect(made.status, JSON.stringify(made.body)).toBe(201);
      const id = made.body.id as string;
      const [one, two] = await Promise.all([
        post(c.boss, `/vendor-tickets/${id}/resolve`, {
          outcome: 'RESOLVED',
          note: 'First.',
        }),
        post(c.manager, `/vendor-tickets/${id}/resolve`, {
          outcome: 'REJECTED',
          note: 'Second.',
        }),
      ]);
      expect([one.status, two.status].sort()).toEqual([200, 409]);
      expect(
        await prisma.vendorTicketChange.count({ where: { ticketId: id } }),
      ).toBe(2);
    });
  });

  it('shows ticket steps in the Owner audit trail', async () => {
    const res = await get(
      c.boss,
      `/audit-events?area=VENDORS&q=${run}&pageSize=100`,
    );
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const rows = res.body.items as { action: string; subject: string | null }[];
    expect(rows.some((r) => r.action.startsWith('Vendor ticket: '))).toBe(true);
    expect(rows.every((r) => r.subject !== null)).toBe(true);
  });
});
