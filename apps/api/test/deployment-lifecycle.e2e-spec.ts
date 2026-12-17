import { randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { ROLES } from '@fa/shared';
import request from 'supertest';
import { PrismaService } from './../src/prisma/prisma.service.js';
import {
  type TestUser,
  bootApp,
  createDeepa,
  deleteAgencyPayroll,
  deleteOwnAgency,
  sessionFor,
  useOwnAgency,
  userIds,
} from './helpers.js';

describe('Deployment lifecycle and settlement (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let agencyId: string;

  const http = () => request(app.getHttpServer());

  /** `.then((r) => r.expect(200))`: signs in first, wrapped because a supertest request is a thenable. */
  type Pending = { expect: (status: number) => request.Test };
  const pending = (test: request.Test): Pending => ({
    expect: (status) => test.expect(status),
  });

  async function call(
    method: 'get' | 'post' | 'patch',
    user: TestUser,
    path: string,
    body?: object,
  ): Promise<Pending> {
    const cookie = await sessionFor(user);
    const test = http()[method](`/api/v1${path}`).set('Cookie', cookie);
    if (method === 'get') return pending(test);
    return pending(test.set('X-Requested-With', 'fetch').send(body ?? {}));
  }
  const get = (user: TestUser, path: string) => call('get', user, path);
  const post = (user: TestUser, path: string, body?: object) =>
    call('post', user, path, body);
  const patch = (user: TestUser, path: string, body?: object) =>
    call('patch', user, path, body);

  async function org() {
    const boss = await createDeepa('BOSS');
    const manager = await createDeepa('MANAGER', boss.id);
    const otherManager = await createDeepa('MANAGER', boss.id);
    const tl = await createDeepa('TL', manager.id);
    const accounts = await createDeepa('ACCOUNTS', manager.id);
    const recruiter = await createDeepa('RECRUITER', tl.id);
    return { boss, manager, otherManager, tl, accounts, recruiter };
  }

  async function seedClient(manager: TestUser) {
    return prisma.client.create({
      data: {
        agencyId,
        name: `Deepa Textiles ${randomUUID().slice(0, 8)}`,
        managerId: manager.id,
        createdById: manager.id,
      },
      select: { id: true, code: true, name: true },
    });
  }

  const body = (userId: string, clientId: string, extra: object = {}) => ({
    userId,
    clientId,
    site: 'Pune plant',
    startsOn: '2026-11-01',
    ...extra,
  });

  beforeAll(async () => {
    ({ app, prisma } = await bootApp());
    agencyId = await useOwnAgency();
  });

  afterAll(async () => {
    const owned = {
      OR: [{ managerId: { in: userIds } }, { createdById: { in: userIds } }],
    };
    const deployments = { deployment: { client: owned } };
    const mine = { OR: [{ recipientId: { in: userIds } }] };
    await prisma.incentiveEvent.deleteMany({ where: { incentive: mine } });
    await prisma.incentive.deleteMany({ where: mine });
    await prisma.incentiveRule.deleteMany({
      where: { createdById: { in: userIds } },
    });
    await deleteAgencyPayroll(prisma, agencyId);
    await prisma.deploymentSettlement.deleteMany({ where: deployments });
    await prisma.employeeDeploymentEvent.deleteMany({ where: deployments });
    await prisma.employeeDeploymentChange.deleteMany({ where: deployments });
    await prisma.employeeDeployment.deleteMany({ where: { client: owned } });
    await prisma.clientAgreement.deleteMany({ where: { client: owned } });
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
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await deleteOwnAgency(prisma);
    await app.close();
  });

  const START = '2026-01-05';
  const LAST = '2026-01-20';

  async function deploy(
    manager: TestUser,
    userId: string,
    clientId: string,
    extra: object = {},
  ) {
    const r = await post(
      manager,
      '/deployments',
      body(userId, clientId, { startsOn: START, ...extra }),
    ).then((x) => x.expect(201));
    return r.body as { id: string };
  }

  const setSalary = (id: string, salaryPaise: number | null) =>
    prisma.user.update({ where: { id }, data: { salaryPaise } });

  it('confirms a joining once, audited, inside the dates; roles and scope hold', async () => {
    const { boss, manager, otherManager, accounts, tl, recruiter } =
      await org();
    const client = await seedClient(manager);
    const dep = await deploy(manager, recruiter.id, client.id);
    const path = `/deployments/${dep.id}/confirm-joining`;

    await post(accounts, path, {}).then((r) => r.expect(403));
    await post(tl, path, {}).then((r) => r.expect(403));
    await post(otherManager, path, {}).then((r) => r.expect(404));
    await post(manager, path, { confirmedOn: '2026-01-04' }).then((r) =>
      r.expect(400),
    );
    await post(manager, path, { confirmedOn: '2999-01-01' }).then((r) =>
      r.expect(400),
    );

    const ok = await post(manager, path, { confirmedOn: '2026-01-06' }).then(
      (r) => r.expect(201),
    );
    expect(ok.body).toMatchObject({ joiningConfirmedOn: '2026-01-06' });
    await post(boss, path, {}).then((r) => r.expect(409));

    const events = await get(accounts, `/deployments/${dep.id}/events`).then(
      (r) => r.expect(200),
    );
    expect(events.body.items).toMatchObject([
      {
        kind: 'JOINING_CONFIRMED',
        effectiveOn: '2026-01-06',
        createdBy: { id: manager.id },
      },
    ]);
    await get(otherManager, `/deployments/${dep.id}/events`).then((r) =>
      r.expect(404),
    );
    await get(recruiter, `/deployments/${dep.id}/events`).then((r) =>
      r.expect(403),
    );
  });

  it('a transfer ends the old deployment and starts the new one in one step; one active stays true', async () => {
    const { manager, otherManager, accounts, recruiter } = await org();
    const first = await seedClient(manager);
    const second = await seedClient(manager);
    const foreign = await seedClient(otherManager);
    const dep = await deploy(manager, recruiter.id, first.id);
    const path = `/deployments/${dep.id}/transfer`;
    const to = (clientId: string, extra: object = {}) => ({
      clientId,
      site: 'Nashik depot',
      startsOn: '2026-02-01',
      reason: 'Client moved the team.',
      ...extra,
    });

    await post(accounts, path, to(second.id)).then((r) => r.expect(403));
    await post(manager, path, to(second.id, { reason: ' ' })).then((r) =>
      r.expect(400),
    );
    await post(manager, path, to(second.id, { startsOn: START })).then((r) =>
      r.expect(400),
    );
    await post(manager, path, to(second.id, { startsOn: '2999-01-01' })).then(
      (r) => r.expect(400),
    );
    // A client the Manager does not run is 404 and nothing moves.
    await post(manager, path, to(foreign.id)).then((r) => r.expect(404));
    const still = await prisma.employeeDeployment.findUniqueOrThrow({
      where: { id: dep.id },
    });
    expect(still.status).toBe('ACTIVE');

    const res = await post(
      manager,
      path,
      to(second.id, { branch: 'MIDC' }),
    ).then((r) => r.expect(201));
    expect(res.body.from).toMatchObject({
      id: dep.id,
      status: 'ENDED',
      endsOn: '2026-01-31',
    });
    expect(res.body.to).toMatchObject({
      status: 'ACTIVE',
      client: { id: second.id },
      site: 'Nashik depot',
      branch: 'MIDC',
      startsOn: '2026-02-01',
      endsOn: null,
      employee: { id: recruiter.id },
    });
    const active = await prisma.employeeDeployment.count({
      where: { userId: recruiter.id, status: 'ACTIVE' },
    });
    expect(active).toBe(1);

    const out = await get(manager, `/deployments/${dep.id}/events`).then((r) =>
      r.expect(200),
    );
    expect(out.body.items[0]).toMatchObject({
      kind: 'TRANSFER_OUT',
      effectiveOn: '2026-02-01',
      reason: 'Client moved the team.',
      related: {
        id: res.body.to.id,
        clientName: second.name,
        site: 'Nashik depot',
      },
    });
    const into = await get(
      manager,
      `/deployments/${res.body.to.id}/events`,
    ).then((r) => r.expect(200));
    expect(into.body.items[0]).toMatchObject({
      kind: 'TRANSFER_IN',
      related: { id: dep.id },
    });

    // A transfer is not an exit: no settlement can be drafted for the ended row.
    await setSalary(recruiter.id, 3_000_000);
    await post(accounts, `/deployments/${dep.id}/settlement/calculate`).then(
      (r) => r.expect(409),
    );
    // The ended one is final; the transfer cannot run twice.
    await post(manager, path, to(second.id)).then((r) => r.expect(409));
    // An ON_HOLD deployment is not transferred.
    const held = await createDeepa('RECRUITER', manager.id);
    const heldDep = await deploy(manager, held.id, first.id, {
      status: 'ON_HOLD',
    });
    await post(
      manager,
      `/deployments/${heldDep.id}/transfer`,
      to(second.id),
    ).then((r) => r.expect(409));
  });

  it('an exit ends the deployment with a reason and drafts the settlement for Owner and Accounts only', async () => {
    const { boss, manager, otherManager, accounts, tl, recruiter } =
      await org();
    const client = await seedClient(manager);
    await setSalary(recruiter.id, 3_000_000);
    const dep = await deploy(manager, recruiter.id, client.id);
    const path = `/deployments/${dep.id}/exit`;

    await post(accounts, path, { lastWorkingDay: LAST, reason: 'x' }).then(
      (r) => r.expect(403),
    );
    await post(otherManager, path, { lastWorkingDay: LAST, reason: 'x' }).then(
      (r) => r.expect(404),
    );
    await post(manager, path, { lastWorkingDay: LAST, reason: ' ' }).then((r) =>
      r.expect(400),
    );
    await post(manager, path, {
      lastWorkingDay: '2026-01-04',
      reason: 'x',
    }).then((r) => r.expect(400));
    await post(manager, path, {
      lastWorkingDay: '2999-01-01',
      reason: 'x',
    }).then((r) => r.expect(400));

    // The Manager exits; the response holds no salary figure.
    const res = await post(manager, path, {
      lastWorkingDay: LAST,
      reason: 'Resigned.',
    }).then((r) => r.expect(201));
    expect(res.body.deployment).toMatchObject({
      status: 'ENDED',
      endsOn: LAST,
    });
    expect(res.body.settlement).toBeNull();
    expect(res.body.settlementNote).toBeNull();
    await post(manager, path, { lastWorkingDay: LAST, reason: 'x' }).then((r) =>
      r.expect(409),
    );

    await get(manager, `/deployments/${dep.id}/settlement`).then((r) =>
      r.expect(403),
    );
    await get(tl, `/deployments/${dep.id}/settlement`).then((r) =>
      r.expect(403),
    );
    for (const user of [accounts, boss]) {
      const s = await get(user, `/deployments/${dep.id}/settlement`).then((r) =>
        r.expect(200),
      );
      expect(s.body).toMatchObject({
        status: 'DRAFT',
        lastWorkingDay: LAST,
        month: '2026-01',
        monthlySalaryPaise: 3_000_000,
        approvedBy: null,
      });
      const d = s.body;
      const due = Math.min(
        3_000_000,
        Math.floor(
          (3_000_000 * d.workedDays * 2 + d.workingDays) / (2 * d.workingDays),
        ),
      );
      expect(d.workedDays).toBeGreaterThan(0);
      expect(d.workedDays).toBeLessThanOrEqual(d.workingDays);
      expect(d.coveredByPayslip).toBe(false);
      expect(d.salaryDuePaise).toBe(due);
      expect(d.netPaise).toBe(
        d.salaryDuePaise - d.unpaidLeavePaise - d.deductionsPaise,
      );
      expect(
        d.deductionLines.reduce(
          (n: number, l: { amountPaise: number }) => n + l.amountPaise,
          0,
        ),
      ).toBe(d.deductionsPaise);
    }

    const events = await get(boss, `/deployments/${dep.id}/events`).then((r) =>
      r.expect(200),
    );
    expect(events.body.items[0]).toMatchObject({
      kind: 'EXIT',
      effectiveOn: LAST,
      reason: 'Resigned.',
    });

    // Recalculate, then approve; nothing changes after approval and nothing is paid.
    await post(manager, `/deployments/${dep.id}/settlement/calculate`).then(
      (r) => r.expect(403),
    );
    await post(accounts, `/deployments/${dep.id}/settlement/calculate`).then(
      (r) => r.expect(201),
    );
    await post(manager, `/deployments/${dep.id}/settlement/approve`).then((r) =>
      r.expect(403),
    );
    const ok = await post(
      accounts,
      `/deployments/${dep.id}/settlement/approve`,
    ).then((r) => r.expect(201));
    expect(ok.body).toMatchObject({
      status: 'APPROVED',
      approvedBy: { id: accounts.id },
    });
    await post(boss, `/deployments/${dep.id}/settlement/approve`).then((r) =>
      r.expect(409),
    );
    await post(boss, `/deployments/${dep.id}/settlement/calculate`).then((r) =>
      r.expect(409),
    );
    expect(
      await prisma.payslip.count({ where: { userId: recruiter.id } }),
    ).toBe(0);
    expect(
      await prisma.payslipDisbursement.count({
        where: { payslip: { userId: recruiter.id } },
      }),
    ).toBe(0);
    const kinds = await prisma.employeeDeploymentEvent.findMany({
      where: { deploymentId: dep.id },
      orderBy: { createdAt: 'asc' },
      select: { kind: true },
    });
    expect(kinds.map((k) => k.kind)).toEqual([
      'EXIT',
      'SETTLEMENT_RECALCULATED',
      'SETTLEMENT_APPROVED',
    ]);
  });

  it('a bulk exit ends each person once with one draft each; a failure on one does not undo the rest', async () => {
    const { boss, manager, otherManager, accounts, tl, recruiter } =
      await org();
    const client = await seedClient(manager);
    const foreign = await seedClient(otherManager);
    const second = await createDeepa('RECRUITER', tl.id);
    const third = await createDeepa('RECRUITER', tl.id);
    await setSalary(recruiter.id, 3_000_000);
    await setSalary(second.id, 2_000_000);
    const a = await deploy(manager, recruiter.id, client.id);
    const b = await deploy(manager, second.id, client.id);
    const c = await deploy(otherManager, third.id, foreign.id);
    const path = '/deployments/bulk-exit';
    const exit = { lastWorkingDay: LAST, reason: 'Contract ended.' };

    await post(accounts, path, { ...exit, deploymentIds: [a.id] }).then((r) =>
      r.expect(403),
    );
    await post(manager, path, { ...exit, deploymentIds: [] }).then((r) =>
      r.expect(400),
    );
    await post(manager, path, { ...exit, deploymentIds: [a.id, a.id] }).then(
      (r) => r.expect(400),
    );
    await post(manager, path, { ...exit, deploymentIds: ['nope'] }).then((r) =>
      r.expect(400),
    );

    // c is another Manager's client: reported as not found, a and b still exit.
    const res = await post(manager, path, {
      ...exit,
      deploymentIds: [a.id, c.id, b.id],
    }).then((r) => r.expect(201));
    expect(res.body).toMatchObject({ exited: 2, failed: 1 });
    expect(res.body.results.map((r: { ok: boolean }) => r.ok)).toEqual([
      true,
      false,
      true,
    ]);
    expect(res.body.results[1].error).toBe('This deployment was not found.');
    expect(res.body.results[0].exit.settlement).toBeNull();

    // Running it again: the first is already ended.
    const again = await post(manager, path, {
      ...exit,
      deploymentIds: [a.id],
    }).then((r) => r.expect(201));
    expect(again.body).toMatchObject({ exited: 0, failed: 1 });

    for (const id of [a.id, b.id]) {
      const events = await prisma.employeeDeploymentEvent.count({
        where: { deploymentId: id, kind: 'EXIT' },
      });
      expect(events).toBe(1);
      const s = await get(boss, `/deployments/${id}/settlement`).then((r) =>
        r.expect(200),
      );
      expect(s.body).toMatchObject({ status: 'DRAFT', lastWorkingDay: LAST });
    }
    const untouched = await prisma.employeeDeployment.findUniqueOrThrow({
      where: { id: c.id },
    });
    expect(untouched.status).toBe('ACTIVE');

    // The Owner's response carries the draft.
    const fourth = await createDeepa('RECRUITER', tl.id);
    await setSalary(fourth.id, 2_500_000);
    const d = await deploy(manager, fourth.id, client.id);
    const owner = await post(boss, path, {
      ...exit,
      deploymentIds: [d.id],
    }).then((r) => r.expect(201));
    expect(owner.body.results[0].exit.settlement).not.toBeNull();
  });

  it('a month a live payslip already pays has no pending salary; no salary or weekly pay gives no draft', async () => {
    const { boss, manager } = await org();
    const client = await seedClient(manager);

    const paid = await createDeepa('RECRUITER', manager.id);
    await setSalary(paid.id, 2_000_000);
    await prisma.payslip.create({
      data: {
        userId: paid.id,
        month: new Date('2026-01-01'),
        grossPaise: 2_000_000,
        generatedById: boss.id,
      },
    });
    const paidDep = await deploy(manager, paid.id, client.id);
    await post(manager, `/deployments/${paidDep.id}/exit`, {
      lastWorkingDay: LAST,
      reason: 'Contract over.',
    }).then((r) => r.expect(201));
    const covered = await get(
      boss,
      `/deployments/${paidDep.id}/settlement`,
    ).then((r) => r.expect(200));
    expect(covered.body).toMatchObject({
      coveredByPayslip: true,
      salaryDuePaise: 0,
      netPaise: 0,
    });
    await prisma.payslip.deleteMany({ where: { userId: paid.id } });

    const unpaid = await createDeepa('RECRUITER', manager.id);
    const noSalaryDep = await deploy(manager, unpaid.id, client.id);
    const none = await post(boss, `/deployments/${noSalaryDep.id}/exit`, {
      lastWorkingDay: LAST,
      reason: 'Left.',
    }).then((r) => r.expect(201));
    expect(none.body.settlement).toBeNull();
    expect(none.body.settlementNote).toMatch(/No salary/);
    // A Manager is told nothing about pay frequency or salary.
    const quiet = await createDeepa('RECRUITER', manager.id);
    const quietDep = await deploy(manager, quiet.id, client.id);
    const hidden = await post(manager, `/deployments/${quietDep.id}/exit`, {
      lastWorkingDay: LAST,
      reason: 'Left.',
    }).then((r) => r.expect(201));
    expect(hidden.body.settlement).toBeNull();
    expect(hidden.body.settlementNote).toBeNull();
    await get(boss, `/deployments/${noSalaryDep.id}/settlement`).then((r) =>
      r.expect(404),
    );
    await post(
      boss,
      `/deployments/${noSalaryDep.id}/settlement/calculate`,
    ).then((r) => r.expect(409));

    const weekly = await createDeepa('RECRUITER', manager.id);
    await prisma.user.update({
      where: { id: weekly.id },
      data: { salaryPaise: 500_000, paymentFrequency: 'WEEKLY' },
    });
    const weeklyDep = await deploy(manager, weekly.id, client.id);
    const w = await post(boss, `/deployments/${weeklyDep.id}/exit`, {
      lastWorkingDay: LAST,
      reason: 'Left.',
    }).then((r) => r.expect(201));
    expect(w.body.settlement).toBeNull();
    expect(w.body.settlementNote).toMatch(/Weekly/);
  });

  it('shows the client contract impact read-only: the contract and the headcount before and after', async () => {
    const { boss, manager, otherManager, accounts, tl } = await org();
    const client = await seedClient(manager);
    const agreement = await prisma.clientAgreement.create({
      data: {
        clientId: client.id,
        kind: 'MSA',
        title: 'Staffing MSA 2026',
        status: 'ACTIVE',
        effectiveOn: new Date('2026-01-01'),
        expiresOn: new Date('2026-12-31'),
      },
    });
    const a = await createDeepa('RECRUITER', manager.id);
    const b = await createDeepa('RECRUITER', manager.id);
    const depA = await deploy(manager, a.id, client.id, {
      agreementId: agreement.id,
    });
    await deploy(manager, b.id, client.id, { agreementId: agreement.id });

    for (const user of [manager, boss, accounts]) {
      const r = await get(user, `/deployments/${depA.id}/contract-impact`).then(
        (x) => x.expect(200),
      );
      expect(r.body).toMatchObject({
        client: { id: client.id },
        agreement: {
          id: agreement.id,
          title: 'Staffing MSA 2026',
          expiresOn: '2026-12-31',
        },
        countsInHeadcount: true,
        clientHeadcount: 2,
        clientHeadcountAfterExit: 1,
        agreementHeadcount: 2,
        agreementHeadcountAfterExit: 1,
      });
    }
    await get(otherManager, `/deployments/${depA.id}/contract-impact`).then(
      (r) => r.expect(404),
    );
    await get(tl, `/deployments/${depA.id}/contract-impact`).then((r) =>
      r.expect(403),
    );

    await post(manager, `/deployments/${depA.id}/exit`, {
      lastWorkingDay: LAST,
      reason: 'Left.',
    }).then((r) => r.expect(201));
    const after = await get(
      boss,
      `/deployments/${depA.id}/contract-impact`,
    ).then((r) => r.expect(200));
    expect(after.body).toMatchObject({
      countsInHeadcount: false,
      clientHeadcount: 1,
      clientHeadcountAfterExit: 1,
      agreementHeadcount: 1,
      agreementHeadcountAfterExit: 1,
    });
  });

  it('flags an exit that takes a contract under its committed headcount and tells the Owner and Manager (T-1093)', async () => {
    const { boss, manager, otherManager, tl } = await org();
    const client = await seedClient(manager);
    const agreementsPath = `/clients/${client.id}/agreements`;
    const base = {
      kind: 'MSA',
      title: 'Headcount MSA',
      status: 'ACTIVE',
      effectiveOn: '2026-01-01',
    };
    for (const bad of [0, 1.5, 100001, 'ten']) {
      await post(manager, agreementsPath, {
        ...base,
        committedHeadcount: bad,
      }).then((r) => r.expect(400));
    }
    await post(tl, agreementsPath, { ...base, committedHeadcount: 2 }).then(
      (r) => r.expect(403),
    );
    await post(otherManager, agreementsPath, {
      ...base,
      committedHeadcount: 2,
    }).then((r) => r.expect(404));
    const made = await post(manager, agreementsPath, {
      ...base,
      committedHeadcount: 2,
    }).then((r) => r.expect(201));
    expect(made.body).toMatchObject({
      committedHeadcount: 2,
      deployedHeadcount: 0,
      underCommitmentBy: 2,
    });
    const agreementId = (made.body as { id: string }).id;

    const people = await Promise.all(
      [1, 2, 3].map(() => createDeepa('RECRUITER', manager.id)),
    );
    const deps: { id: string }[] = [];
    for (const p of people) {
      deps.push(await deploy(manager, p.id, client.id, { agreementId }));
    }
    const noticesOf = (userId: string) =>
      prisma.notification.findMany({
        where: { userId, kind: 'HEADCOUNT_UNDER_COMMITMENT' },
        select: { message: true },
      });

    // 3 deployed against 2 committed: the first exit leaves 2, still met.
    const first = await post(manager, `/deployments/${deps[0].id}/exit`, {
      lastWorkingDay: LAST,
      reason: 'Left.',
    }).then((r) => r.expect(201));
    expect(first.body.underCommitmentBy).toBeNull();
    expect(await noticesOf(boss.id)).toHaveLength(0);

    // The Owner exits the second: 1 deployed, 1 short. The Manager is told, not the person acting.
    const impact = await get(
      boss,
      `/deployments/${deps[1].id}/contract-impact`,
    ).then((r) => r.expect(200));
    expect(impact.body).toMatchObject({
      committedHeadcount: 2,
      agreementHeadcountAfterExit: 1,
      underCommitmentAfterExit: true,
    });
    const second = await post(boss, `/deployments/${deps[1].id}/exit`, {
      lastWorkingDay: LAST,
      reason: 'Left.',
    }).then((r) => r.expect(201));
    expect(second.body.underCommitmentBy).toBe(1);
    const told = await noticesOf(manager.id);
    expect(told).toHaveLength(1);
    expect(told[0].message).toMatch(
      /Headcount MSA.*1 deployed.*committed headcount of 2/,
    );
    expect(await noticesOf(boss.id)).toHaveLength(0);
    expect(await noticesOf(otherManager.id)).toHaveLength(0);

    // The Manager exits the last: the Owner is told.
    const third = await post(manager, `/deployments/${deps[2].id}/exit`, {
      lastWorkingDay: LAST,
      reason: 'Left.',
    }).then((r) => r.expect(201));
    expect(third.body.underCommitmentBy).toBe(2);
    expect(await noticesOf(boss.id)).toHaveLength(1);

    const listed = await get(manager, agreementsPath).then((r) =>
      r.expect(200),
    );
    expect(listed.body.items[0]).toMatchObject({
      committedHeadcount: 2,
      deployedHeadcount: 0,
      underCommitmentBy: 2,
    });

    // A missing field leaves the commitment; null clears it.
    const one = `${agreementsPath}/${agreementId}`;
    const patched = await patch(manager, one, {
      title: 'Headcount MSA v2',
    }).then((r) => r.expect(200));
    expect(patched.body.committedHeadcount).toBe(2);
    const cleared = await patch(manager, one, {
      committedHeadcount: null,
    }).then((r) => r.expect(200));
    expect(cleared.body).toMatchObject({
      committedHeadcount: null,
      underCommitmentBy: null,
    });
  });

  it('approve refuses a draft when a payslip now pays the month; recalculating clears it', async () => {
    const { boss, manager, accounts } = await org();
    const client = await seedClient(manager);
    const person = await createDeepa('RECRUITER', manager.id);
    await setSalary(person.id, 2_000_000);
    const dep = await deploy(manager, person.id, client.id);
    await post(manager, `/deployments/${dep.id}/exit`, {
      lastWorkingDay: LAST,
      reason: 'Left.',
    }).then((r) => r.expect(201));
    await prisma.payslip.create({
      data: {
        userId: person.id,
        month: new Date('2026-01-01'),
        grossPaise: 2_000_000,
        generatedById: boss.id,
      },
    });
    await post(accounts, `/deployments/${dep.id}/settlement/approve`).then((r) =>
      r.expect(409),
    );
    const again = await post(
      accounts,
      `/deployments/${dep.id}/settlement/calculate`,
    ).then((r) => r.expect(201));
    expect(again.body).toMatchObject({ coveredByPayslip: true, netPaise: 0 });
    await post(accounts, `/deployments/${dep.id}/settlement/approve`).then((r) =>
      r.expect(201),
    );
    await prisma.payslip.deleteMany({ where: { userId: person.id } });
  });
  it('the stored notice period gives a shortfall in the draft with its formula; none when the notice is served', async () => {
    const { boss, manager, accounts } = await org();
    const client = await seedClient(manager);
    const people = [
      await createDeepa('RECRUITER', manager.id),
      await createDeepa('RECRUITER', manager.id),
      await createDeepa('RECRUITER', manager.id),
    ];
    const [given, served, none] = people;
    for (const person of people) await setSalary(person.id, 3_000_000);
    await patch(boss, `/employees/${given.id}/salary`, {
      salaryPaise: 3_000_000,
      noticePeriodDays: 400,
    }).then((r) => r.expect(400));
    for (const person of people) {
      const r = await patch(boss, `/employees/${person.id}/salary`, {
        salaryPaise: 3_000_000,
        noticePeriodDays: 15,
      }).then((x) => x.expect(200));
      expect(r.body.noticePeriodDays).toBe(15);
    }
    // A salary-only edit leaves the notice period alone.
    const kept = await patch(boss, `/employees/${none.id}/salary`, {
      salaryPaise: 3_000_000,
    }).then((r) => r.expect(200));
    expect(kept.body.noticePeriodDays).toBe(15);
    const asManager = await get(manager, `/employees/${none.id}`).then((r) =>
      r.expect(200),
    );
    expect(asManager.body).not.toHaveProperty('noticePeriodDays');

    const exit = async (
      person: TestUser,
      extra: object,
    ): Promise<{ id: string }> => {
      const dep = await deploy(manager, person.id, client.id);
      await post(manager, `/deployments/${dep.id}/exit`, {
        lastWorkingDay: LAST,
        reason: 'Resigned.',
        ...extra,
      }).then((r) => r.expect(201));
      return dep;
    };
    const depGiven = await exit(given, { noticeGivenOn: '2026-01-10' });
    const depServed = await exit(served, { noticeGivenOn: '2026-01-05' });
    const depNone = await exit(none, {});

    const read = async (id: string) =>
      (
        await get(accounts, `/deployments/${id}/settlement`).then((r) =>
          r.expect(200),
        )
      ).body;
    const a = await read(depGiven.id);
    expect(a).toMatchObject({
      noticePeriodDays: 15,
      noticeGivenOn: '2026-01-10',
      noticeShortDays: 5,
      dailySalaryPaise: 100_000,
      noticeShortfallPaise: 500_000,
      noticeShortfallUnrecoveredPaise: 0,
    });
    expect(a.netPaise).toBe(
      a.salaryDuePaise +
        a.earningsPaise +
        a.incentivesPaise -
        a.tdsPaise -
        a.unpaidLeavePaise -
        a.deductionsPaise -
        a.noticeShortfallPaise,
    );
    const b = await read(depServed.id);
    expect(b).toMatchObject({ noticeShortDays: 0, noticeShortfallPaise: 0 });
    const c = await read(depNone.id);
    expect(c).toMatchObject({ noticeGivenOn: null, noticeShortDays: 15 });
    expect(c.noticeShortfallPaise + c.noticeShortfallUnrecoveredPaise).toBe(
      1_500_000,
    );
    expect(c.netPaise).toBeGreaterThanOrEqual(0);

    // Recalculate keeps the stored notice date and gives the same figures.
    const again = await post(
      accounts,
      `/deployments/${depGiven.id}/settlement/calculate`,
    ).then((r) => r.expect(201));
    expect(again.body.noticeShortfallPaise).toBe(500_000);

    // The notice period changes are logged; an unchanged value and a salary-only edit log nothing.
    const noticeLog = await prisma.noticePeriodChange.findMany({
      where: { userId: none.id },
      select: { fromDays: true, toDays: true, changedById: true },
    });
    expect(noticeLog).toEqual([
      { fromDays: null, toDays: 15, changedById: boss.id },
    ]);

    // Notice before the start, or after the last working day, is refused.
    const early = await deploy(
      manager,
      (await createDeepa('RECRUITER', manager.id)).id,
      client.id,
    );
    await post(manager, `/deployments/${early.id}/exit`, {
      lastWorkingDay: LAST,
      reason: 'x',
      noticeGivenOn: '2026-01-04',
    }).then((r) => r.expect(400));

    const late = await deploy(
      manager,
      (await createDeepa('RECRUITER', manager.id)).id,
      client.id,
    );
    await post(manager, `/deployments/${late.id}/exit`, {
      lastWorkingDay: LAST,
      reason: 'x',
      noticeGivenOn: '2026-01-25',
    }).then((r) => r.expect(400));
  });

  it('the settlement adds earning components and approved incentives, and approving pays the incentives once (T-1090)', async () => {
    const { boss, manager, accounts } = await org();
    const client = await seedClient(manager);
    const person = await createDeepa('RECRUITER', manager.id);
    await setSalary(person.id, 3_000_000);
    const rule = await prisma.incentiveRule.create({
      data: {
        agencyId,
        name: `Deepa rule ${randomUUID().slice(0, 8)}`,
        roleScope: 'RECRUITER',
        kind: 'PER_JOINING',
        amountPaise: 200_000,
        activeFrom: new Date('2026-01-01T00:00:00.000Z'),
        active: false,
        createdById: boss.id,
      },
    });
    const incentive = await prisma.incentive.create({
      data: {
        ruleId: rule.id,
        recipientId: person.id,
        month: new Date('2026-01-01T00:00:00.000Z'),
        ruleName: 'Deepa slab',
        kind: 'SLAB',
        ratePaise: 100_000,
        joiningCount: 2,
        amountPaise: 200_000,
        dueOn: new Date('2026-02-01T00:00:00.000Z'),
        status: 'APPROVED',
        approvedById: boss.id,
        approvedAt: new Date('2026-01-10T00:00:00.000Z'),
      },
    });
    const dep = await deploy(manager, person.id, client.id);
    await post(manager, `/deployments/${dep.id}/exit`, {
      lastWorkingDay: LAST,
      reason: 'Resigned.',
    }).then((r) => r.expect(201));
    // The component exists only while the draft is worked out, so this file's other settlements never see it.
    const earningId = randomUUID();
    const component = await prisma.earningComponent.create({
      data: {
        agencyId,
        id: earningId,
        seriesId: earningId,
        effectiveFrom: new Date('2000-01-01'),
        name: `Deepa allowance ${randomUUID().slice(0, 8)}`,
        kind: 'PERCENT_OF_GROSS',
        value: 1000,
        createdById: boss.id,
      },
    });
    let s: Record<string, number> & { earningLines: { name: string }[] };
    try {
      s = (
        await post(
          accounts,
          `/deployments/${dep.id}/settlement/calculate`,
        ).then((r) => r.expect(201))
      ).body;
    } finally {
      await prisma.earningComponent.delete({ where: { id: component.id } });
    }
    expect(s.incentivesPaise).toBe(200_000);
    expect(s.earningLines.map((l) => l.name)).toContain(component.name);
    expect(s.earningsPaise).toBeGreaterThan(0);
    expect(s.netPaise).toBe(
      s.salaryDuePaise +
        s.earningsPaise +
        s.incentivesPaise -
        s.unpaidLeavePaise -
        s.deductionsPaise -
        s.tdsPaise -
        s.noticeShortfallPaise,
    );
    // The incentive is still owed until the settlement is approved.
    await post(accounts, `/deployments/${dep.id}/settlement/approve`).then(
      (r) => r.expect(201),
    );
    const paid = await prisma.incentive.findUniqueOrThrow({
      where: { id: incentive.id },
      select: { status: true, paidVia: true },
    });
    expect(paid).toEqual({ status: 'PAID', paidVia: 'DIRECT' });
    await post(accounts, `/deployments/${dep.id}/settlement/approve`).then(
      (r) => r.expect(409),
    );
  });
});
