import { BOOTSTRAP_AGENCY_ID } from './../src/common/agency.js';
import { randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { ROLES } from '@fa/shared';
import request from 'supertest';
import { PrismaService } from './../src/prisma/prisma.service.js';
import {
  type TestUser,
  bootApp,
  createDeepa,
  deleteAgencySubscriptions,
  sessionFor,
  userIds,
} from './helpers.js';

describe('Paying an approved settlement (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let otherAgencyId: string;

  async function call(
    method: 'get' | 'post',
    user: TestUser,
    path: string,
    body?: object,
  ) {
    const cookie = await sessionFor(user);
    const test = request(app.getHttpServer())
      [method](`/api/v1${path}`)
      .set('Cookie', cookie);
    return method === 'get'
      ? test
      : test.set('X-Requested-With', 'fetch').send(body ?? {});
  }
  const get = (user: TestUser, path: string) => call('get', user, path);
  const post = (user: TestUser, path: string, body?: object) =>
    call('post', user, path, body);

  beforeAll(async () => {
    ({ app, prisma } = await bootApp());
    otherAgencyId = (
      await prisma.agency.create({ data: { name: 'Settlement Other' } })
    ).id;
  });

  afterAll(async () => {
    const owned = {
      OR: [{ managerId: { in: userIds } }, { createdById: { in: userIds } }],
    };
    const deployments = { deployment: { client: owned } };
    await prisma.settlementDisbursementEvent.deleteMany({
      where: { disbursement: { settlement: deployments } },
    });
    await prisma.settlementDisbursement.deleteMany({
      where: { settlement: deployments },
    });
    await prisma.deploymentSettlement.deleteMany({ where: deployments });
    await prisma.employeeDeploymentEvent.deleteMany({ where: deployments });
    await prisma.employeeDeploymentChange.deleteMany({ where: deployments });
    await prisma.employeeDeployment.deleteMany({ where: { client: owned } });
    await prisma.clientChange.deleteMany({ where: { client: owned } });
    await prisma.client.deleteMany({ where: owned });
    const logged = {
      OR: [{ userId: { in: userIds } }, { changedById: { in: userIds } }],
    };
    await prisma.salaryChange.deleteMany({ where: logged });
    await prisma.noticePeriodChange.deleteMany({ where: logged });
    for (const role of [...ROLES].reverse()) {
      await prisma.user.deleteMany({
        where: { id: { in: userIds }, role, reportsToId: { not: null } },
      });
    }
    await deleteAgencySubscriptions(prisma, [otherAgencyId]);
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await prisma.agency.delete({ where: { id: otherAgencyId } });
    await app.close();
  });

  /** An exited, approved settlement of a person on a client the Manager runs. */
  async function approvedSettlement() {
    const boss = await createDeepa('BOSS');
    const manager = await createDeepa('MANAGER', boss.id);
    const otherManager = await createDeepa('MANAGER', boss.id);
    const accounts = await createDeepa('ACCOUNTS', manager.id);
    const recruiter = await createDeepa('RECRUITER', manager.id);
    await prisma.user.update({
      where: { id: recruiter.id },
      data: { salaryPaise: 3_000_000 },
    });
    const client = await prisma.client.create({
      data: {
        agencyId: BOOTSTRAP_AGENCY_ID,
        name: `Deepa Textiles ${randomUUID().slice(0, 8)}`,
        managerId: manager.id,
        createdById: manager.id,
      },
      select: { id: true },
    });
    const dep = await post(manager, '/deployments', {
      userId: recruiter.id,
      clientId: client.id,
      site: 'Pune plant',
      startsOn: '2026-01-05',
    }).then((r) => {
      expect(r.status).toBe(201);
      return r.body as { id: string };
    });
    await post(manager, `/deployments/${dep.id}/exit`, {
      lastWorkingDay: '2026-01-20',
      reason: 'Resigned.',
    }).then((r) => expect(r.status).toBe(201));
    const draft = await get(accounts, `/deployments/${dep.id}/settlement`);
    const settlementId = draft.body.id as string;
    return { boss, manager, otherManager, accounts, dep, settlementId, draft };
  }

  const pay = (settlementId: string, extra: object = {}) => ({
    settlementId,
    outcome: 'PAID',
    reference: `utr${randomUUID().slice(0, 8)}`,
    paidOn: '2026-02-02',
    ...extra,
  });

  it('pays an approved settlement once, with failure and reversal, and lists it', async () => {
    const { boss, manager, otherManager, accounts, dep, settlementId } =
      await approvedSettlement();

    // A draft cannot be paid.
    await post(accounts, '/settlement-payments', pay(settlementId)).then((r) =>
      expect(r.status).toBe(409),
    );
    await post(accounts, `/deployments/${dep.id}/settlement/approve`).then(
      (r) => expect(r.status).toBe(201),
    );
    const settlement = await get(accounts, `/deployments/${dep.id}/settlement`);
    const net = settlement.body.netPaise as number;
    expect(net).toBeGreaterThan(0);

    // Roles and scope.
    await post(manager, '/settlement-payments', pay(settlementId)).then((r) =>
      expect(r.status).toBe(403),
    );
    await get(manager, '/settlement-payments?month=2026-01').then((r) =>
      expect(r.status).toBe(403),
    );
    // Validation.
    await post(accounts, '/settlement-payments', {
      ...pay(settlementId),
      paidOn: '2999-01-01',
    }).then((r) => expect(r.status).toBe(400));
    await post(accounts, '/settlement-payments', {
      ...pay(settlementId),
      paidOn: '2025-12-31',
    }).then((r) => expect(r.status).toBe(400));
    await post(accounts, '/settlement-payments', {
      ...pay(settlementId),
      outcome: 'FAILED',
    }).then((r) => expect(r.status).toBe(400));
    await post(accounts, '/settlement-payments', {
      ...pay(settlementId),
      reason: 'x',
    }).then((r) => expect(r.status).toBe(400));
    await post(accounts, '/settlement-payments', {
      ...pay(settlementId),
      amountPaise: 1,
    }).then((r) => expect(r.status).toBe(400));
    await post(accounts, '/settlement-payments', {
      ...pay(randomUUID()),
    }).then((r) => expect(r.status).toBe(404));

    // The bank refuses once; it can be tried again.
    const failed = await post(
      accounts,
      '/settlement-payments',
      pay(settlementId, { outcome: 'FAILED', reason: 'Account closed.' }),
    );
    expect(failed.status).toBe(201);
    expect(failed.body).toMatchObject({ status: 'FAILED', amountPaise: net });

    // Paid in full, the settlement's net, once; two at once give one.
    const refs = [
      `UTRA${randomUUID().slice(0, 6)}`,
      `UTRB${randomUUID().slice(0, 6)}`,
    ];
    const racing = await Promise.all(
      refs.map((reference) =>
        post(
          accounts,
          '/settlement-payments',
          pay(settlementId, { reference }),
        ),
      ),
    );
    expect(racing.map((r) => r.status).sort()).toEqual([201, 409]);
    const paid = racing.find((r) => r.status === 201)!.body as {
      id: string;
      amountPaise: number;
      status: string;
    };
    expect(paid).toMatchObject({ status: 'PAID', amountPaise: net });
    await post(boss, '/settlement-payments', pay(settlementId)).then((r) =>
      expect(r.status).toBe(409),
    );

    // A bank refusal cannot be recorded on a settlement that is paid.
    await post(
      accounts,
      '/settlement-payments',
      pay(settlementId, { outcome: 'FAILED', reason: 'Late refusal.' }),
    ).then((r) => expect(r.status).toBe(409));

    // Roles: a TL and a Recruiter cannot pay, reverse or list.
    const tl = await createDeepa('TL', manager.id);
    const recruiter = await createDeepa('RECRUITER', tl.id);
    for (const user of [tl, recruiter]) {
      await post(user, '/settlement-payments', pay(settlementId)).then((r) =>
        expect(r.status).toBe(403),
      );
      await post(user, `/settlement-payments/${paid.id}/reverse`, {
        reason: 'x',
      }).then((r) => expect(r.status).toBe(403));
      await get(user, '/settlement-payments?month=2026-01').then((r) =>
        expect(r.status).toBe(403),
      );
    }

    // Another agency's Accounts sees nothing of this settlement: 404 to pay and reverse, absent from the list.
    const outsider = await createDeepa('ACCOUNTS', null, {
      agencyId: otherAgencyId,
    });
    await post(outsider, '/settlement-payments', pay(settlementId)).then((r) =>
      expect(r.status).toBe(404),
    );
    await post(outsider, `/settlement-payments/${paid.id}/reverse`, {
      reason: 'x',
    }).then((r) => expect(r.status).toBe(404));
    await get(outsider, '/settlement-payments?month=2026-01').then((r) => {
      expect(r.status).toBe(200);
      expect(JSON.stringify(r.body)).not.toContain(settlementId);
    });

    // The reconciliation lists it.
    const list = await get(accounts, '/settlement-payments?month=2026-01').then(
      (r) => r.body,
    );
    const row = list.items.find(
      (i: { settlementId: string }) => i.settlementId === settlementId,
    );
    expect(row).toMatchObject({
      state: 'PAID',
      netPaise: net,
      failedCount: 1,
      reversedCount: 0,
    });
    expect(row.payments).toHaveLength(2);
    expect(list.totals.paidPaise).toBeGreaterThanOrEqual(net);
    const unpaid = await get(
      accounts,
      '/settlement-payments?month=2026-01&state=UNPAID',
    ).then((r) => r.body);
    expect(
      unpaid.items.some(
        (i: { settlementId: string }) => i.settlementId === settlementId,
      ),
    ).toBe(false);

    // Reversal: scope, reason, once; then it can be paid again.
    await post(otherManager, `/settlement-payments/${paid.id}/reverse`, {
      reason: 'x',
    }).then((r) => expect(r.status).toBe(403));
    await post(accounts, `/settlement-payments/${paid.id}/reverse`, {}).then(
      (r) => expect(r.status).toBe(400),
    );
    await post(accounts, `/settlement-payments/${paid.id}/reverse`, {
      reason: 'The bank returned the credit.',
    }).then((r) => {
      expect(r.status).toBe(200);
      expect(r.body).toMatchObject({
        status: 'REVERSED',
        reverseReason: 'The bank returned the credit.',
        reversedBy: { id: accounts.id },
      });
    });
    await post(accounts, `/settlement-payments/${paid.id}/reverse`, {
      reason: 'again',
    }).then((r) => expect(r.status).toBe(409));
    await post(accounts, '/settlement-payments', pay(settlementId)).then((r) =>
      expect(r.status).toBe(201),
    );
    const events = await prisma.settlementDisbursementEvent.count({
      where: { disbursement: { settlementId } },
    });
    // failed, paid, reversed, paid again
    expect(events).toBe(4);
  });
});
