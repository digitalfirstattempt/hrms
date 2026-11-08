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
  sessionFor,
  userIds,
} from './helpers.js';

const MONTH = '2031-03';
const MONTH_DATE = new Date('2031-03-01T00:00:00.000Z');
const day = (iso: string) => new Date(`${iso}T00:00:00.000Z`);

describe('Payroll staffing fee models (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;

  const http = () => request(app.getHttpServer());

  /** Sign in first; a supertest request is a thenable, so it is wrapped. */
  type Pending = { expect: (status: number) => request.Test };
  const pending = (test: request.Test): Pending => ({
    expect: (status) => test.expect(status),
  });

  async function get(user: TestUser, path: string): Promise<Pending> {
    const cookie = await sessionFor(user);
    return pending(http().get(`/api/v1${path}`).set('Cookie', cookie));
  }

  async function put(
    user: TestUser,
    path: string,
    body: object,
  ): Promise<Pending> {
    const cookie = await sessionFor(user);
    return pending(
      http()
        .put(`/api/v1${path}`)
        .set('Cookie', cookie)
        .set('X-Requested-With', 'fetch')
        .send(body),
    );
  }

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
        agencyId: BOOTSTRAP_AGENCY_ID,
        name: `Deepa Staffing ${randomUUID().slice(0, 8)}`,
        serviceType: 'PAYROLL_STAFFING',
        managerId: manager.id,
        createdById: manager.id,
      },
      select: { id: true },
    });
  }

  async function deploy(
    clientId: string,
    userId: string,
    createdById: string,
    extra: object = {},
  ) {
    await prisma.employeeDeployment.create({
      data: {
        clientId,
        userId,
        createdById,
        site: 'Pune plant',
        startsOn: day('2031-01-01'),
        ...extra,
      },
    });
  }

  async function payslip(
    userId: string,
    generatedById: string,
    extra: object = {},
  ) {
    await prisma.payslip.create({
      data: {
        userId,
        generatedById,
        month: MONTH_DATE,
        grossPaise: 3_000_000,
        ...extra,
      },
    });
  }

  beforeAll(async () => {
    ({ app, prisma } = await bootApp());
  });

  afterAll(async () => {
    const owned = {
      OR: [{ managerId: { in: userIds } }, { createdById: { in: userIds } }],
    };
    await prisma.payslip.deleteMany({ where: { userId: { in: userIds } } });
    await prisma.employeeDeploymentChange.deleteMany({
      where: { deployment: { client: owned } },
    });
    await prisma.employeeDeployment.deleteMany({ where: { client: owned } });
    await prisma.clientCommercialSnapshot.deleteMany({
      where: { client: owned },
    });
    await prisma.clientChange.deleteMany({ where: { client: owned } });
    await prisma.clientFeeRevision.deleteMany({ where: { client: owned } });
    await prisma.client.deleteMany({ where: owned });
    for (const role of [...ROLES].reverse()) {
      await prisma.user.deleteMany({
        where: { id: { in: userIds }, role, reportsToId: { not: null } },
      });
    }
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await app.close();
  });

  it('saves each staffing model, drops fields it does not use and keeps every version', async () => {
    const { boss, manager } = await org();
    const client = await seedClient(manager);
    const base = `/clients/${client.id}/commercial-terms`;

    const perHead = await put(boss, base, {
      model: 'PER_HEAD',
      feePaise: 150000,
      feeBasisPoints: 500,
      feeBase: 'GROSS_PAY',
      minFeePaise: 9,
    }).then((r) => r.expect(400));
    expect(perHead.body.message).toMatch(/minimum/);

    const saved = await put(boss, base, {
      model: 'PER_HEAD',
      feePaise: 150000,
      feeBasisPoints: 500,
      feeBase: 'GROSS_PAY',
    }).then((r) => r.expect(200));
    // The percentage and the base belong to other models and are dropped.
    expect(saved.body).toMatchObject({
      model: 'PER_HEAD',
      feePaise: 150000,
      feeBasisPoints: null,
      feeBase: null,
      version: 1,
    });

    await put(boss, base, { model: 'RETAINER', feePaise: 5000000 }).then((r) =>
      r.expect(200),
    );
    await put(boss, base, {
      model: 'MARKUP',
      feePaise: 77,
      feeBasisPoints: 800,
      feeBase: 'GROSS_PAY',
    }).then((r) => r.expect(200));
    const costPlus = await put(boss, base, {
      model: 'COST_PLUS',
      feeBasisPoints: 1000,
      feeBase: 'EMPLOYER_COST',
    }).then((r) => r.expect(200));
    expect(costPlus.body).toMatchObject({
      model: 'COST_PLUS',
      feePaise: null,
      feeBasisPoints: 1000,
      feeBase: 'EMPLOYER_COST',
      version: 4,
    });

    const history = await get(manager, `${base}/history`).then((r) =>
      r.expect(200),
    );
    expect(
      history.body.items.map(
        (i: { version: number; model: string; feeBase: string | null }) => [
          i.version,
          i.model,
          i.feeBase,
        ],
      ),
    ).toEqual([
      [4, 'COST_PLUS', 'EMPLOYER_COST'],
      [3, 'MARKUP', 'GROSS_PAY'],
      [2, 'RETAINER', null],
      [1, 'PER_HEAD', null],
    ]);
    // A placement quote does not price a staffing model.
    await get(manager, `${base}/quote?ctcPaise=100`).then((r) => r.expect(400));
  });

  it('rejects staffing terms that do not add up', async () => {
    const { boss, manager } = await org();
    const client = await seedClient(manager);
    const base = `/clients/${client.id}/commercial-terms`;
    const bad = [
      { model: 'PER_HEAD' },
      { model: 'RETAINER', feePaise: 0 },
      { model: 'MARKUP', feeBase: 'GROSS_PAY' },
      { model: 'MARKUP', feeBasisPoints: 500 },
      { model: 'COST_PLUS', feeBasisPoints: 10001, feeBase: 'GROSS_PAY' },
      { model: 'COST_PLUS', feeBasisPoints: 500, feeBase: 'NOPE' },
    ];
    for (const body of bad) {
      await put(boss, base, body).then((r) => r.expect(400));
    }
    const history = await get(manager, `${base}/history`).then((r) =>
      r.expect(200),
    );
    expect(history.body.total).toBe(0);
  });

  it('prices a month from the deployed head count and their payslips', async () => {
    const { boss, manager, accounts } = await org();
    const client = await seedClient(manager);
    const base = `/clients/${client.id}/commercial-terms`;
    const a = await createDeepa('RECRUITER', manager.id);
    const b = await createDeepa('RECRUITER', manager.id);
    const onHold = await createDeepa('RECRUITER', manager.id);
    const ended = await createDeepa('RECRUITER', manager.id);
    const notYet = await createDeepa('RECRUITER', manager.id);
    await deploy(client.id, a.id, manager.id);
    await deploy(client.id, b.id, manager.id);
    await deploy(client.id, onHold.id, manager.id, { status: 'ON_HOLD' });
    // Left before the month: not counted. Left inside it: counted.
    await deploy(client.id, ended.id, manager.id, {
      status: 'ENDED',
      endsOn: day('2031-02-28'),
    });
    await deploy(client.id, notYet.id, manager.id, {
      startsOn: day('2031-04-01'),
    });
    await payslip(a.id, accounts.id, {
      earningsPaise: 500_000,
      unpaidLeavePaise: 100_000,
      employerContributionsPaise: 400_000,
    });
    await payslip(b.id, accounts.id, { employerContributionsPaise: 360_000 });
    // A voided payslip is not a cost of the month; a weekly one is (T-997).
    await payslip(a.id, accounts.id, { archivedAt: new Date() });
    await payslip(b.id, accounts.id, {
      weekStart: day('2031-03-03'),
      month: MONTH_DATE,
    });
    const quote = (u: TestUser) =>
      get(u, `${base}/staffing-quote?month=${MONTH}`);

    // gross = 3.0M + 0.5M - 0.1M + 3.0M + 3.0M (weekly) = 9.4M; contributions = 0.76M.
    await put(boss, base, { model: 'PER_HEAD', feePaise: 150000 }).then((r) =>
      r.expect(200),
    );
    let res = await quote(boss).then((r) => r.expect(200));
    expect(res.body).toMatchObject({
      month: MONTH,
      headcount: 2,
      payslipCount: 2,
      grossPaise: 9_400_000,
      employerContributionsPaise: 760_000,
      feePaise: 300000,
      passThroughPaise: 0,
      totalPaise: 300000,
    });

    await put(boss, base, { model: 'RETAINER', feePaise: 5000000 }).then((r) =>
      r.expect(200),
    );
    res = await quote(accounts).then((r) => r.expect(200));
    expect(res.body).toMatchObject({ headcount: 2, feePaise: 5000000 });

    await put(boss, base, {
      model: 'MARKUP',
      feeBasisPoints: 800,
      feeBase: 'EMPLOYER_COST',
    }).then((r) => r.expect(200));
    res = await quote(manager).then((r) => r.expect(200));
    expect(res.body).toMatchObject({
      basePaise: 10_160_000,
      feePaise: 812_800,
      totalPaise: 812_800,
    });

    await put(boss, base, {
      model: 'COST_PLUS',
      feeBasisPoints: 1000,
      feeBase: 'GROSS_PAY',
    }).then((r) => r.expect(200));
    res = await quote(manager).then((r) => r.expect(200));
    expect(res.body).toMatchObject({
      basePaise: 9_400_000,
      feePaise: 940_000,
      passThroughPaise: 10_160_000,
      totalPaise: 11_100_000,
    });

    // A month with no deployments still prices: an empty head count.
    res = await get(boss, `${base}/staffing-quote?month=2030-01`).then((r) =>
      r.expect(200),
    );
    expect(res.body).toMatchObject({ headcount: 0, payslipCount: 0 });
  });

  it('prices the first half on the old terms and the rest on the new when a revision starts on the 16th (T-1017)', async () => {
    const { boss, manager } = await org();
    const client = await seedClient(manager);
    const revision = (effectiveFrom: string, feePaise: number) =>
      prisma.clientFeeRevision.create({
        data: {
          clientId: client.id,
          effectiveFrom: day(effectiveFrom),
          model: 'RETAINER',
          feePaise,
          status: 'APPROVED',
          reason: 'Deepa test',
          requestedById: boss.id,
          decidedById: boss.id,
          decidedAt: new Date(),
        },
      });
    await revision('2031-01-01', 3_100_000);
    const path = `/clients/${client.id}/commercial-terms/staffing-quote?month=${MONTH}`;
    let res = await get(manager, path).then((r) => r.expect(200));
    expect(res.body.feePaise).toBe(3_100_000);
    // March has 31 days: 15 on the old retainer, 16 on the new one; a month the revision starts on the 1st is whole.
    await revision('2031-03-16', 6_200_000);
    res = await get(manager, path).then((r) => r.expect(200));
    expect(res.body.feePaise).toBe(100_000 * 15 + 200_000 * 16);
    expect(res.body.revisionId).not.toBeNull();
    res = await get(
      manager,
      `/clients/${client.id}/commercial-terms/staffing-quote?month=2031-04`,
    ).then((r) => r.expect(200));
    expect(res.body.feePaise).toBe(6_200_000);
  });

  it('prices PER_HEAD on the person-days of each part when a person joins before a revision (T-1017)', async () => {
    const { boss, manager } = await org();
    const client = await seedClient(manager);
    const joiner = await createDeepa('RECRUITER', manager.id);
    const revision = (
      effectiveFrom: string,
      feePaise: number,
      model: 'PER_HEAD' | 'RETAINER' = 'PER_HEAD',
    ) =>
      prisma.clientFeeRevision.create({
        data: {
          clientId: client.id,
          effectiveFrom: day(effectiveFrom),
          model,
          feePaise,
          status: 'APPROVED',
          reason: 'Deepa test',
          requestedById: boss.id,
          decidedById: boss.id,
          decidedAt: new Date(),
        },
      });
    // March has 31 days; the person starts on the 11th: 5 days before the revision on the 16th, 16 days after it.
    await deploy(client.id, joiner.id, manager.id, {
      startsOn: day('2031-03-11'),
    });
    await revision('2031-01-01', 310_000);
    const path = `/clients/${client.id}/commercial-terms/staffing-quote?month=${MONTH}`;
    let res = await get(manager, path).then((r) => r.expect(200));
    expect(res.body.feePaise).toBe((310_000 * 21) / 31);
    await revision('2031-03-16', 620_000);
    res = await get(manager, path).then((r) => r.expect(200));
    // (5 days on 3,100 + 16 days on 6,200) over 31 days, not day-scaled a second time.
    expect(res.body.feePaise).toBe((310_000 * 5 + 620_000 * 16) / 31);
    // A revision that changes the fee model inside the month is refused, not priced on the first day's model.
    await revision('2031-03-20', 3_100_000, 'RETAINER');
    res = await get(manager, path).then((r) => r.expect(400));
    expect(res.body.message).toContain('changes the fee model');
  });

  it('splits a person moved between clients by days and reads the hold from the log (T-997)', async () => {
    const { boss, manager, accounts } = await org();
    const a = await seedClient(manager);
    const b = await seedClient(manager);
    const mover = await createDeepa('RECRUITER', manager.id);
    const held = await createDeepa('RECRUITER', manager.id);
    // March has 31 days: the mover is at A for 10 and at B for 21.
    await deploy(a.id, mover.id, manager.id, {
      status: 'ENDED',
      endsOn: day('2031-03-10'),
    });
    await deploy(b.id, mover.id, manager.id, { startsOn: day('2031-03-11') });
    // Put on hold on 21 March: it worked 20 days of March, though its row says ON_HOLD today.
    await deploy(a.id, held.id, manager.id, { status: 'ON_HOLD' });
    const heldRow = await prisma.employeeDeployment.findFirstOrThrow({
      where: { userId: held.id },
      select: { id: true },
    });
    await prisma.employeeDeploymentChange.createMany({
      data: [
        {
          deploymentId: heldRow.id,
          toStatus: 'ACTIVE',
          changedById: manager.id,
          createdAt: new Date('2031-01-01T06:00:00Z'),
        },
        {
          deploymentId: heldRow.id,
          fromStatus: 'ACTIVE',
          toStatus: 'ON_HOLD',
          changedById: manager.id,
          createdAt: new Date('2031-03-21T06:00:00Z'),
        },
      ],
    });
    await payslip(mover.id, accounts.id, {
      grossPaise: 3_100_000,
      employerContributionsPaise: 310_000,
    });
    await payslip(held.id, accounts.id, { grossPaise: 3_100_000 });
    for (const c of [a, b]) {
      await put(boss, `/clients/${c.id}/commercial-terms`, {
        model: 'PER_HEAD',
        feePaise: 310_000,
      }).then((r) => r.expect(200));
    }
    const quote = (id: string) =>
      get(
        boss,
        `/clients/${id}/commercial-terms/staffing-quote?month=${MONTH}`,
      );

    const qa = await quote(a.id).then((r) => r.expect(200));
    const qb = await quote(b.id).then((r) => r.expect(200));
    // A: mover 10/31 of 3.1M = 1M plus the held person's whole 3.1M (their only client); B: the other 21/31 = 2.1M.
    expect(qa.body).toMatchObject({
      headcount: 2,
      headcountEquivalent: 0.97,
      grossPaise: 4_100_000,
      employerContributionsPaise: 100_000,
      feePaise: 300_000,
    });
    expect(qb.body).toMatchObject({
      headcount: 1,
      headcountEquivalent: 0.68,
      grossPaise: 2_100_000,
      employerContributionsPaise: 210_000,
      feePaise: 210_000,
    });
    // The mover adds up to one payslip across both quotes.
    expect(qa.body.grossPaise - 3_100_000 + qb.body.grossPaise).toBe(3_100_000);
  });

  it('refuses a placement model, a bad month, TL and Recruiter, and another Manager', async () => {
    const { boss, manager, otherManager, tl, accounts, recruiter } =
      await org();
    const client = await seedClient(manager);
    const base = `/clients/${client.id}/commercial-terms`;
    const path = `${base}/staffing-quote?month=${MONTH}`;

    await get(boss, path).then((r) => r.expect(400));
    await put(boss, base, { model: 'RETAINER', feePaise: 100 }).then((r) =>
      r.expect(200),
    );
    await get(boss, `${base}/staffing-quote?month=2031-13`).then((r) =>
      r.expect(400),
    );
    await get(boss, `${base}/staffing-quote`).then((r) => r.expect(400));
    for (const user of [tl, recruiter]) {
      await get(user, path).then((r) => r.expect(403));
    }
    for (const user of [boss, manager, accounts]) {
      await get(user, path).then((r) => r.expect(200));
    }
    await get(otherManager, path).then((r) => r.expect(404));
  });
});
