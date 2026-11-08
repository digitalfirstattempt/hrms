import { randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { ROLES } from '@fa/shared';
import request from 'supertest';
import { addDays, indiaDay, toDbDate } from './../src/common/date-only.js';
import { PrismaService } from './../src/prisma/prisma.service.js';
import { invoiceNumbering } from './invoice-fixture.js';
import {
  type TestUser,
  bootApp,
  createDeepa,
  deleteAgencySubscriptions,
  sessionFor,
  userIds,
} from './helpers.js';

type WriteOff = {
  id: string;
  invoiceId: string;
  amountPaise: number;
  outstandingPaise: number;
  status: string;
  decisionNote: string | null;
  requestedBy: { id: string };
  decidedBy: { id: string } | null;
};
type List = {
  items: WriteOff[];
  total: number;
  pendingCount: number;
  pendingPaise: number;
  approvedPaise: number;
};

// T-862 (F-129, D-204 to D-206): write-off requests on invoices, decided by the Owner or the client's Manager.
describe('Write-off approval (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  const clientIds: string[] = [];
  const invoiceIds: string[] = [];
  // A private agency (T-963): the approvers' notices go to the agency's Owners, so in the shared agency a person another
  // spec deletes mid-request broke the notice insert (a foreign-key 409) and the request never existed.
  let agencyId: string;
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
        .get(`/api/v1/write-offs${path}`)
        .set('Cookie', cookie),
    post: (path: string, body: object = {}) =>
      request(app.getHttpServer())
        .post(`/api/v1/write-offs${path}`)
        .set('Cookie', cookie)
        .set('X-Requested-With', 'fetch')
        .send(body),
  });

  async function client(managerId: string) {
    const row = await prisma.client.create({
      data: {
        agencyId,
        name: `Deepa Traders ${randomUUID().slice(0, 8)}`,
        managerId,
        createdById: boss.id,
      },
      select: { id: true, name: true },
    });
    clientIds.push(row.id);
    return row;
  }

  async function invoice(
    owner: { id: string; name: string },
    total = 100_000,
    settled = 0,
    status: 'ISSUED' | 'VOID' = 'ISSUED',
  ) {
    const half = Math.floor(total / 4);
    const row = await prisma.invoice.create({
      data: {
        agencyId,
        ...invoiceNumbering(addDays(today, -40)),
        clientId: owner.id,
        clientName: owner.name,
        clientGstin: '27BBBBB1111B1Z5',
        companyGstin: '27AAPFU0939F1ZV',
        interState: false,
        invoiceDate: toDbDate(addDays(today, -40)),
        dueDate: toDbDate(addDays(today, -10)),
        subtotalPaise: total - 2 * half,
        gstRatePercent: 18,
        cgstPaise: half,
        sgstPaise: half,
        igstPaise: 0,
        totalPaise: total,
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

  const ask = async (
    cookie: string,
    invoiceId: string,
    amountPaise: number,
    reason = 'Client closed down.',
  ) => api(cookie).post('', { invoiceId, amountPaise, reason });

  beforeAll(async () => {
    ({ app, prisma } = await bootApp());
    agencyId = (
      await prisma.agency.create({
        data: { name: `Deepa Write-offs ${randomUUID().slice(0, 8)}` },
      })
    ).id;
    const here = { agencyId };
    boss = await createDeepa('BOSS', null, here);
    manager = await createDeepa('MANAGER', boss.id, here);
    otherManager = await createDeepa('MANAGER', boss.id, here);
    accounts = await createDeepa('ACCOUNTS', manager.id, here);
    tl = await createDeepa('TL', manager.id, here);
    recruiter = await createDeepa('RECRUITER', tl.id, here);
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
    const mine = { invoiceId: { in: invoiceIds } };
    await prisma.notification.deleteMany({
      where: { userId: { in: userIds } },
    });
    await prisma.invoiceWriteOffChange.deleteMany({
      where: { writeOff: mine },
    });
    await prisma.invoiceWriteOff.deleteMany({ where: mine });
    await prisma.invoice.deleteMany({ where: { id: { in: invoiceIds } } });
    await prisma.client.deleteMany({ where: { id: { in: clientIds } } });
    for (const role of [...ROLES].reverse()) {
      await prisma.user.deleteMany({
        where: { id: { in: userIds }, role, reportsToId: { not: null } },
      });
    }
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await deleteAgencySubscriptions(prisma, [agencyId]);
    await prisma.agency.deleteMany({ where: { id: agencyId } });
    await app.close();
  });

  describe('asking', () => {
    it('Accounts asks; the invoice is untouched and the approvers are told', async () => {
      const id = await invoice(own, 100_000, 20_000);
      const res = await ask(cookies.accounts, id, 30_000);
      expect(res.status).toBe(201);
      const body = res.body as WriteOff;
      expect(body).toMatchObject({
        status: 'PENDING',
        amountPaise: 30_000,
        outstandingPaise: 80_000,
        decidedBy: null,
        requestedBy: { id: accounts.id },
      });
      expect(await settledOf(id)).toBe(20_000);
      const told = await prisma.notification.findMany({
        where: { kind: 'WRITE_OFF_ASKED', userId: { in: userIds } },
        select: { userId: true },
      });
      const ids = told.map((n) => n.userId);
      expect(ids).toContain(manager.id);
      expect(ids).toContain(boss.id);
      expect(ids).not.toContain(accounts.id);
      expect(ids).not.toContain(otherManager.id);
      const log = await prisma.invoiceWriteOffChange.findMany({
        where: { writeOffId: body.id },
      });
      expect(log).toHaveLength(1);
      expect(log[0]).toMatchObject({ fromStatus: null, toStatus: 'PENDING' });
    });

    it('only the Owner and Accounts ask (403 for the rest)', async () => {
      const id = await invoice(own);
      for (const role of [
        'manager',
        'otherManager',
        'tl',
        'recruiter',
      ] as const) {
        expect((await ask(cookies[role], id, 1_000)).status).toBe(403);
      }
      expect((await ask(cookies.boss, id, 1_000)).status).toBe(201);
    });

    it('refuses bad input, void, paid and a second pending request', async () => {
      const id = await invoice(own, 50_000, 10_000);
      expect((await ask(cookies.accounts, id, 0)).status).toBe(400);
      expect((await ask(cookies.accounts, id, 40_001)).status).toBe(400);
      expect((await ask(cookies.accounts, id, 1_000, '  ')).status).toBe(400);
      expect(
        (
          await api(cookies.accounts).post('', {
            invoiceId: 'x',
            amountPaise: 1,
            reason: 'r',
          })
        ).status,
      ).toBe(400);
      expect((await ask(cookies.accounts, id, 40_000)).status).toBe(201);
      const dup = await ask(cookies.accounts, id, 1_000);
      expect(dup.status).toBe(409);
      const voided = await invoice(own, 50_000, 0, 'VOID');
      expect((await ask(cookies.accounts, voided, 1_000)).status).toBe(409);
      const paid = await invoice(own, 50_000, 50_000);
      expect((await ask(cookies.accounts, paid, 1_000)).status).toBe(409);
      expect((await ask(cookies.accounts, randomUUID(), 1_000)).status).toBe(
        404,
      );
    });
  });

  describe('deciding', () => {
    it("the client's Manager approves: the invoice is settled by the amount", async () => {
      const id = await invoice(own, 100_000, 20_000);
      const asked = (await ask(cookies.accounts, id, 80_000)).body as WriteOff;
      const res = await api(cookies.manager).post(`/${asked.id}/approve`, {
        note: 'Agreed with the client.',
      });
      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({
        status: 'APPROVED',
        decisionNote: 'Agreed with the client.',
        decidedBy: { id: manager.id },
        outstandingPaise: 0,
      });
      expect(await settledOf(id)).toBe(100_000);
      // The write-off, not the 20000 cash, is the offset (T-1212).
      expect(
        (await prisma.invoice.findUniqueOrThrow({ where: { id } })).offsetPaise,
      ).toBe(80_000);
      const log = await prisma.invoiceWriteOffChange.findMany({
        where: { writeOffId: asked.id },
        orderBy: { createdAt: 'asc' },
      });
      expect(log.map((l) => l.toStatus)).toEqual(['PENDING', 'APPROVED']);
      const notice = await prisma.notification.findFirst({
        where: { kind: 'WRITE_OFF_DECIDED', userId: accounts.id },
      });
      expect(notice?.message).toContain('approved');
      // A second decision, by anyone, is a 409 and changes nothing.
      expect(
        (await api(cookies.boss).post(`/${asked.id}/approve`)).status,
      ).toBe(409);
      expect(
        (await api(cookies.boss).post(`/${asked.id}/reject`, { note: 'No.' }))
          .status,
      ).toBe(409);
      expect(await settledOf(id)).toBe(100_000);
      // Settled in full: the invoice takes no further write-off.
      expect((await ask(cookies.accounts, id, 1)).status).toBe(409);
    });

    it('two approvals at once: exactly one wins and the invoice is settled once', async () => {
      const id = await invoice(own, 100_000);
      const asked = (await ask(cookies.accounts, id, 40_000)).body as WriteOff;
      const results = await Promise.all([
        api(cookies.boss).post(`/${asked.id}/approve`),
        api(cookies.manager).post(`/${asked.id}/approve`),
      ]);
      expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
      expect(await settledOf(id)).toBe(40_000);
      const log = await prisma.invoiceWriteOffChange.findMany({
        where: { writeOffId: asked.id },
      });
      expect(log.map((l) => l.toStatus).sort()).toEqual([
        'APPROVED',
        'PENDING',
      ]);
    });

    it('rejecting needs a reason and leaves the invoice as it was', async () => {
      const id = await invoice(own, 100_000);
      const asked = (await ask(cookies.accounts, id, 10_000)).body as WriteOff;
      expect(
        (await api(cookies.boss).post(`/${asked.id}/reject`, { note: ' ' }))
          .status,
      ).toBe(400);
      const res = await api(cookies.boss).post(`/${asked.id}/reject`, {
        note: 'Chase it first.',
      });
      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({
        status: 'REJECTED',
        decisionNote: 'Chase it first.',
      });
      expect(await settledOf(id)).toBe(0);
      // A rejected request frees the invoice for a new one.
      expect((await ask(cookies.accounts, id, 5_000)).status).toBe(201);
    });

    it('roles and scope: Accounts 403, TL 403, another Manager 404', async () => {
      const id = await invoice(own);
      const asked = (await ask(cookies.accounts, id, 1_000)).body as WriteOff;
      for (const role of ['accounts', 'tl', 'recruiter'] as const) {
        expect(
          (await api(cookies[role]).post(`/${asked.id}/approve`)).status,
        ).toBe(403);
        expect(
          (await api(cookies[role]).post(`/${asked.id}/reject`, { note: 'n' }))
            .status,
        ).toBe(403);
      }
      expect(
        (await api(cookies.otherManager).post(`/${asked.id}/approve`)).status,
      ).toBe(404);
      expect(await settledOf(id)).toBe(0);
    });

    it('nobody decides their own request except the Owner', async () => {
      const id = await invoice(own);
      const ownerAsked = (await ask(cookies.boss, id, 2_000)).body as WriteOff;
      // The Manager (not the requester) can decide the Owner's request.
      expect(
        (
          await api(cookies.manager).post(`/${ownerAsked.id}/reject`, {
            note: 'No',
          })
        ).status,
      ).toBe(200);
      const again = (await ask(cookies.boss, id, 2_000)).body as WriteOff;
      expect(
        (await api(cookies.boss).post(`/${again.id}/approve`)).status,
      ).toBe(200);
      expect(await settledOf(id)).toBe(2_000);
    });

    it('approval is 409 when the invoice now owes less, and the request stays pending', async () => {
      const id = await invoice(own, 100_000);
      const asked = (await ask(cookies.accounts, id, 90_000)).body as WriteOff;
      await prisma.invoice.update({
        where: { id },
        data: { settledPaise: 50_000 },
      });
      expect(
        (await api(cookies.boss).post(`/${asked.id}/approve`)).status,
      ).toBe(409);
      const row = await prisma.invoiceWriteOff.findUniqueOrThrow({
        where: { id: asked.id },
      });
      expect(row.status).toBe('PENDING');
      expect(await settledOf(id)).toBe(50_000);
      // Rejecting still works.
      expect(
        (
          await api(cookies.boss).post(`/${asked.id}/reject`, {
            note: 'Owes less now.',
          })
        ).status,
      ).toBe(200);
    });

    it('an invoice voided meanwhile cannot be approved', async () => {
      const id = await invoice(own);
      const asked = (await ask(cookies.accounts, id, 1_000)).body as WriteOff;
      await prisma.invoice.update({ where: { id }, data: { status: 'VOID' } });
      expect(
        (await api(cookies.boss).post(`/${asked.id}/approve`)).status,
      ).toBe(409);
    });
  });

  describe('cancelling', () => {
    it('only the requester cancels, and only while pending', async () => {
      const id = await invoice(own);
      const asked = (await ask(cookies.accounts, id, 1_000)).body as WriteOff;
      expect((await api(cookies.boss).post(`/${asked.id}/cancel`)).status).toBe(
        403,
      );
      expect(
        (await api(cookies.manager).post(`/${asked.id}/cancel`)).status,
      ).toBe(403);
      const res = await api(cookies.accounts).post(`/${asked.id}/cancel`);
      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({
        status: 'CANCELLED',
        decidedBy: { id: accounts.id },
      });
      expect(
        (await api(cookies.accounts).post(`/${asked.id}/cancel`)).status,
      ).toBe(409);
      expect(
        (await api(cookies.boss).post(`/${asked.id}/approve`)).status,
      ).toBe(409);
      expect(await settledOf(id)).toBe(0);
    });
  });

  describe('the list', () => {
    let mineId: string;
    let theirsId: string;

    beforeAll(async () => {
      const a = await invoice(own, 77_000);
      const b = await invoice(other, 66_000);
      mineId = ((await ask(cookies.accounts, a, 7_000)).body as WriteOff).id;
      theirsId = ((await ask(cookies.accounts, b, 6_000)).body as WriteOff).id;
    });

    it('follows the invoice scope: the Manager sees own clients only', async () => {
      const mgr = (await api(cookies.manager).get(`?pageSize=100`))
        .body as List;
      const ids = mgr.items.map((i) => i.id);
      expect(ids).toContain(mineId);
      expect(ids).not.toContain(theirsId);
      for (const role of ['boss', 'accounts'] as const) {
        const all = (await api(cookies[role]).get(`?pageSize=100`))
          .body as List;
        const allIds = all.items.map((i) => i.id);
        expect(allIds).toContain(mineId);
        expect(allIds).toContain(theirsId);
      }
      for (const role of ['tl', 'recruiter'] as const) {
        expect((await api(cookies[role]).get('')).status).toBe(403);
      }
    });

    it('filters by status and search, counts over the search and pages on the server', async () => {
      const found = (
        await api(cookies.boss).get(
          `?q=${encodeURIComponent(own.name)}&pageSize=100`,
        )
      ).body as List;
      expect(found.items.every((i) => i.invoiceId)).toBe(true);
      expect(found.pendingCount).toBeGreaterThanOrEqual(1);
      expect(found.pendingPaise).toBeGreaterThanOrEqual(7_000);
      const pendingOnly = (
        await api(cookies.boss).get(
          `?q=${encodeURIComponent(own.name)}&status=PENDING&pageSize=100`,
        )
      ).body as List;
      expect(pendingOnly.items.every((i) => i.status === 'PENDING')).toBe(true);
      expect(pendingOnly.pendingCount).toBe(found.pendingCount);
      const paged = (
        await api(cookies.boss).get(
          `?q=${encodeURIComponent(own.name)}&pageSize=1`,
        )
      ).body as List;
      expect(paged.items).toHaveLength(1);
      expect(paged.total).toBe(found.total);
      expect((await api(cookies.boss).get('?status=NOPE')).status).toBe(400);
    });

    it('the approved total counts approvals only', async () => {
      const before = (
        await api(cookies.boss).get(`?q=${encodeURIComponent(other.name)}`)
      ).body as List;
      expect(
        (await api(cookies.otherManager).post(`/${theirsId}/approve`)).status,
      ).toBe(200);
      const after = (
        await api(cookies.boss).get(`?q=${encodeURIComponent(other.name)}`)
      ).body as List;
      expect(after.approvedPaise).toBe(before.approvedPaise + 6_000);
      expect(after.pendingPaise).toBe(before.pendingPaise - 6_000);
    });
  });

  it('the database keeps its rules: no note-less rejection, one pending per invoice', async () => {
    const id = await invoice(own);
    const row = await prisma.invoiceWriteOff.create({
      data: {
        invoiceId: id,
        amountPaise: 1,
        reason: 'r',
        requestedById: accounts.id,
      },
    });
    await expect(
      prisma.invoiceWriteOff.update({
        where: { id: row.id },
        data: {
          status: 'REJECTED',
          decidedById: boss.id,
          decidedAt: new Date(),
        },
      }),
    ).rejects.toThrow();
    await expect(
      prisma.invoiceWriteOff.create({
        data: {
          invoiceId: id,
          amountPaise: 1,
          reason: 'r',
          requestedById: accounts.id,
        },
      }),
    ).rejects.toThrow();
  });
});
