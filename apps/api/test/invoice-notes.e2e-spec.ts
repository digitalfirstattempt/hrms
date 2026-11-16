import { BOOTSTRAP_AGENCY_ID } from './../src/common/agency.js';
import { randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { ROLES } from '@fa/shared';
import request from 'supertest';
import { addDays, indiaDay, toDbDate } from './../src/common/date-only.js';
import { gstSplit } from './../src/invoices/gst.js';
import { PrismaService } from './../src/prisma/prisma.service.js';
import { invoiceNumbering } from './invoice-fixture.js';
import {
  type TestUser,
  bootApp,
  createDeepa,
  sessionFor,
  userIds,
} from './helpers.js';

type Note = {
  id: string;
  number: string;
  kind: string;
  reason: string;
  invoiceId: string;
  invoiceNumber: string;
  clientName: string;
  noteDate: string;
  subtotalPaise: number;
  cgstPaise: number;
  sgstPaise: number;
  igstPaise: number;
  totalPaise: number;
  outstandingPaise: number;
  createdBy: { id: string };
};
type List = {
  items: Note[];
  total: number;
  creditCount: number;
  creditPaise: number;
  debitCount: number;
  debitPaise: number;
};

// T-858 (F-125, D-285 to D-287): credit and debit notes against issued invoices.
describe('Credit and debit notes (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  const clientIds: string[] = [];
  const invoiceIds: string[] = [];
  const today = indiaDay(new Date());

  let boss: TestUser;
  let manager: TestUser;
  let otherManager: TestUser;
  let accounts: TestUser;
  let tl: TestUser;
  let recruiter: TestUser;
  let cookies: Record<
    'boss' | 'manager' | 'otherManager' | 'accounts' | 'tl' | 'recruiter',
    string
  >;
  let own: { id: string; name: string };
  let other: { id: string; name: string };

  const api = (cookie: string) => ({
    get: (path: string) =>
      request(app.getHttpServer())
        .get(`/api/v1/invoice-notes${path}`)
        .set('Cookie', cookie),
    post: (path: string, body: object = {}) =>
      request(app.getHttpServer())
        .post(`/api/v1/invoice-notes${path}`)
        .set('Cookie', cookie)
        .set('X-Requested-With', 'fetch')
        .send(body),
  });

  async function client(managerId: string) {
    const row = await prisma.client.create({
      data: {
        approvalStatus: 'APPROVED',
        agencyId: BOOTSTRAP_AGENCY_ID,
        name: `Deepa Traders ${randomUUID().slice(0, 8)}`,
        managerId,
        createdById: boss.id,
      },
      select: { id: true, name: true },
    });
    clientIds.push(row.id);
    return row;
  }

  /** An invoice of `subtotal` plus 18% GST within the state (118,000 paise per 100,000). */
  async function invoice(
    owner: { id: string; name: string },
    subtotal = 100_000,
    settled = 0,
    status: 'ISSUED' | 'VOID' = 'ISSUED',
  ) {
    const gst = gstSplit(subtotal, 18, false);
    const row = await prisma.invoice.create({
      data: {
        agencyId: BOOTSTRAP_AGENCY_ID,
        ...invoiceNumbering(addDays(today, -40)),
        clientId: owner.id,
        clientName: owner.name,
        clientGstin: '27BBBBB1111B1Z5',
        companyGstin: '27AAPFU0939F1ZV',
        interState: false,
        invoiceDate: toDbDate(addDays(today, -40)),
        dueDate: toDbDate(addDays(today, -10)),
        subtotalPaise: subtotal,
        gstRatePercent: 18,
        cgstPaise: gst.cgstPaise,
        sgstPaise: gst.sgstPaise,
        igstPaise: gst.igstPaise,
        totalPaise: gst.totalPaise,
        settledPaise: settled,
        status,
        createdById: boss.id,
      },
      select: { id: true },
    });
    invoiceIds.push(row.id);
    return row.id;
  }

  const settledOf = async (id: string) =>
    (await prisma.invoice.findUniqueOrThrow({ where: { id } })).settledPaise;

  const offsetOf = async (id: string) =>
    (await prisma.invoice.findUniqueOrThrow({ where: { id } })).offsetPaise;

  const raise = (
    cookie: string,
    invoiceId: string,
    body: {
      kind?: string;
      reason?: string;
      amountPaise?: number;
      excessMode?: string;
      description?: string;
    } = {},
  ) =>
    api(cookie).post('', {
      invoiceId,
      kind: 'CREDIT',
      reason: 'CORRECTION',
      description: 'Fee billed above the agreed rate.',
      ...body,
    });

  beforeAll(async () => {
    ({ app, prisma } = await bootApp());
    boss = await createDeepa('BOSS');
    manager = await createDeepa('MANAGER', boss.id);
    otherManager = await createDeepa('MANAGER', boss.id);
    accounts = await createDeepa('ACCOUNTS', manager.id);
    tl = await createDeepa('TL', manager.id);
    recruiter = await createDeepa('RECRUITER', tl.id);
    cookies = {
      boss: await sessionFor(boss),
      manager: await sessionFor(manager),
      otherManager: await sessionFor(otherManager),
      accounts: await sessionFor(accounts),
      tl: await sessionFor(tl),
      recruiter: await sessionFor(recruiter),
    };
    own = await client(manager.id);
    other = await client(otherManager.id);
  });

  afterAll(async () => {
    await prisma.invoiceNotePaidChange.deleteMany({
      where: { note: { invoiceId: { in: invoiceIds } } },
    });
    await prisma.invoiceNote.deleteMany({
      where: { invoiceId: { in: invoiceIds } },
    });
    await prisma.invoice.deleteMany({ where: { id: { in: invoiceIds } } });
    await prisma.client.deleteMany({ where: { id: { in: clientIds } } });
    for (const role of [...ROLES].reverse()) {
      await prisma.user.deleteMany({
        where: { id: { in: userIds }, role, reportsToId: { not: null } },
      });
    }
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await app.close();
  });

  describe('credit notes', () => {
    it('Accounts raises a correction: tax at the invoice rate, the invoice owes less', async () => {
      const id = await invoice(own, 100_000, 20_000);
      const res = await raise(cookies.accounts, id, { amountPaise: 50_000 });
      expect(res.status).toBe(201);
      const body = res.body as Note;
      expect(body).toMatchObject({
        kind: 'CREDIT',
        reason: 'CORRECTION',
        invoiceId: id,
        noteDate: today,
        subtotalPaise: 50_000,
        cgstPaise: 4_500,
        sgstPaise: 4_500,
        igstPaise: 0,
        totalPaise: 59_000,
        outstandingPaise: 118_000 - 20_000 - 59_000,
        createdBy: { id: accounts.id },
      });
      expect(body.number).toMatch(/^CN\/\d{2}-\d{2}\/\d{4,}$/);
      expect(await settledOf(id)).toBe(79_000);
      // Only the credit counts as an offset, not the cash that was paid (T-1212).
      expect(await offsetOf(id)).toBe(59_000);
    });

    it('numbers credit notes one after another, apart from debit notes', async () => {
      const id = await invoice(own);
      const first = (await raise(cookies.boss, id, { amountPaise: 1_000 }))
        .body as Note;
      const second = (await raise(cookies.boss, id, { amountPaise: 1_000 }))
        .body as Note;
      const debit = (
        await raise(cookies.boss, id, { kind: 'DEBIT', amountPaise: 1_000 })
      ).body as Note;
      const seq = (n: Note) => Number(n.number.split('/')[2]);
      expect(seq(second)).toBe(seq(first) + 1);
      expect(debit.number).toMatch(/^DN\//);
    });

    it('asks what to do with a credit above what the invoice owes, tax included', async () => {
      const id = await invoice(own, 100_000, 100_000);
      const res = await raise(cookies.boss, id, { amountPaise: 50_000 });
      expect(res.status).toBe(400);
      expect((res.body as { message: string }).message).toMatch(
        /hold it as client credit or refund it/,
      );
      expect(await settledOf(id)).toBe(100_000);
    });

    it('holds the excess of a credit on an invoice paid in full (T-9860, D-981)', async () => {
      const id = await invoice(own, 100_000, 118_000);
      const res = await raise(cookies.boss, id, {
        amountPaise: 50_000,
        excessMode: 'HELD',
      });
      expect(res.status).toBe(201);
      expect(res.body).toMatchObject({
        totalPaise: 59_000,
        excessPaise: 59_000,
        excessMode: 'HELD',
        outstandingPaise: 0,
      });
      expect(await settledOf(id)).toBe(118_000);
      const list = (await api(cookies.boss).get(`?invoiceId=${id}`))
        .body as List & { heldCreditPaise: number };
      expect(list.heldCreditPaise).toBe(59_000);
    });

    it('splits a credit between what is owed and a refund', async () => {
      const id = await invoice(own, 100_000, 100_000);
      const res = await raise(cookies.boss, id, {
        amountPaise: 50_000,
        excessMode: 'REFUNDED',
      });
      expect(res.status).toBe(201);
      expect(res.body).toMatchObject({
        totalPaise: 59_000,
        excessPaise: 41_000,
        excessMode: 'REFUNDED',
      });
      expect(await settledOf(id)).toBe(118_000);
    });

    it('refuses a mode when the credit fits, and credits past the invoice total', async () => {
      const id = await invoice(own);
      const fits = await raise(cookies.boss, id, {
        amountPaise: 1_000,
        excessMode: 'HELD',
      });
      expect(fits.status).toBe(400);
      const paid = await invoice(own, 100_000, 118_000);
      expect(
        (
          await raise(cookies.boss, paid, {
            amountPaise: 100_000,
            excessMode: 'HELD',
          })
        ).status,
      ).toBe(201);
      const again = await raise(cookies.boss, paid, {
        amountPaise: 100,
        excessMode: 'HELD',
      });
      expect(again.status).toBe(400);
      expect((again.body as { message: string }).message).toMatch(
        /not credited yet/,
      );
    });

    it('refuses a cancellation of an invoice paid in full and any credit on a void one', async () => {
      const paid = await invoice(own, 100_000, 118_000);
      expect(
        (await raise(cookies.boss, paid, { reason: 'CANCELLATION' })).status,
      ).toBe(409);
      const voided = await invoice(own, 100_000, 0, 'VOID');
      expect(
        (await raise(cookies.boss, voided, { amountPaise: 100 })).status,
      ).toBe(409);
    });

    it('lets one of two racing credits win when both can not fit', async () => {
      const id = await invoice(own);
      const results = await Promise.all([
        raise(cookies.boss, id, { amountPaise: 80_000 }),
        raise(cookies.accounts, id, { amountPaise: 80_000 }),
      ]);
      expect(results.map((r) => r.status).sort()).toEqual([201, 400]);
      expect(await settledOf(id)).toBe(94_400);
    });
  });

  describe('cancellation', () => {
    it('credits the whole invoice and settles it', async () => {
      const id = await invoice(own);
      const res = await raise(cookies.accounts, id, { reason: 'CANCELLATION' });
      expect(res.status).toBe(201);
      expect(res.body).toMatchObject({
        reason: 'CANCELLATION',
        subtotalPaise: 100_000,
        totalPaise: 118_000,
        outstandingPaise: 0,
      });
      expect(await settledOf(id)).toBe(118_000);
    });

    it('takes no amount', async () => {
      const id = await invoice(own);
      const res = await raise(cookies.boss, id, {
        reason: 'CANCELLATION',
        amountPaise: 100,
      });
      expect(res.status).toBe(400);
    });

    it('is refused once something was paid or credited', async () => {
      const id = await invoice(own, 100_000, 1);
      const res = await raise(cookies.boss, id, { reason: 'CANCELLATION' });
      expect(res.status).toBe(409);
      expect(await settledOf(id)).toBe(1);
    });
  });

  describe('replacement', () => {
    it('is a credit note for the amount given', async () => {
      const id = await invoice(own);
      const res = await raise(cookies.boss, id, {
        reason: 'REPLACEMENT',
        amountPaise: 100_000,
      });
      expect(res.status).toBe(201);
      expect(res.body).toMatchObject({
        reason: 'REPLACEMENT',
        totalPaise: 118_000,
      });
      expect(await settledOf(id)).toBe(118_000);
    });
  });

  describe('debit notes', () => {
    it('records the tax and leaves the invoice as it is', async () => {
      const id = await invoice(own, 100_000, 20_000);
      const res = await raise(cookies.boss, id, {
        kind: 'DEBIT',
        amountPaise: 10_000,
      });
      expect(res.status).toBe(201);
      expect(res.body).toMatchObject({ kind: 'DEBIT', totalPaise: 11_800 });
      expect(await settledOf(id)).toBe(20_000);
    });

    it('is unpaid until the client pays, and Owner or Accounts can mark and undo it', async () => {
      const id = await invoice(own);
      const note = (
        await raise(cookies.boss, id, { kind: 'DEBIT', amountPaise: 10_000 })
      ).body as Note & { paidAt: string | null };
      expect(note.paidAt).toBeNull();
      const before = (await api(cookies.boss).get(`?invoiceId=${id}`))
        .body as List & { debitUnpaidCount: number; debitUnpaidPaise: number };
      expect(before).toMatchObject({
        debitUnpaidCount: 1,
        debitUnpaidPaise: 11_800,
      });

      for (const who of ['manager', 'tl', 'recruiter'] as const) {
        expect((await api(cookies[who]).post(`/${note.id}/paid`)).status).toBe(
          403,
        );
      }
      const paid = await api(cookies.accounts).post(`/${note.id}/paid`);
      expect(paid.status).toBe(200);
      expect(paid.body.paidAt).not.toBeNull();
      expect(paid.body.paidBy).toMatchObject({ id: accounts.id });
      expect((await api(cookies.boss).post(`/${note.id}/paid`)).status).toBe(
        409,
      );
      const after = (await api(cookies.boss).get(`?invoiceId=${id}`))
        .body as typeof before;
      expect(after).toMatchObject({ debitUnpaidCount: 0, debitUnpaidPaise: 0 });
      expect(await settledOf(id)).toBe(0);

      const undone = await api(cookies.boss).post(`/${note.id}/unpaid`);
      expect(undone.status).toBe(200);
      expect(undone.body.paidAt).toBeNull();
      expect((await api(cookies.boss).post(`/${note.id}/unpaid`)).status).toBe(
        409,
      );

      await api(cookies.boss).post(`/${note.id}/paid`);
      const trail = await prisma.invoiceNotePaidChange.findMany({
        where: { noteId: note.id },
        orderBy: [{ createdAt: 'asc' }],
        select: { fromPaid: true, toPaid: true, changedById: true },
      });
      expect(trail.map((r) => [r.fromPaid, r.toPaid])).toEqual([
        [false, true],
        [true, false],
        [false, true],
      ]);
      expect(trail[0]?.changedById).toBe(accounts.id);
    });

    it('the database keeps paidAt and paidById together', async () => {
      const id = await invoice(own);
      const note = (
        await raise(cookies.boss, id, { kind: 'DEBIT', amountPaise: 10_000 })
      ).body as Note;
      await expect(
        prisma.invoiceNote.update({
          where: { id: note.id },
          data: { paidAt: new Date() },
        }),
      ).rejects.toThrow();
      await expect(
        prisma.invoiceNote.update({
          where: { id: note.id },
          data: { paidById: accounts.id },
        }),
      ).rejects.toThrow();
    });

    it('is not for a credit note, and an unknown note is 404', async () => {
      const mine = await invoice(own);
      const credit = (
        await raise(cookies.boss, mine, { kind: 'CREDIT', amountPaise: 1_000 })
      ).body as Note;
      expect((await api(cookies.boss).post(`/${credit.id}/paid`)).status).toBe(
        400,
      );
      const theirs = await invoice(other);
      const debit = (
        await raise(cookies.boss, theirs, { kind: 'DEBIT', amountPaise: 1_000 })
      ).body as Note;
      expect(
        (await api(cookies.accounts).post(`/${debit.id}/paid`)).status,
      ).toBe(200);
      // Owner and Accounts reach every invoice, so no role can see a note and
      // be refused; a note nobody can read (here an unknown id) is 404.
      for (const action of ['paid', 'unpaid']) {
        expect(
          (await api(cookies.boss).post(`/${randomUUID()}/${action}`)).status,
        ).toBe(404);
      }
      expect((await api(cookies.boss).post('/not-a-uuid/paid')).status).toBe(
        400,
      );
    });

    it('can only correct', async () => {
      const id = await invoice(own);
      for (const reason of ['REPLACEMENT', 'CANCELLATION']) {
        const res = await raise(cookies.boss, id, { kind: 'DEBIT', reason });
        expect(res.status).toBe(400);
      }
    });

    it('stops the invoice being voided', async () => {
      const id = await invoice(own);
      await raise(cookies.boss, id, { kind: 'DEBIT', amountPaise: 100 });
      const res = await request(app.getHttpServer())
        .post(`/api/v1/invoices/${id}/void`)
        .set('Cookie', cookies.boss)
        .set('X-Requested-With', 'fetch')
        .send({ reason: 'Raised by mistake.' });
      expect(res.status).toBe(409);
    });
  });

  describe('validation', () => {
    it('needs an amount, a description and a valid kind', async () => {
      const id = await invoice(own);
      expect((await raise(cookies.boss, id)).status).toBe(400);
      expect(
        (await raise(cookies.boss, id, { amountPaise: 100, description: '  ' }))
          .status,
      ).toBe(400);
      expect(
        (await raise(cookies.boss, id, { amountPaise: 100, kind: 'REFUND' }))
          .status,
      ).toBe(400);
      expect((await raise(cookies.boss, id, { amountPaise: 0 })).status).toBe(
        400,
      );
    });

    it('needs the X-Requested-With header', async () => {
      const id = await invoice(own);
      const res = await request(app.getHttpServer())
        .post('/api/v1/invoice-notes')
        .set('Cookie', cookies.boss)
        .send({
          invoiceId: id,
          kind: 'CREDIT',
          reason: 'CORRECTION',
          amountPaise: 100,
          description: 'x',
        });
      expect(res.status).toBe(403);
    });

    it('404s on an unknown invoice', async () => {
      const res = await raise(cookies.boss, randomUUID(), { amountPaise: 100 });
      expect(res.status).toBe(404);
    });
  });

  describe('roles and scope', () => {
    it('lets only the Owner and Accounts raise', async () => {
      const id = await invoice(own);
      for (const who of ['manager', 'tl', 'recruiter'] as const) {
        const res = await raise(cookies[who], id, { amountPaise: 100 });
        expect(res.status).toBe(403);
      }
      expect(await settledOf(id)).toBe(0);
    });

    it('lets the Manager read their own clients only; TL and Recruiter read nothing', async () => {
      const mine = await invoice(own);
      const theirs = await invoice(other);
      const a = (await raise(cookies.boss, mine, { amountPaise: 100 }))
        .body as Note;
      const b = (await raise(cookies.boss, theirs, { amountPaise: 100 }))
        .body as Note;

      const seen = async (cookie: string) =>
        ((await api(cookie).get('?pageSize=100')).body as List).items.map(
          (n) => n.id,
        );
      const managerSees = await seen(cookies.manager);
      expect(managerSees).toContain(a.id);
      expect(managerSees).not.toContain(b.id);
      const otherSees = await seen(cookies.otherManager);
      expect(otherSees).toContain(b.id);
      expect(otherSees).not.toContain(a.id);
      const all = await seen(cookies.accounts);
      expect(all).toEqual(expect.arrayContaining([a.id, b.id]));
      expect((await api(cookies.tl).get('')).status).toBe(403);
      expect((await api(cookies.recruiter).get('')).status).toBe(403);
    });
  });

  describe('list', () => {
    it('filters by kind, reason, invoice and search, and totals over the search', async () => {
      const id = await invoice(own);
      const credit = (await raise(cookies.boss, id, { amountPaise: 10_000 }))
        .body as Note;
      await raise(cookies.boss, id, { kind: 'DEBIT', amountPaise: 20_000 });

      const all = (await api(cookies.boss).get(`?invoiceId=${id}`))
        .body as List;
      expect(all.total).toBe(2);
      expect(all).toMatchObject({
        creditCount: 1,
        creditPaise: 11_800,
        debitCount: 1,
        debitPaise: 23_600,
      });

      const credits = (
        await api(cookies.boss).get(`?invoiceId=${id}&kind=CREDIT`)
      ).body as List;
      expect(credits.items.map((n) => n.id)).toEqual([credit.id]);
      expect(credits.debitCount).toBe(1);

      const byNumber = (
        await api(cookies.boss).get(`?q=${encodeURIComponent(credit.number)}`)
      ).body as List;
      expect(byNumber.items.map((n) => n.id)).toContain(credit.id);

      const none = (
        await api(cookies.boss).get(`?invoiceId=${id}&reason=CANCELLATION`)
      ).body as List;
      expect(none.total).toBe(0);
    });

    it('is paginated and rejects a bad filter', async () => {
      const page = (await api(cookies.boss).get('?pageSize=1')).body as List;
      expect(page.items.length).toBeLessThanOrEqual(1);
      expect((await api(cookies.boss).get('?kind=REFUND')).status).toBe(400);
    });
  });
});
