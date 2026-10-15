import { INestApplication } from '@nestjs/common';
import { ROLES, type Role } from '@fa/shared';
import request from 'supertest';
import { PrismaService } from './../src/prisma/prisma.service.js';
import {
  type TestUser,
  bootApp,
  createDeepa,
  sessionFor,
  userIds,
} from './helpers.js';

describe('Expenses (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;

  const http = () => request(app.getHttpServer());

  /** An Owner, a Manager under them, Accounts under the Manager, and a second unrelated Manager. */
  async function org() {
    const boss = await createDeepa('BOSS');
    const manager = await createDeepa('MANAGER', boss.id);
    const accounts = await createDeepa('ACCOUNTS', manager.id);
    const otherManager = await createDeepa('MANAGER', boss.id);
    return { boss, manager, accounts, otherManager };
  }

  const EXPENSE = {
    title: 'Cab to client office',
    category: 'TRAVEL',
    amountPaise: 45050,
    spentOn: '2026-10-09',
  };

  /** Logs an expense as `user` and returns its body. */
  async function logExpense(user: TestUser, body: object = EXPENSE) {
    const cookie = await sessionFor(user);
    const res = await http()
      .post('/api/v1/expenses')
      .set('Cookie', cookie)
      .set('X-Requested-With', 'fetch')
      .send(body);
    // The body in the message says why, when this fails (T-025).
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    return res.body as { id: string; status: string };
  }

  function decide(
    cookie: string,
    id: string,
    verb: 'approve' | 'reject',
    body: object = {},
  ) {
    return http()
      .post(`/api/v1/expenses/${id}/${verb}`)
      .set('Cookie', cookie)
      .set('X-Requested-With', 'fetch')
      .send(body);
  }

  beforeAll(async () => {
    ({ app, prisma } = await bootApp());
  });

  afterAll(async () => {
    // Only this spec's rows: audit rows, then expenses, then users (lowest rung first).
    await prisma.expenseStatusChange.deleteMany({
      where: { expense: { submittedById: { in: userIds } } },
    });
    await prisma.expense.deleteMany({
      where: { submittedById: { in: userIds } },
    });
    for (const role of [...ROLES].reverse()) {
      await prisma.user.deleteMany({
        where: { id: { in: userIds }, role, reportsToId: { not: null } },
      });
    }
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await app.close();
  });

  describe('POST /expenses', () => {
    it('Accounts logs an expense as pending with a first audit row (201)', async () => {
      const { accounts } = await org();
      const cookie = await sessionFor(accounts);
      const res = await http()
        .post('/api/v1/expenses')
        .set('Cookie', cookie)
        .set('X-Requested-With', 'fetch')
        .send({ ...EXPENSE, title: '  Cab to client office ', notes: '' })
        .expect(201);
      expect(res.body).toMatchObject({
        title: 'Cab to client office',
        category: 'TRAVEL',
        amountPaise: 45050,
        spentOn: '2026-10-09',
        notes: null,
        status: 'PENDING',
        submittedBy: { id: accounts.id, role: 'ACCOUNTS' },
        canDecide: false,
      });
      expect(res.body.code).toEqual(expect.any(Number));
      expect(res.body.history).toEqual([
        expect.objectContaining({
          fromStatus: null,
          toStatus: 'PENDING',
          changedBy: expect.objectContaining({ id: accounts.id }),
        }),
      ]);
    });

    it.each([
      [{ ...EXPENSE, amountPaise: 0 }, 'The amount must be more than zero.'],
      [{ ...EXPENSE, amountPaise: 12.5 }, 'Enter the amount in whole paise.'],
      [
        { ...EXPENSE, spentOn: '2026-02-30' },
        'Enter a real date spent as YYYY-MM-DD.',
      ],
      [{ ...EXPENSE, category: 'PARTY' }, 'Choose a category.'],
      [{ ...EXPENSE, title: ' ' }, 'Say what the expense was for.'],
    ])('rejects a bad body with 400 (%#)', async (body, message) => {
      const { manager } = await org();
      const cookie = await sessionFor(manager);
      const res = await http()
        .post('/api/v1/expenses')
        .set('Cookie', cookie)
        .set('X-Requested-With', 'fetch')
        .send(body)
        .expect(400);
      expect(res.body.message).toContain(message);
    });

    it('ignores a submitter sent by the client (400 for the unknown field)', async () => {
      const { manager, boss } = await org();
      const cookie = await sessionFor(manager);
      await http()
        .post('/api/v1/expenses')
        .set('Cookie', cookie)
        .set('X-Requested-With', 'fetch')
        .send({ ...EXPENSE, submittedById: boss.id })
        .expect(400);
    });

    it.each<Role>(['TL', 'RECRUITER'])('a %s gets 403', async (role) => {
      const user = await createDeepa(role);
      const cookie = await sessionFor(user);
      await http()
        .post('/api/v1/expenses')
        .set('Cookie', cookie)
        .set('X-Requested-With', 'fetch')
        .send(EXPENSE)
        .expect(403);
    });
  });

  describe('approval flow', () => {
    it('Accounts logs, their Manager approves, the audit log records who, when, from and to', async () => {
      const { manager, accounts } = await org();
      const expense = await logExpense(accounts);
      const managerCookie = await sessionFor(manager);

      // The Manager sees it as something they can decide.
      const before = await http()
        .get(`/api/v1/expenses/${expense.id}`)
        .set('Cookie', managerCookie)
        .expect(200);
      expect(before.body.canDecide).toBe(true);

      const res = await decide(managerCookie, expense.id, 'approve', {
        note: 'Fine',
      }).expect(200);
      expect(res.body).toMatchObject({ status: 'APPROVED', canDecide: false });
      expect(res.body.history).toEqual([
        expect.objectContaining({ fromStatus: null, toStatus: 'PENDING' }),
        expect.objectContaining({
          fromStatus: 'PENDING',
          toStatus: 'APPROVED',
          note: 'Fine',
          changedBy: expect.objectContaining({ id: manager.id }),
          createdAt: expect.any(String),
        }),
      ]);

      // A second decision is refused.
      const again = await decide(managerCookie, expense.id, 'reject', {
        note: 'Changed my mind',
      }).expect(409);
      expect(again.body.message).toBe('This expense is already approved.');
      const rows = await prisma.expenseStatusChange.count({
        where: { expenseId: expense.id },
      });
      expect(rows).toBe(2);
    });

    it('the Owner rejects a Manager expense with a reason', async () => {
      const { boss, manager } = await org();
      const expense = await logExpense(manager);
      const cookie = await sessionFor(boss);
      const res = await decide(cookie, expense.id, 'reject', {
        note: 'No receipt attached.',
      }).expect(200);
      expect(res.body.status).toBe('REJECTED');
      expect(res.body.history[1]).toMatchObject({
        fromStatus: 'PENDING',
        toStatus: 'REJECTED',
        note: 'No receipt attached.',
        changedBy: { id: boss.id, role: 'BOSS' },
      });
    });

    it('rejecting needs a reason (400)', async () => {
      const { boss, manager } = await org();
      const expense = await logExpense(manager);
      const cookie = await sessionFor(boss);
      const res = await decide(cookie, expense.id, 'reject', {
        note: '  ',
      }).expect(400);
      expect(res.body.message).toContain('Give a reason for rejecting.');
    });

    it('a Manager cannot approve their own expense (403)', async () => {
      const { manager } = await org();
      const expense = await logExpense(manager);
      const cookie = await sessionFor(manager);
      const res = await decide(cookie, expense.id, 'approve').expect(403);
      expect(res.body.message).toBe(
        "You can't approve or reject your own expense. The Owner decides it.",
      );
    });

    it('Accounts cannot approve (403)', async () => {
      const { accounts, manager } = await org();
      const expense = await logExpense(manager);
      const cookie = await sessionFor(accounts);
      await decide(cookie, expense.id, 'approve').expect(403);
    });

    it("another Manager cannot see or decide someone else's team expense (404)", async () => {
      const { accounts, otherManager } = await org();
      const expense = await logExpense(accounts);
      const cookie = await sessionFor(otherManager);
      await http()
        .get(`/api/v1/expenses/${expense.id}`)
        .set('Cookie', cookie)
        .expect(404);
      await decide(cookie, expense.id, 'approve').expect(404);
    });

    it('rejects a bad id with 400', async () => {
      const { boss } = await org();
      const cookie = await sessionFor(boss);
      await decide(cookie, 'not-a-uuid', 'approve').expect(400);
    });
  });

  describe('GET /expenses', () => {
    it('pages, filters and totals within the caller scope', async () => {
      const { boss, manager, accounts, otherManager } = await org();
      await logExpense(accounts, { ...EXPENSE, amountPaise: 10000 });
      await logExpense(accounts, {
        ...EXPENSE,
        amountPaise: 2500,
        category: 'FOOD',
        spentOn: '2026-09-15',
      });
      await logExpense(otherManager, { ...EXPENSE, amountPaise: 99900 });

      const cookie = await sessionFor(manager);
      const mine = await http()
        .get('/api/v1/expenses')
        .query({ from: '2026-09-01', to: '2026-10-31', pageSize: 1 })
        .set('Cookie', cookie)
        .expect(200);
      expect(mine.body).toMatchObject({
        total: 2,
        page: 1,
        pageSize: 1,
        totalAmountPaise: 12500,
      });
      expect(mine.body.items).toHaveLength(1);
      expect(mine.body.items[0].spentOn).toBe('2026-10-09');

      const food = await http()
        .get('/api/v1/expenses')
        .query({
          category: 'FOOD',
          status: 'PENDING',
          from: '2026-09-01',
          to: '2026-09-30',
        })
        .set('Cookie', cookie)
        .expect(200);
      expect(food.body.total).toBe(1);

      // The Owner sees the other Manager's expense too; check it is among theirs.
      const bossCookie = await sessionFor(boss);
      const all = await http()
        .get('/api/v1/expenses')
        .query({ q: 'cab', pageSize: 100 })
        .set('Cookie', bossCookie)
        .expect(200);
      const submitters = all.body.items.map(
        (e: { submittedBy: { id: string } }) => e.submittedBy.id,
      );
      expect(submitters).toEqual(
        expect.arrayContaining([accounts.id, otherManager.id]),
      );
    });

    it('leaves rejected expenses out of the total unless filtered to rejected', async () => {
      const { manager, accounts } = await org();
      await logExpense(accounts, { ...EXPENSE, amountPaise: 10000 });
      const rejected = await logExpense(accounts, {
        ...EXPENSE,
        amountPaise: 7000,
      });
      const cookie = await sessionFor(manager);
      await decide(cookie, rejected.id, 'reject', {
        note: 'No receipt attached.',
      }).expect(200);

      const list = (query: object = {}) =>
        http()
          .get('/api/v1/expenses')
          .query({ pageSize: 100, ...query })
          .set('Cookie', cookie)
          .expect(200);
      // Both rows are listed, but only the pending one counts as money spent.
      const all = await list();
      expect(all.body).toMatchObject({ total: 2, totalAmountPaise: 10000 });
      const only = await list({ status: 'REJECTED' });
      expect(only.body).toMatchObject({ total: 1, totalAmountPaise: 7000 });
      const pending = await list({ status: 'PENDING' });
      expect(pending.body).toMatchObject({ total: 1, totalAmountPaise: 10000 });
    });

    it('rejects a bad filter with 400', async () => {
      const { boss } = await org();
      const cookie = await sessionFor(boss);
      await http()
        .get('/api/v1/expenses')
        .query({ status: 'PAID' })
        .set('Cookie', cookie)
        .expect(400);
    });

    it.each<Role>(['TL', 'RECRUITER'])('a %s gets 403', async (role) => {
      const user = await createDeepa(role);
      const cookie = await sessionFor(user);
      await http().get('/api/v1/expenses').set('Cookie', cookie).expect(403);
    });
  });
});
