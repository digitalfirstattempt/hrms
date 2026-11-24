import { randomInt, randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { ROLES, type Stage } from '@fa/shared';
import request from 'supertest';
import { addDays, indiaDay, toDbDate } from './../src/common/date-only.js';
import { PrismaService } from './../src/prisma/prisma.service.js';
import { invoiceNumbering } from './invoice-fixture.js';
import {
  PASSWORD,
  type TestUser,
  bootApp,
  payAfterApproval,
  createDeepa,
  sessionFor,
  userIds,
  deleteHelperInvoices,
  deleteOwnAgency,
  useOwnAgency,
} from './helpers.js';

function randomPhone(): string {
  return `8${String(randomInt(0, 1_000_000_000)).padStart(9, '0')}`;
}

type Payout = {
  id: string;
  code: number;
  vendor: { id: string };
  candidate: { name: string };
  joiningDate: string;
  kind: string;
  basisPoints: number | null;
  flatPaise: number | null;
  ctcPaise: number | null;
  amountPaise: number;
  dueOn: string;
  status: string;
  cancelledReason: string | null;
};

// T-702 (D-100): vendor payout terms, the payout row raised when a vendor's candidate reaches
// Joined, its snapshot, its cancellation, who reads it, and what the vendor portal shows.
// T-514: marking a payout paid and reversing the payment, and the client invoice beside it.
// T-764: the due day of a payout still due follows a moved joining date.
describe('Vendor payouts (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let agencyId: string;
  const run = randomUUID().slice(0, 8);
  const vendorIds: string[] = [];
  const candidateIds: string[] = [];
  const invoiceIds: string[] = [];

  const http = () => request(app.getHttpServer());
  const get = (cookie: string, path: string) =>
    http().get(`/api/v1${path}`).set('Cookie', cookie);
  const send = (
    method: 'post' | 'patch',
    cookie: string,
    path: string,
    body: object = {},
  ) =>
    http()
      [method](`/api/v1${path}`)
      .set('Cookie', cookie)
      .set('X-Requested-With', 'fetch')
      .send(body);
  const post = (cookie: string, path: string, body?: object) =>
    send('post', cookie, path, body);
  const patch = (cookie: string, path: string, body?: object) =>
    send('patch', cookie, path, body);

  let boss: TestUser;
  let manager: TestUser;
  let other: TestUser;
  let accounts: TestUser;
  const c: Record<string, string> = {};
  let clientId: string;
  let requirementId: string;

  const PERCENT = {
    payoutKind: 'PERCENT_OF_CTC',
    payoutBasisPoints: 833,
    payoutDays: 30,
  };
  const FLAT = { payoutKind: 'FLAT', payoutFlatPaise: 500_000, payoutDays: 0 };

  async function vendor(
    label: string,
    terms: object = PERCENT,
    ownerId = manager.id,
  ) {
    const row = await prisma.vendor.create({
      data: {
        agencyId,
        name: `Deepa ${run} ${label}`,
        city: 'Pune',
        contactName: 'Deepa',
        contactPhone: randomPhone(),
        ownerId,
        createdById: boss.id,
        ...terms,
      },
      select: { id: true },
    });
    vendorIds.push(row.id);
    return row.id;
  }

  /**
   * A candidate a vendor sent (or none), put forward and selected, with a joining row on
   * `joiningDate` through the API (`annualCtcPaise` may be left out).
   */
  async function placement(
    vendorId: string | null,
    extra: { ctc?: number; joiningDate?: string; name?: string } = {},
  ) {
    const name = extra.name ?? `Deepa ${run} ${randomUUID().slice(0, 6)}`;
    const candidate = await prisma.candidate.create({
      data: {
        agencyId,
        name,
        phone: randomPhone(),
        ownerId: manager.id,
        ...(vendorId ? { vendorId, vendorConsentAt: new Date() } : {}),
      },
      select: { id: true },
    });
    candidateIds.push(candidate.id);
    const submission = await prisma.submission.create({
      data: {
        candidateId: candidate.id,
        requirementId,
        ownerId: manager.id,
        stage: 'SELECTED',
      },
      select: { id: true },
    });
    const joining = await post(c.manager, '/joinings', {
      submissionId: submission.id,
      joiningDate: extra.joiningDate ?? '2026-11-03',
      ...(extra.ctc === undefined ? {} : { annualCtcPaise: extra.ctc }),
    });
    expect(joining.status, JSON.stringify(joining.body)).toBe(201);
    return {
      name,
      submissionId: submission.id,
      joiningId: joining.body.id as string,
    };
  }

  const move = (cookie: string, submissionId: string, stage: Stage) =>
    post(cookie, `/submissions/${submissionId}/move`, { stage });

  const payoutsOf = (joiningId: string) =>
    prisma.vendorPayout.findMany({
      where: { joiningId },
      orderBy: { createdAt: 'asc' },
    });

  async function list(cookie: string, query = '') {
    const res = await get(cookie, `/vendor-payouts?pageSize=100${query}`);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    return res.body as {
      items: Payout[];
      total: number;
      totals: {
        dueCount: number;
        duePaise: number;
        paidCount: number;
        paidPaise: number;
        nextDueOn: string | null;
      };
    };
  }

  /** A vendor with a portal login, signed in: its `fa_vendor_session` cookie. */
  async function vendorCookie(vendorId: string) {
    const email = `deepa.vendor.${randomUUID().slice(0, 8)}@agency.test`;
    await post(c.boss, `/vendors/${vendorId}/login`, {
      email,
      password: PASSWORD,
    }).expect(201);
    const res = await http()
      .post('/api/v1/vendor-portal/auth/login')
      .set('X-Requested-With', 'fetch')
      .send({ email, password: PASSWORD })
      .expect(200);
    const header = res.headers['set-cookie'] as unknown as string[];
    return header
      .find((h) => h.startsWith('fa_vendor_session='))!
      .split(';')[0];
  }

  beforeAll(async () => {
    ({ app, prisma } = await bootApp());
    // Its own agency (T-2134): payouts, vendor files and webhooks tell every Owner (and Accounts) of the agency, and in
    // the shared agency that reached people another file was deleting, a foreign-key 409.
    agencyId = await useOwnAgency();
    boss = await createDeepa('BOSS');
    manager = await createDeepa('MANAGER', boss.id);
    other = await createDeepa('MANAGER', boss.id);
    accounts = await createDeepa('ACCOUNTS', manager.id);
    const tl = await createDeepa('TL', manager.id);
    const rec = await createDeepa('RECRUITER', tl.id);
    c.boss = await sessionFor(boss);
    c.manager = await sessionFor(manager);
    c.other = await sessionFor(other);
    c.accounts = await sessionFor(accounts);
    c.tl = await sessionFor(tl);
    c.rec = await sessionFor(rec);
    const client = await prisma.client.create({
      data: {
        agencyId,
        name: `Deepa ${run} Textiles`,
        managerId: manager.id,
        createdById: boss.id,
      },
      select: { id: true },
    });
    clientId = client.id;
    requirementId = (
      await prisma.requirement.create({
        data: {
          clientId,
          title: `Telecaller ${run}`,
          createdById: manager.id,
        },
        select: { id: true },
      })
    ).id;
  });

  afterAll(async () => {
    const joinings = await prisma.joining.findMany({
      where: { submission: { candidateId: { in: candidateIds } } },
      select: { id: true },
    });
    const joiningIds = joinings.map((j) => j.id);
    await prisma.invoiceLine.deleteMany({
      where: { invoiceId: { in: invoiceIds } },
    });
    await prisma.invoice.deleteMany({ where: { id: { in: invoiceIds } } });
    await prisma.vendorPayoutEvent.deleteMany({
      where: { payout: { vendorId: { in: vendorIds } } },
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
    await prisma.joiningChange.deleteMany({
      where: { joiningId: { in: joiningIds } },
    });
    await deleteHelperInvoices(prisma);
    await prisma.joining.deleteMany({ where: { id: { in: joiningIds } } });
    await prisma.submissionStageChange.deleteMany({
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
    await deleteOwnAgency(prisma);
    await app.close();
  });

  describe('payout terms on the vendor', () => {
    const vendorBody = (extra: object) => ({
      name: `Deepa ${run} terms ${randomUUID().slice(0, 4)}`,
      city: 'Pune',
      contactName: 'Deepa',
      contactPhone: randomPhone(),
      ...extra,
    });

    it('saves percent and flat terms, returns them, and clears them with nulls', async () => {
      const made = await post(c.manager, '/vendors', vendorBody(PERCENT));
      expect(made.status, JSON.stringify(made.body)).toBe(201);
      vendorIds.push(made.body.id);
      expect(made.body).toMatchObject({
        ...PERCENT,
        payoutFlatPaise: null,
        payoutDuePaise: 0,
        payoutDueCount: 0,
        payoutPaidPaise: 0,
      });

      const flat = await patch(c.manager, `/vendors/${made.body.id}`, {
        ...FLAT,
        payoutBasisPoints: null,
      });
      expect(flat.status, JSON.stringify(flat.body)).toBe(200);
      expect(flat.body).toMatchObject({
        ...FLAT,
        payoutBasisPoints: null,
      });

      // A field left out keeps its value.
      const days = await patch(c.manager, `/vendors/${made.body.id}`, {
        payoutDays: 14,
      });
      expect(days.body).toMatchObject({ payoutKind: 'FLAT', payoutDays: 14 });

      const cleared = await patch(c.manager, `/vendors/${made.body.id}`, {
        payoutKind: null,
        payoutFlatPaise: null,
        payoutDays: null,
      });
      expect(cleared.body).toMatchObject({
        payoutKind: null,
        payoutBasisPoints: null,
        payoutFlatPaise: null,
        payoutDays: null,
      });
    });

    it('refuses terms that do not hold together, naming the field (400), and half-edits', async () => {
      const noRate = await post(
        c.manager,
        '/vendors',
        vendorBody({ payoutKind: 'PERCENT_OF_CTC', payoutDays: 30 }),
      );
      expect(noRate.status).toBe(400);
      expect(noRate.body.fields.payoutBasisPoints).toEqual([
        'Enter the percentage of CTC the vendor is paid.',
      ]);

      const noDays = await post(
        c.manager,
        '/vendors',
        vendorBody({ payoutKind: 'FLAT', payoutFlatPaise: 100 }),
      );
      expect(noDays.status).toBe(400);
      expect(noDays.body.fields.payoutDays).toHaveLength(1);

      const noKind = await post(
        c.manager,
        '/vendors',
        vendorBody({ payoutDays: 30 }),
      );
      expect(noKind.status).toBe(400);
      expect(noKind.body.fields.payoutKind).toHaveLength(1);

      // Switching kind without clearing the old amount is refused and changes nothing.
      const id = await vendor('half edit');
      const half = await patch(c.manager, `/vendors/${id}`, {
        payoutKind: 'FLAT',
        payoutFlatPaise: 100,
      });
      expect(half.status).toBe(400);
      expect(half.body.fields.payoutBasisPoints).toHaveLength(1);
      const row = await prisma.vendor.findUniqueOrThrow({ where: { id } });
      expect(row.payoutKind).toBe('PERCENT_OF_CTC');
    });

    it('validates each number (400)', async () => {
      const id = await vendor('ranges');
      for (const body of [
        { payoutBasisPoints: 0 },
        { payoutBasisPoints: 10_001 },
        { payoutBasisPoints: 8.33 },
        { payoutFlatPaise: 0 },
        { payoutDays: -1 },
        { payoutDays: 3651 },
        { payoutKind: 'HALF' },
      ]) {
        const res = await patch(c.manager, `/vendors/${id}`, body);
        expect(res.status, JSON.stringify(body)).toBe(400);
      }
    });

    it('is the vendor roles that write terms: Accounts, TL and Recruiter cannot, another Manager gets 404', async () => {
      const id = await vendor('who edits');
      expect((await patch(c.accounts, `/vendors/${id}`, FLAT)).status).toBe(
        403,
      );
      expect((await patch(c.tl, `/vendors/${id}`, FLAT)).status).toBe(403);
      expect((await patch(c.rec, `/vendors/${id}`, FLAT)).status).toBe(403);
      expect((await patch(c.other, `/vendors/${id}`, FLAT)).status).toBe(404);
      const seen = await get(c.accounts, `/vendors/${id}`).expect(200);
      expect(seen.body).toMatchObject(PERCENT);
    });
  });

  describe('a vendor candidate reaches Joined', () => {
    it('raises the payout with the snapshot, the amount in paise and the due day, and logs it', async () => {
      const vendorId = await vendor('percent');
      const p = await placement(vendorId, { ctc: 60_000_000 });
      expect(await payoutsOf(p.joiningId)).toHaveLength(0);

      const moved = await move(c.boss, p.submissionId, 'JOINED');
      expect(moved.status, JSON.stringify(moved.body)).toBe(200);

      const [row] = await payoutsOf(p.joiningId);
      expect(row).toMatchObject({
        vendorId,
        kind: 'PERCENT_OF_CTC',
        basisPoints: 833,
        flatPaise: null,
        ctcPaise: 60_000_000,
        // 8.33% of Rs 6,00,000 = Rs 49,980.
        amountPaise: 4_998_000,
        status: 'DUE',
        paidOn: null,
        cancelledReason: null,
      });
      // Joining 2026-11-03 + 30 days.
      expect(row?.dueOn.toISOString().slice(0, 10)).toBe('2026-12-03');

      const events = await prisma.vendorPayoutEvent.findMany({
        where: { payoutId: row?.id },
      });
      expect(events).toEqual([
        expect.objectContaining({
          kind: 'CREATED',
          fromStatus: null,
          toStatus: 'DUE',
          byId: boss.id,
        }),
      ]);

      const read = await list(c.boss, `&vendorId=${vendorId}`);
      expect(read.items).toEqual([
        expect.objectContaining({
          id: row?.id,
          amountPaise: 4_998_000,
          dueOn: '2026-12-03',
          joiningDate: '2026-11-03',
          status: 'DUE',
          candidate: expect.objectContaining({ name: p.name }),
        }),
      ]);
      expect(read.totals).toEqual({
        dueCount: 1,
        duePaise: 4_998_000,
        paidCount: 0,
        paidPaise: 0,
        nextDueOn: '2026-12-03',
      });

      // The Vendors list carries what is owed.
      const vendors = await get(
        c.boss,
        `/vendors?pageSize=100&q=${encodeURIComponent(`Deepa ${run} percent`)}`,
      ).expect(200);
      expect(vendors.body.items[0]).toMatchObject({
        payoutDuePaise: 4_998_000,
        payoutDueCount: 1,
        payoutPaidPaise: 0,
      });
    });

    it('raises a flat payout that falls due on the joining day, with no CTC needed', async () => {
      const vendorId = await vendor('flat', FLAT);
      const p = await placement(vendorId, { joiningDate: '2026-12-15' });
      await move(c.boss, p.submissionId, 'JOINED').expect(200);
      const [row] = await payoutsOf(p.joiningId);
      expect(row).toMatchObject({
        kind: 'FLAT',
        flatPaise: 500_000,
        basisPoints: null,
        ctcPaise: null,
        amountPaise: 500_000,
      });
      expect(row?.dueOn.toISOString().slice(0, 10)).toBe('2026-12-15');
    });

    it('rounds the amount half up to the paisa', async () => {
      const vendorId = await vendor('rounding', {
        payoutKind: 'PERCENT_OF_CTC',
        payoutBasisPoints: 5000,
        payoutDays: 7,
      });
      // 50% of 1,000,001 paise = 500,000.5 -> 500,001.
      const p = await placement(vendorId, { ctc: 1_000_001 });
      await move(c.boss, p.submissionId, 'JOINED').expect(200);
      const [row] = await payoutsOf(p.joiningId);
      expect(row?.amountPaise).toBe(500_001);
    });

    it('raises nothing for a candidate no vendor sent, or a vendor with no terms', async () => {
      const own = await placement(null, { ctc: 60_000_000 });
      await move(c.boss, own.submissionId, 'JOINED').expect(200);
      expect(await payoutsOf(own.joiningId)).toHaveLength(0);

      const bare = await vendor('no terms', {});
      const p = await placement(bare, { ctc: 60_000_000 });
      await move(c.boss, p.submissionId, 'JOINED').expect(200);
      expect(await payoutsOf(p.joiningId)).toHaveLength(0);
    });

    it('raises nothing for any other stage', async () => {
      const vendorId = await vendor('other stages');
      const p = await placement(vendorId, { ctc: 60_000_000 });
      await move(c.boss, p.submissionId, 'SCREENING').expect(200);
      expect(await payoutsOf(p.joiningId)).toHaveLength(0);
    });

    it('refuses a percent payout with no CTC, naming the candidate, and the stage does not move', async () => {
      const vendorId = await vendor('no ctc');
      const p = await placement(vendorId);
      const res = await move(c.boss, p.submissionId, 'JOINED');
      expect(res.status).toBe(400);
      expect(res.body.message).toContain(p.name);
      expect(res.body.message).toContain('offered CTC');
      expect(await payoutsOf(p.joiningId)).toHaveLength(0);
      const stage = await prisma.submission.findUniqueOrThrow({
        where: { id: p.submissionId },
        select: { stage: true },
      });
      expect(stage.stage).toBe('SELECTED');

      // Entering the CTC on the joining (same date) lets the move through.
      const fix = await patch(c.manager, `/joinings/${p.joiningId}`, {
        joiningDate: '2026-11-03',
        annualCtcPaise: 48_000_000,
      });
      expect(fix.status, JSON.stringify(fix.body)).toBe(200);
      expect(fix.body.annualCtcPaise).toBe(48_000_000);
      const log = await get(c.manager, `/joinings/${p.joiningId}/changes`);
      expect(log.body.items).toHaveLength(1);
      await move(c.boss, p.submissionId, 'JOINED').expect(200);
      expect((await payoutsOf(p.joiningId))[0]?.amountPaise).toBe(3_998_400);
    });

    it('keeps the snapshot when the vendor terms or the joining CTC change later', async () => {
      const vendorId = await vendor('snapshot');
      const first = await placement(vendorId, { ctc: 60_000_000 });
      await move(c.boss, first.submissionId, 'JOINED').expect(200);

      await patch(c.manager, `/vendors/${vendorId}`, {
        payoutBasisPoints: 1000,
        payoutDays: 90,
      }).expect(200);
      await patch(c.manager, `/joinings/${first.joiningId}`, {
        joiningDate: '2026-11-03',
        annualCtcPaise: 99_000_000,
      }).expect(200);

      const [kept] = await payoutsOf(first.joiningId);
      expect(kept).toMatchObject({
        basisPoints: 833,
        ctcPaise: 60_000_000,
        amountPaise: 4_998_000,
      });
      expect(kept?.dueOn.toISOString().slice(0, 10)).toBe('2026-12-03');

      // The next placement takes the new terms.
      const second = await placement(vendorId, { ctc: 60_000_000 });
      await move(c.boss, second.submissionId, 'JOINED').expect(200);
      const [fresh] = await payoutsOf(second.joiningId);
      expect(fresh).toMatchObject({
        basisPoints: 1000,
        amountPaise: 6_000_000,
      });
      expect(fresh?.dueOn.toISOString().slice(0, 10)).toBe('2027-02-01');
    });

    it('allows one live payout per joining, enforced by the database', async () => {
      const vendorId = await vendor('one live');
      const p = await placement(vendorId, { ctc: 60_000_000 });
      await move(c.boss, p.submissionId, 'JOINED').expect(200);
      const [live] = await payoutsOf(p.joiningId);
      // A second live payout for the same joining is refused by the database.
      await expect(
        prisma.vendorPayout.create({
          data: {
            vendorId,
            joiningId: p.joiningId,
            kind: 'FLAT',
            flatPaise: 1,
            amountPaise: 1,
            dueOn: new Date('2026-12-03T00:00:00.000Z'),
          },
        }),
      ).rejects.toMatchObject({ code: 'P2002' });
      expect(live?.status).toBe('DUE');
    });
  });

  describe('a candidate leaves Joined', () => {
    it('cancels the payout that is still due, with a reason and an audit row, and raises a new one on return', async () => {
      const vendorId = await vendor('leaves');
      const p = await placement(vendorId, { ctc: 60_000_000 });
      await move(c.boss, p.submissionId, 'JOINED').expect(200);
      await move(c.manager, p.submissionId, 'SELECTED').expect(200);

      const [cancelled] = await payoutsOf(p.joiningId);
      expect(cancelled).toMatchObject({
        status: 'CANCELLED',
        cancelledReason: 'The candidate was moved out of Joined.',
      });
      const events = await prisma.vendorPayoutEvent.findMany({
        where: { payoutId: cancelled?.id },
        orderBy: [{ createdAt: 'asc' }, { seq: 'asc' }],
      });
      expect(events.map((e) => [e.kind, e.fromStatus, e.toStatus])).toEqual([
        ['CREATED', null, 'DUE'],
        ['CANCELLED', 'DUE', 'CANCELLED'],
      ]);
      expect(events[1]).toMatchObject({
        byId: manager.id,
        note: 'The candidate was moved out of Joined.',
      });

      // Owed counts only what is due; the cancelled row shows with its status.
      const read = await list(c.boss, `&vendorId=${vendorId}`);
      expect(read.totals).toMatchObject({ dueCount: 0, duePaise: 0 });
      expect(read.items[0]).toMatchObject({
        status: 'CANCELLED',
        cancelledReason: 'The candidate was moved out of Joined.',
      });

      await move(c.boss, p.submissionId, 'JOINED').expect(200);
      const rows = await payoutsOf(p.joiningId);
      expect(rows.map((r) => r.status)).toEqual(['CANCELLED', 'DUE']);
    });

    it('leaves a paid payout paid, and raises no second one when the candidate returns', async () => {
      const vendorId = await vendor('paid stays');
      const p = await placement(vendorId, { ctc: 60_000_000 });
      await move(c.boss, p.submissionId, 'JOINED').expect(200);
      const [row] = await payoutsOf(p.joiningId);
      // Set in the database: the joining is in the future, so the API would refuse the date paid.
      await prisma.vendorPayout.update({
        where: { id: row?.id },
        data: {
          status: 'PAID',
          paidPaise: row?.amountPaise,
          paidOn: new Date('2026-12-04T00:00:00.000Z'),
          method: 'BANK_TRANSFER',
          tdsPaise: 0,
          paidById: accounts.id,
        },
      });
      await move(c.boss, p.submissionId, 'SELECTED').expect(200);
      expect((await payoutsOf(p.joiningId)).map((r) => r.status)).toEqual([
        'PAID',
      ]);
      await move(c.boss, p.submissionId, 'JOINED').expect(200);
      expect(await payoutsOf(p.joiningId)).toHaveLength(1);

      const read = await list(c.boss, `&vendorId=${vendorId}`);
      expect(read.totals).toMatchObject({
        dueCount: 0,
        paidCount: 1,
        paidPaise: 4_998_000,
        nextDueOn: null,
      });
    });

    it('the database holds the shape of a payout: payment columns only when paid, a reason only when cancelled', async () => {
      const vendorId = await vendor('checks');
      const p = await placement(vendorId, { ctc: 60_000_000 });
      await move(c.boss, p.submissionId, 'JOINED').expect(200);
      const [row] = await payoutsOf(p.joiningId);
      await expect(
        prisma.vendorPayout.update({
          where: { id: row?.id },
          data: { status: 'PAID' },
        }),
      ).rejects.toThrow();
      await expect(
        prisma.vendorPayout.update({
          where: { id: row?.id },
          data: { status: 'CANCELLED' },
        }),
      ).rejects.toThrow();
      await expect(
        prisma.vendor.update({
          where: { id: vendorId },
          data: { payoutBasisPoints: null },
        }),
      ).rejects.toThrow();
    });
  });

  describe('who reads payouts', () => {
    it('shows the Owner and Accounts every payout, a Manager their own vendors, and refuses a TL and a Recruiter', async () => {
      const mine = await vendor('matrix mine');
      const theirs = await vendor('matrix theirs', PERCENT, other.id);
      for (const id of [mine, theirs]) {
        const p = await placement(id, { ctc: 60_000_000 });
        await move(c.boss, p.submissionId, 'JOINED').expect(200);
      }
      const vendorsOf = async (cookie: string) =>
        (await list(cookie, `&q=${encodeURIComponent(`${run} matrix`)}`)).items
          .map((i) => i.vendor.id)
          .sort();
      expect(await vendorsOf(c.boss)).toEqual([mine, theirs].sort());
      expect(await vendorsOf(c.accounts)).toEqual([mine, theirs].sort());
      expect(await vendorsOf(c.manager)).toEqual([mine]);
      expect(await vendorsOf(c.other)).toEqual([theirs]);
      // A Manager asking for another Manager's vendor gets an empty page, not the rows.
      expect((await list(c.manager, `&vendorId=${theirs}`)).total).toBe(0);

      expect((await get(c.tl, '/vendor-payouts')).status).toBe(403);
      expect((await get(c.rec, '/vendor-payouts')).status).toBe(403);
      expect((await http().get('/api/v1/vendor-payouts')).status).toBe(401);
    });

    it('filters by status and by candidate name, and pages on the server', async () => {
      const vendorId = await vendor('filters');
      const named = await placement(vendorId, {
        ctc: 60_000_000,
        name: `Deepa ${run} Findable`,
      });
      await move(c.boss, named.submissionId, 'JOINED').expect(200);
      const gone = await placement(vendorId, { ctc: 60_000_000 });
      await move(c.boss, gone.submissionId, 'JOINED').expect(200);
      await move(c.boss, gone.submissionId, 'SELECTED').expect(200);

      const all = await list(c.boss, `&vendorId=${vendorId}`);
      expect(all.total).toBe(2);
      expect(
        (await list(c.boss, `&vendorId=${vendorId}&status=DUE`)).total,
      ).toBe(1);
      expect(
        (await list(c.boss, `&vendorId=${vendorId}&status=CANCELLED`)).total,
      ).toBe(1);
      expect(
        (await list(c.boss, `&vendorId=${vendorId}&q=Findable`)).items,
      ).toHaveLength(1);
      const page = await get(
        c.boss,
        `/vendor-payouts?vendorId=${vendorId}&pageSize=1&page=2`,
      ).expect(200);
      expect(page.body).toMatchObject({ total: 2, page: 2, pageSize: 1 });
      expect(page.body.items).toHaveLength(1);
      // The totals cover every match, not the page.
      expect(page.body.totals.dueCount).toBe(1);

      expect((await get(c.boss, '/vendor-payouts?status=NOPE')).status).toBe(
        400,
      );
      expect(
        (await get(c.boss, '/vendor-payouts?vendorId=not-a-uuid')).status,
      ).toBe(400);
    });
  });

  describe('the vendor portal', () => {
    it('shows a vendor only its own payouts, without the offered CTC, the client or the staff', async () => {
      const mine = await vendor('portal mine');
      const theirs = await vendor('portal theirs');
      const a = await placement(mine, { ctc: 60_000_000 });
      const b = await placement(theirs, { ctc: 60_000_000 });
      await move(c.boss, a.submissionId, 'JOINED').expect(200);
      await move(c.boss, b.submissionId, 'JOINED').expect(200);
      const cookie = await vendorCookie(mine);

      const res = await get(cookie, '/vendor-portal/payouts');
      expect(res.status, JSON.stringify(res.body)).toBe(200);
      expect(res.body.items).toHaveLength(1);
      expect(res.body.items[0]).toEqual({
        id: expect.any(String),
        code: expect.any(Number),
        candidateName: a.name,
        joiningDate: '2026-11-03',
        kind: 'PERCENT_OF_CTC',
        basisPoints: 833,
        flatPaise: null,
        amountPaise: 4_998_000,
        adjustmentPaise: 0,
        paidPaise: 0,
        dueOn: '2026-12-03',
        replacementEndsOn: null,
        joiningStatus: 'ACTIVE',
        status: 'DUE',
        paidOn: null,
        method: null,
        reference: null,
        tdsPaise: null,
        vendorInvoiceNo: null,
        liability: null,
        onHold: false,
        agreementVersion: null,
        hasAgreementPdf: false,
      });
      expect(res.body.totals).toEqual({
        dueCount: 1,
        duePaise: 4_998_000,
        paidCount: 0,
        paidPaise: 0,
        nextDueOn: '2026-12-03',
      });
      expect(JSON.stringify(res.body)).not.toContain(b.name);
      expect(JSON.stringify(res.body)).not.toContain('ctcPaise');
      expect(JSON.stringify(res.body)).not.toContain('Textiles');

      // The one who reads staff routes cannot read the portal, nor the portal the staff ones.
      expect((await get(c.boss, '/vendor-portal/payouts')).status).toBe(401);
      expect((await get(cookie, '/vendor-payouts')).status).toBe(401);
      expect((await http().get('/api/v1/vendor-portal/payouts')).status).toBe(
        401,
      );
    });

    it('answers an empty page and zero totals for a vendor with no payout', async () => {
      const cookie = await vendorCookie(await vendor('portal empty'));
      const res = await get(cookie, '/vendor-portal/payouts').expect(200);
      expect(res.body).toMatchObject({
        items: [],
        total: 0,
        totals: {
          dueCount: 0,
          duePaise: 0,
          paidCount: 0,
          paidPaise: 0,
          nextDueOn: null,
        },
      });
    });
  });

  describe('the joining carries the offered CTC', () => {
    it('takes it when scheduled and refuses a bad value (400)', async () => {
      const vendorId = await vendor('ctc');
      const p = await placement(vendorId, { ctc: 48_000_000 });
      const read = await get(c.manager, `/joinings/${p.joiningId}`).expect(200);
      expect(read.body.annualCtcPaise).toBe(48_000_000);

      for (const annualCtcPaise of [0, -5, 1.5, 2_147_483_648]) {
        const res = await patch(c.manager, `/joinings/${p.joiningId}`, {
          joiningDate: '2026-11-10',
          annualCtcPaise,
        });
        expect(res.status, String(annualCtcPaise)).toBe(400);
      }
      const same = await patch(c.manager, `/joinings/${p.joiningId}`, {
        joiningDate: '2026-11-03',
        annualCtcPaise: 48_000_000,
      });
      expect(same.status).toBe(400);
    });
  });

  describe('paying a payout (T-514)', () => {
    const today = indiaDay(new Date());
    /** A joined vendor candidate, joined 40 days ago, whose payout is 8.33% of Rs 6,00,000. */
    async function joinedPayout(label: string, ownerId = manager.id) {
      const vendorId = await vendor(label, PERCENT, ownerId);
      const p = await placement(vendorId, {
        ctc: 60_000_000,
        joiningDate: addDays(today, -40),
      });
      await move(c.boss, p.submissionId, 'JOINED').expect(200);
      const [row] = await payoutsOf(p.joiningId);
      return { vendorId, ...p, payoutId: row!.id };
    }
    // A payout is paid only once approved (T-850): the helper approves it first.
    const pay = (cookie: string, id: string, body: object = {}) =>
      payAfterApproval(prisma, boss.id, (c, i, b) =>
        post(c, `/vendor-payouts/${i}/pay`, {
          paidOn: today,
          method: 'BANK_TRANSFER',
          ...b,
        }),
      )(cookie, id, body);
    const reverse = (cookie: string, id: string, reason?: string) =>
      post(cookie, `/vendor-payouts/${id}/reverse`, { reason });
    const eventsOf = async (payoutId: string) =>
      (
        await prisma.vendorPayoutEvent.findMany({
          where: { payoutId },
          orderBy: [{ createdAt: 'asc' }, { seq: 'asc' }],
        })
      ).map((e) => [e.kind, e.fromStatus, e.toStatus, e.note]);
    const owed = async (vendorId: string) => {
      const res = await get(c.boss, `/vendors/${vendorId}`).expect(200);
      return {
        due: res.body.payoutDuePaise as number,
        paid: res.body.payoutPaidPaise as number,
      };
    };

    it('refuses to pay a vendor that is not approved, in every review stage, and pays once it is (T-846, D-295)', async () => {
      const p = await joinedPayout('not approved');
      for (const status of [
        'PENDING_REVIEW',
        'IN_VERIFICATION',
        'REJECTED',
      ] as const) {
        await prisma.vendor.update({
          where: { id: p.vendorId },
          data: { verificationStatus: status },
        });
        const res = await pay(c.accounts, p.payoutId);
        expect(res.status, status).toBe(409);
        expect(res.body.message).toBe('This vendor has not been approved yet.');
        // A part payment is a payment too.
        expect(
          (await pay(c.accounts, p.payoutId, { amountPaise: 1000 })).status,
        ).toBe(409);
      }
      expect((await payoutsOf(p.joiningId))[0]?.status).toBe('DUE');
      await prisma.vendor.update({
        where: { id: p.vendorId },
        data: { verificationStatus: 'APPROVED' },
      });
      await pay(c.accounts, p.payoutId).expect(200);
    });

    it('marks a payout paid, which takes it off what is owed to the vendor, and logs who paid', async () => {
      const p = await joinedPayout('pays');
      expect(await owed(p.vendorId)).toEqual({ due: 4_998_000, paid: 0 });

      const res = await pay(c.accounts, p.payoutId, {
        reference: ' UTR 0001 ',
        tdsPaise: 499_800,
        vendorInvoiceNo: 'AG/26/14',
      });
      expect(res.status, JSON.stringify(res.body)).toBe(200);
      expect(res.body).toMatchObject({
        id: p.payoutId,
        status: 'PAID',
        amountPaise: 4_998_000,
        paidOn: today,
        method: 'BANK_TRANSFER',
        reference: 'UTR 0001',
        tdsPaise: 499_800,
        vendorInvoiceNo: 'AG/26/14',
        paidBy: { id: accounts.id },
      });

      // The acceptance check: a payout against a vendor submission reduces what is owed.
      expect(await owed(p.vendorId)).toEqual({ due: 0, paid: 4_998_000 });
      const read = await list(c.boss, `&vendorId=${p.vendorId}`);
      expect(read.totals).toMatchObject({
        dueCount: 0,
        duePaise: 0,
        paidCount: 1,
        paidPaise: 4_998_000,
        nextDueOn: null,
      });
      expect(await eventsOf(p.payoutId)).toEqual([
        ['CREATED', null, 'DUE', null],
        ['PAID', 'DUE', 'PAID', null],
      ]);
      const [paidEvent] = await prisma.vendorPayoutEvent.findMany({
        where: { payoutId: p.payoutId, kind: 'PAID' },
      });
      expect(paidEvent?.byId).toBe(accounts.id);

      const again = await pay(c.boss, p.payoutId);
      expect(again.status).toBe(409);
      expect(again.body.message).toBe('This payout is already paid.');
    });

    it('settles one payout once when two people pay it at the same moment', async () => {
      const p = await joinedPayout('race');
      const results = await Promise.all([
        pay(c.accounts, p.payoutId),
        pay(c.boss, p.payoutId),
      ]);
      expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
      expect(
        (await eventsOf(p.payoutId)).filter(([kind]) => kind === 'PAID'),
      ).toHaveLength(1);
    });

    it('refuses a bad payment with a sentence, and a cancelled payout with 409', async () => {
      const p = await joinedPayout('refuses');
      const bad = [
        [
          { paidOn: addDays(today, 1) },
          "The date paid can't be in the future.",
        ],
        [
          { paidOn: addDays(today, -41) },
          "The date paid can't be before the joining date",
        ],
        [
          { tdsPaise: 4_998_001 },
          "The TDS can't be more than the payment of ₹49,980.",
        ],
      ] as const;
      for (const [body, sentence] of bad) {
        const res = await pay(c.accounts, p.payoutId, body);
        expect(res.status, JSON.stringify(body)).toBe(400);
        expect(res.body.message).toContain(sentence);
      }
      for (const body of [
        { method: 'BARTER' },
        { paidOn: '2026-02-31' },
        { tdsPaise: -1 },
        { tdsPaise: 1.5 },
        { paidById: boss.id },
      ]) {
        const res = await pay(c.accounts, p.payoutId, body);
        expect(res.status, JSON.stringify(body)).toBe(400);
      }
      expect(
        (
          await post(c.accounts, `/vendor-payouts/${p.payoutId}/pay`, {
            paidOn: today,
          })
        ).status,
      ).toBe(400);
      expect((await pay(c.accounts, randomUUID())).status).toBe(404);
      expect((await pay(c.accounts, 'not-a-uuid')).status).toBe(400);
      // Nothing above changed the payout.
      expect((await payoutsOf(p.joiningId))[0]?.status).toBe('DUE');

      await move(c.boss, p.submissionId, 'SELECTED').expect(200);
      const cancelled = await pay(c.accounts, p.payoutId);
      expect(cancelled.status).toBe(409);
      expect(cancelled.body.message).toBe(
        "This payout is cancelled, so it can't be paid.",
      );
    });

    it('reverses a payment with a reason: the payout is owed again and can be paid again', async () => {
      const p = await joinedPayout('reverses');
      await pay(c.boss, p.payoutId, { tdsPaise: 1000 }).expect(200);

      expect((await reverse(c.accounts, p.payoutId)).status).toBe(400);
      expect((await reverse(c.accounts, p.payoutId, '   ')).status).toBe(400);
      const res = await reverse(
        c.accounts,
        p.payoutId,
        ' Paid to the wrong account. ',
      );
      expect(res.status, JSON.stringify(res.body)).toBe(200);
      expect(res.body).toMatchObject({
        status: 'DUE',
        paidOn: null,
        method: null,
        reference: null,
        tdsPaise: null,
        vendorInvoiceNo: null,
        paidBy: null,
      });
      expect(await owed(p.vendorId)).toEqual({ due: 4_998_000, paid: 0 });
      expect(await eventsOf(p.payoutId)).toEqual([
        ['CREATED', null, 'DUE', null],
        ['PAID', 'DUE', 'PAID', null],
        ['REVERSED', 'PAID', 'DUE', 'Paid to the wrong account.'],
        [
          'APPROVAL_REVOKED',
          'DUE',
          'DUE',
          'The payment was reversed, so its approval is used up.',
        ],
      ]);

      const twice = await reverse(c.accounts, p.payoutId, 'Again.');
      expect(twice.status).toBe(409);
      expect(twice.body.message).toBe(
        'This payout is not paid, so there is no payment to reverse.',
      );
      await pay(c.accounts, p.payoutId).expect(200);
      expect(await owed(p.vendorId)).toEqual({ due: 0, paid: 4_998_000 });
    });

    it('cancels instead of owing when the payment is reversed after the candidate left Joined', async () => {
      const p = await joinedPayout('left then reversed');
      await pay(c.accounts, p.payoutId).expect(200);
      await move(c.boss, p.submissionId, 'SELECTED').expect(200);
      expect((await payoutsOf(p.joiningId))[0]?.status).toBe('PAID');

      const res = await reverse(c.accounts, p.payoutId, 'The vendor refunded.');
      expect(res.status, JSON.stringify(res.body)).toBe(200);
      expect(res.body).toMatchObject({
        status: 'CANCELLED',
        cancelledReason: 'The candidate was moved out of Joined.',
        paidOn: null,
      });
      expect(await owed(p.vendorId)).toEqual({ due: 0, paid: 0 });
      expect(await eventsOf(p.payoutId)).toEqual([
        ['CREATED', null, 'DUE', null],
        ['PAID', 'DUE', 'PAID', null],
        ['REVERSED', 'PAID', 'DUE', 'The vendor refunded.'],
        [
          'APPROVAL_REVOKED',
          'DUE',
          'DUE',
          'The payment was reversed, so its approval is used up.',
        ],
        [
          'CANCELLED',
          'DUE',
          'CANCELLED',
          'The candidate was moved out of Joined.',
        ],
      ]);
      // Back at Joined, the joining gets a fresh payout.
      await move(c.boss, p.submissionId, 'JOINED').expect(200);
      expect((await payoutsOf(p.joiningId)).map((r) => r.status)).toEqual([
        'CANCELLED',
        'DUE',
      ]);
    });

    it('lets only the Owner and Accounts pay and reverse', async () => {
      const p = await joinedPayout('write roles');
      for (const cookie of [c.manager, c.other, c.tl, c.rec]) {
        expect((await pay(cookie, p.payoutId)).status).toBe(403);
        expect((await reverse(cookie, p.payoutId, 'No.')).status).toBe(403);
      }
      expect(
        (
          await http()
            .post(`/api/v1/vendor-payouts/${p.payoutId}/pay`)
            .set('X-Requested-With', 'fetch')
            .send({ paidOn: today, method: 'UPI' })
        ).status,
      ).toBe(401);
      // A write without the X-Requested-With header is refused before anything else.
      expect(
        (
          await http()
            .post(`/api/v1/vendor-payouts/${p.payoutId}/pay`)
            .set('Cookie', c.accounts)
            .send({ paidOn: today, method: 'UPI' })
        ).status,
      ).toBe(403);
      expect((await payoutsOf(p.joiningId))[0]?.status).toBe('DUE');
    });

    it('shows the client invoice that billed the placement, with its standing, to those who may read it', async () => {
      const mine = await joinedPayout('invoice mine');
      const theirs = await joinedPayout('invoice theirs', other.id);
      const invoiceDate = addDays(today, -20);
      const invoice = await prisma.invoice.create({
        data: {
          agencyId,
          ...invoiceNumbering(invoiceDate),
          clientId,
          clientName: `Deepa ${run} Textiles`,
          clientGstin: '27BBBBB1111B1Z5',
          companyGstin: '27AAPFU0939F1ZV',
          interState: false,
          invoiceDate: toDbDate(invoiceDate),
          dueDate: toDbDate(addDays(today, -1)),
          subtotalPaise: 1_000_000,
          gstRatePercent: 18,
          cgstPaise: 90_000,
          sgstPaise: 90_000,
          igstPaise: 0,
          totalPaise: 1_180_000,
          settledPaise: 0,
          createdById: boss.id,
          lines: {
            create: [mine, theirs].map((p) => ({
              joiningId: p.joiningId,
              joiningDate: toDbDate(addDays(today, -40)),
              candidateName: 'Deepa',
              requirementTitle: `Telecaller ${run}`,
              feePaise: 500_000,
            })),
          },
        },
        select: { id: true, number: true },
      });
      invoiceIds.push(invoice.id);
      const invoiceOf = async (cookie: string, vendorId: string) =>
        (await list(cookie, `&vendorId=${vendorId}`)).items[0] as Payout & {
          invoice: unknown;
        };

      const expected = {
        id: invoice.id,
        number: invoice.number,
        standing: 'OVERDUE',
      };
      expect((await invoiceOf(c.boss, mine.vendorId)).invoice).toEqual(
        expected,
      );
      expect((await invoiceOf(c.accounts, theirs.vendorId)).invoice).toEqual(
        expected,
      );
      // The client's Manager sees it; another Manager sees their vendor's payout, not the invoice.
      expect((await invoiceOf(c.manager, mine.vendorId)).invoice).toEqual(
        expected,
      );
      expect((await invoiceOf(c.other, theirs.vendorId)).invoice).toBeNull();
      // A placement not billed yet has none.
      const unbilled = await joinedPayout('invoice none');
      expect((await invoiceOf(c.boss, unbilled.vendorId)).invoice).toBeNull();
    });

    it('reports a percent payout released from the amount received, not the owed share of it (T-1729, D-1729)', async () => {
      const p = await joinedPayout('percent release');
      const invoiceDate = addDays(today, -5);
      const invoice = await prisma.invoice.create({
        data: {
          agencyId,
          ...invoiceNumbering(invoiceDate),
          clientId,
          clientName: `Deepa ${run} Textiles`,
          clientGstin: '27BBBBB1111B1Z5',
          companyGstin: '27AAPFU0939F1ZV',
          interState: false,
          invoiceDate: toDbDate(invoiceDate),
          dueDate: toDbDate(addDays(today, 25)),
          subtotalPaise: 1_000_000,
          gstRatePercent: 18,
          cgstPaise: 90_000,
          sgstPaise: 90_000,
          igstPaise: 0,
          totalPaise: 1_180_000,
          // Half of the invoice is collected.
          settledPaise: 590_000,
          createdById: boss.id,
          lines: {
            create: {
              joiningId: p.joiningId,
              joiningDate: toDbDate(addDays(today, -40)),
              candidateName: 'Deepa',
              requirementTitle: `Telecaller ${run}`,
              feePaise: 1_000_000,
            },
          },
        },
        select: { id: true },
      });
      invoiceIds.push(invoice.id);
      const row = (await list(c.boss, `&vendorId=${p.vendorId}`))
        .items[0] as Payout & { releasedPaise: number };
      // 8.33% of the Rs 5,900 received = Rs 491.47; a half share of the Rs 49,980 owed would be Rs 24,990.
      expect(row.releasedPaise).toBe(49_147);
    });

    describe('cancelling a due payout by hand (T-765)', () => {
      const cancel = (cookie: string, id: string, body: object) =>
        post(cookie, `/vendor-payouts/${id}/cancel`, body);

      it('cancels a due payout with a reason: it is no longer owed, keeps the reason and is logged', async () => {
        const p = await joinedPayout('cancels');
        expect(await owed(p.vendorId)).toEqual({ due: 4_998_000, paid: 0 });

        const res = await cancel(c.accounts, p.payoutId, {
          reason: ' Deepa left in the first week. ',
        });
        expect(res.status, JSON.stringify(res.body)).toBe(200);
        expect(res.body).toMatchObject({
          id: p.payoutId,
          status: 'CANCELLED',
          cancelledReason: 'Deepa left in the first week.',
          paidOn: null,
          paidBy: null,
        });
        // The acceptance check: no longer owed, and the candidate is still at Joined.
        expect(await owed(p.vendorId)).toEqual({ due: 0, paid: 0 });
        const read = await list(c.boss, `&vendorId=${p.vendorId}`);
        expect(read.totals).toMatchObject({ dueCount: 0, duePaise: 0 });
        expect(read.items[0]).toMatchObject({
          status: 'CANCELLED',
          cancelledReason: 'Deepa left in the first week.',
        });
        expect(
          (
            await prisma.submission.findUniqueOrThrow({
              where: { id: p.submissionId },
            })
          ).stage,
        ).toBe('JOINED');
        expect(await eventsOf(p.payoutId)).toEqual([
          ['CREATED', null, 'DUE', null],
          ['CANCELLED', 'DUE', 'CANCELLED', 'Deepa left in the first week.'],
        ]);
        const [event] = await prisma.vendorPayoutEvent.findMany({
          where: { payoutId: p.payoutId, kind: 'CANCELLED' },
        });
        expect(event?.byId).toBe(accounts.id);

        const twice = await cancel(c.boss, p.payoutId, { reason: 'Again.' });
        expect(twice.status).toBe(409);
        expect(twice.body.message).toBe('This payout is already cancelled.');
        expect((await pay(c.accounts, p.payoutId)).status).toBe(409);
      });

      it('lets the Owner cancel too, and refuses a missing reason or an unknown payout', async () => {
        const p = await joinedPayout('cancel refusals');
        for (const body of [
          {},
          { reason: '   ' },
          { reason: 'x'.repeat(501) },
          { reason: 'Left.', status: 'DUE' },
        ]) {
          const res = await cancel(c.boss, p.payoutId, body);
          expect(res.status, JSON.stringify(body)).toBe(400);
        }
        const blank = await cancel(c.boss, p.payoutId, { reason: '' });
        expect(blank.body.fields.reason).toContain(
          'Give a reason for cancelling.',
        );
        expect(
          (await cancel(c.boss, randomUUID(), { reason: 'Left.' })).status,
        ).toBe(404);
        expect(
          (await cancel(c.boss, 'not-a-uuid', { reason: 'Left.' })).status,
        ).toBe(400);
        expect((await payoutsOf(p.joiningId))[0]?.status).toBe('DUE');

        const res = await cancel(c.boss, p.payoutId, { reason: 'Left.' });
        expect(res.status, JSON.stringify(res.body)).toBe(200);
        const [event] = await prisma.vendorPayoutEvent.findMany({
          where: { payoutId: p.payoutId, kind: 'CANCELLED' },
        });
        expect(event?.byId).toBe(boss.id);
      });

      it('refuses a paid payout (409): it stays paid', async () => {
        const p = await joinedPayout('cancel paid');
        await pay(c.accounts, p.payoutId).expect(200);
        const res = await cancel(c.accounts, p.payoutId, { reason: 'Left.' });
        expect(res.status).toBe(409);
        expect(res.body.message).toBe(
          "This payout has a payment, so it can't be cancelled. Reverse the payments first.",
        );
        expect(await owed(p.vendorId)).toEqual({ due: 0, paid: 4_998_000 });
        expect(
          (await eventsOf(p.payoutId)).filter(([k]) => k === 'CANCELLED'),
        ).toHaveLength(0);
      });

      it('lets only the Owner and Accounts cancel', async () => {
        const p = await joinedPayout('cancel roles');
        for (const cookie of [c.manager, c.other, c.tl, c.rec]) {
          expect(
            (await cancel(cookie, p.payoutId, { reason: 'No.' })).status,
          ).toBe(403);
        }
        expect(
          (
            await http()
              .post(`/api/v1/vendor-payouts/${p.payoutId}/cancel`)
              .set('X-Requested-With', 'fetch')
              .send({ reason: 'No.' })
          ).status,
        ).toBe(401);
        expect(
          (
            await http()
              .post(`/api/v1/vendor-payouts/${p.payoutId}/cancel`)
              .set('Cookie', c.accounts)
              .send({ reason: 'No.' })
          ).status,
        ).toBe(403);
        expect((await payoutsOf(p.joiningId))[0]?.status).toBe('DUE');
      });

      it('settles a cancel and a payment at the same moment once: one wins, the other is a 409', async () => {
        const p = await joinedPayout('cancel race pay');
        const [paid, cancelled] = await Promise.all([
          pay(c.boss, p.payoutId),
          cancel(c.accounts, p.payoutId, { reason: 'Left.' }),
        ]);
        expect([paid.status, cancelled.status].sort()).toEqual([200, 409]);
        const [row] = await payoutsOf(p.joiningId);
        expect(row?.status).toBe(paid.status === 200 ? 'PAID' : 'CANCELLED');
        expect(
          (await eventsOf(p.payoutId)).filter(
            ([k]) => k === 'PAID' || k === 'CANCELLED',
          ),
        ).toHaveLength(1);
      });

      it('cancels once when two people cancel at the same moment', async () => {
        const p = await joinedPayout('cancel race cancel');
        const results = await Promise.all([
          cancel(c.boss, p.payoutId, { reason: 'Left.' }),
          cancel(c.accounts, p.payoutId, { reason: 'Left too.' }),
        ]);
        expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
        expect(
          (await eventsOf(p.payoutId)).filter(([k]) => k === 'CANCELLED'),
        ).toHaveLength(1);
      });
    });
  });

  describe('a moved joining date (T-764)', () => {
    const moveJoining = (joiningId: string, joiningDate: string, extra = {}) =>
      patch(c.manager, `/joinings/${joiningId}`, { joiningDate, ...extra });
    const dueMovedOf = (payoutId: string) =>
      prisma.vendorPayoutEvent.findMany({
        where: { payoutId, kind: 'DUE_MOVED' },
        orderBy: [{ createdAt: 'asc' }, { seq: 'asc' }],
      });

    it('moves the due day of a due payout by the days it was raised under, and logs it', async () => {
      const vendorId = await vendor('moves');
      const p = await placement(vendorId, { ctc: 60_000_000 });
      await move(c.boss, p.submissionId, 'JOINED').expect(200);
      const [raised] = await payoutsOf(p.joiningId);
      expect(raised?.dueOn.toISOString().slice(0, 10)).toBe('2026-12-03');
      // A later edit of the vendor's days does not change what the payout was raised under.
      await patch(c.manager, `/vendors/${vendorId}`, {
        payoutDays: 60,
      }).expect(200);

      await moveJoining(p.joiningId, '2026-11-10').expect(200);
      let read = await list(c.boss, `&vendorId=${vendorId}`);
      expect(read.items[0]).toMatchObject({
        joiningDate: '2026-11-10',
        dueOn: '2026-12-10',
        status: 'DUE',
        amountPaise: 4_998_000,
      });
      expect(read.totals.nextDueOn).toBe('2026-12-10');

      // Earlier, across a month end: still 30 days after joining.
      await moveJoining(p.joiningId, '2026-10-31').expect(200);
      read = await list(c.boss, `&vendorId=${vendorId}`);
      expect(read.items[0]?.dueOn).toBe('2026-11-30');

      const events = await dueMovedOf(raised!.id);
      expect(
        events.map((e) => [e.fromStatus, e.toStatus, e.byId, e.note]),
      ).toEqual([
        [
          'DUE',
          'DUE',
          manager.id,
          'The joining date moved, so the due day moved from 3 Dec 2026 to 10 Dec 2026.',
        ],
        [
          'DUE',
          'DUE',
          manager.id,
          'The joining date moved, so the due day moved from 10 Dec 2026 to 30 Nov 2026.',
        ],
      ]);
      // The joining's own log has the scheduling and the same two moves.
      expect(
        await prisma.joiningChange.count({ where: { joiningId: p.joiningId } }),
      ).toBe(3);
    });

    it('leaves a paid payout and a cancelled one where they were, and a CTC-only edit moves nothing', async () => {
      const vendorId = await vendor('moves not');
      const today = indiaDay(new Date());
      const paid = await placement(vendorId, {
        ctc: 60_000_000,
        joiningDate: addDays(today, -40),
      });
      await move(c.boss, paid.submissionId, 'JOINED').expect(200);
      const [paidRow] = await payoutsOf(paid.joiningId);
      await payAfterApproval(prisma, boss.id, (cookie, id, body) =>
        post(cookie, `/vendor-payouts/${id}/pay`, body),
      )(c.accounts, paidRow!.id, { paidOn: today, method: 'UPI' }).expect(200);
      await moveJoining(paid.joiningId, addDays(today, -30)).expect(200);
      const [paidAfter] = await payoutsOf(paid.joiningId);
      expect(paidAfter?.dueOn).toEqual(paidRow?.dueOn);
      expect(await dueMovedOf(paidRow!.id)).toHaveLength(0);

      const gone = await placement(vendorId, { ctc: 60_000_000 });
      await move(c.boss, gone.submissionId, 'JOINED').expect(200);
      await move(c.boss, gone.submissionId, 'SELECTED').expect(200);
      const [cancelled] = await payoutsOf(gone.joiningId);
      await moveJoining(gone.joiningId, '2026-11-20').expect(200);
      expect((await payoutsOf(gone.joiningId))[0]?.dueOn).toEqual(
        cancelled?.dueOn,
      );

      const due = await placement(vendorId, { ctc: 60_000_000 });
      await move(c.boss, due.submissionId, 'JOINED').expect(200);
      const [dueRow] = await payoutsOf(due.joiningId);
      await moveJoining(due.joiningId, '2026-11-03', {
        annualCtcPaise: 70_000_000,
      }).expect(200);
      expect((await payoutsOf(due.joiningId))[0]).toMatchObject({
        dueOn: dueRow?.dueOn,
        ctcPaise: 60_000_000,
      });
      expect(await dueMovedOf(dueRow!.id)).toHaveLength(0);
    });
  });
});
