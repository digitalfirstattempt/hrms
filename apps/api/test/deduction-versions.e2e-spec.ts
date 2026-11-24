import { INestApplication } from '@nestjs/common';
import { ROLES } from '@fa/shared';
import request from 'supertest';
import { toDbDate } from './../src/common/date-only.js';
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

/** T-2337 (D-22337): deductions are effective-dated and versioned, and can be limited to departments. */
describe('Deduction versions and department scope (e2e, T-2337)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let agencyId: string;
  let boss: TestUser;
  let accounts: TestUser;
  let sales: TestUser;
  let ops: TestUser;

  const call = async (
    user: TestUser,
    method: 'get' | 'post' | 'patch',
    path: string,
    body?: object,
  ) => {
    const req = request(app.getHttpServer())
      [method](`/api/v1${path}`)
      .set('Cookie', await sessionFor(user))
      .set('X-Requested-With', 'fetch');
    return body ? req.send(body) : req;
  };

  const runMonth = async (month: string) => {
    const res = await call(accounts, 'post', '/payslips/run', { month });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
  };

  /** What a person's payslip of `month` took, by deduction name. */
  const lines = async (user: TestUser, month: string) => {
    const rows = await prisma.payslipDeduction.findMany({
      where: { payslip: { userId: user.id, month: toDbDate(`${month}-01`) } },
      select: { name: true, amountPaise: true },
      orderBy: { name: 'asc' },
    });
    return rows.map((r) => [r.name, r.amountPaise]);
  };

  beforeAll(async () => {
    ({ app, prisma } = await bootApp());
    agencyId = await useOwnAgency();
    boss = await createDeepa('BOSS');
    accounts = await createDeepa('ACCOUNTS', boss.id);
    const pay = { salaryPaise: 3_000_000, joiningDate: toDbDate('2000-06-01') };
    sales = await createDeepa('RECRUITER', boss.id, {
      ...pay,
      department: ' Sales ',
    });
    ops = await createDeepa('RECRUITER', boss.id, {
      ...pay,
      department: 'Ops',
    });
  });

  afterAll(async () => {
    await deleteAgencyPayroll(prisma, agencyId);
    for (const role of [...ROLES].reverse()) {
      await prisma.user.deleteMany({
        where: { id: { in: userIds }, role, reportsToId: { not: null } },
      });
    }
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await deleteOwnAgency(prisma);
    await app.close();
  });

  let v1Id: string;
  let v2Id: string;

  it('creates a component for every payroll month; a past month takes it', async () => {
    const made = await call(boss, 'post', '/deduction-components', {
      name: 'Welfare',
      kind: 'FLAT_PAISE',
      value: 10_000,
    });
    expect(made.status, JSON.stringify(made.body)).toBe(201);
    expect(made.body).toMatchObject({
      version: 1,
      effectiveFrom: '2000-01-01',
      appliesToDepartments: [],
      inForce: true,
    });
    v1Id = made.body.id;
    await runMonth('2005-05');
    expect(await lines(sales, '2005-05')).toEqual([['Welfare', 10_000]]);
    expect(await lines(ops, '2005-05')).toEqual([['Welfare', 10_000]]);
  });

  it('an edit is a new version from next month; the old one stays and a past cycle is unchanged', async () => {
    expect(
      (
        await call(accounts, 'patch', `/deduction-components/${v1Id}`, {
          value: 1,
        })
      ).status,
    ).toBe(403);
    const edited = await call(boss, 'patch', `/deduction-components/${v1Id}`, {
      value: 30_000,
    });
    expect(edited.status, JSON.stringify(edited.body)).toBe(200);
    expect(edited.body).toMatchObject({
      version: 2,
      value: 30_000,
      inForce: false,
      seriesId: v1Id,
    });
    expect(edited.body.id).not.toBe(v1Id);
    expect(
      edited.body.effectiveFrom > new Date().toISOString().slice(0, 10),
    ).toBe(true);
    v2Id = edited.body.id;

    const list = await call(boss, 'get', '/deduction-components');
    const rows = list.body.items.filter(
      (c: { seriesId: string }) => c.seriesId === v1Id,
    );
    expect(rows.map((c: { version: number }) => c.version).sort()).toEqual([
      1, 2,
    ]);
    expect(rows.find((c: { version: number }) => c.version === 1).inForce).toBe(
      true,
    );
    const log = await call(boss, 'get', '/deduction-components/changes');
    expect(log.body.items[0]).toMatchObject({
      action: 'UPDATED',
      from: { value: 10_000, effectiveFrom: '2000-01-01' },
      to: { value: 30_000 },
    });

    // The cycle before the new version still takes the old rate when run again.
    await prisma.payslipDeduction.deleteMany({
      where: { payslip: { user: { agencyId } } },
    });
    await prisma.payslip.deleteMany({ where: { user: { agencyId } } });
    await runMonth('2005-05');
    expect(await lines(sales, '2005-05')).toEqual([['Welfare', 10_000]]);
  });

  it('refuses a past date and a date before the latest version, and a duplicate day', async () => {
    const edit = (body: object) =>
      call(boss, 'patch', `/deduction-components/${v1Id}`, body);
    expect((await edit({ value: 5, effectiveFrom: '2005-01-01' })).status).toBe(
      400,
    );
    expect((await edit({ value: 5, effectiveFrom: 'soon' })).status).toBe(400);
    const latest = (
      await call(boss, 'get', '/deduction-components')
    ).body.items.find((c: { id: string }) => c.id === v2Id)
      .effectiveFrom as string;
    const before = new Date(`${latest}T00:00:00Z`);
    before.setUTCDate(before.getUTCDate() - 1);
    const day = before.toISOString().slice(0, 10);
    expect((await edit({ value: 5, effectiveFrom: day })).status).toBe(409);
    // Same name and day as another live row: a second component starting that day is a duplicate.
    expect(
      (
        await call(boss, 'post', '/deduction-components', {
          name: 'Welfare',
          kind: 'FLAT_PAISE',
          value: 1,
          effectiveFrom: latest,
        })
      ).status,
    ).toBe(409);
  });

  it('the later cycle uses the new version, and an override on the series holds across versions', async () => {
    // Move version 2 to the past, as if its day had come (a fixture; the API never lets a version start in the past).
    await prisma.deductionComponent.update({
      where: { id: v2Id },
      data: { effectiveFrom: toDbDate('2005-06-01') },
    });
    await runMonth('2005-06');
    expect(await lines(sales, '2005-06')).toEqual([['Welfare', 30_000]]);
    const list = await call(boss, 'get', '/deduction-components');
    expect(
      list.body.items.find((c: { id: string }) => c.id === v2Id).inForce,
    ).toBe(true);

    const override = await call(boss, 'post', '/deduction-overrides', {
      userId: ops.id,
      componentId: v1Id,
      exempt: true,
    });
    expect(override.status, JSON.stringify(override.body)).toBe(201);
    // The same person and component on the other version is the same exception.
    expect(
      (
        await call(boss, 'post', '/deduction-overrides', {
          userId: ops.id,
          componentId: v2Id,
          exempt: true,
        })
      ).status,
    ).toBe(409);
    await runMonth('2005-07');
    expect(await lines(ops, '2005-07')).toEqual([]);
    expect(await lines(sales, '2005-07')).toEqual([['Welfare', 30_000]]);
  });

  it('a department component hits only that department, matched without case', async () => {
    const made = await call(boss, 'post', '/deduction-components', {
      name: 'Sales levy',
      kind: 'FLAT_PAISE',
      value: 5_000,
      appliesToDepartments: ['SALES', ' sales '],
    });
    expect(made.status, JSON.stringify(made.body)).toBe(201);
    expect(made.body.appliesToDepartments).toEqual(['sales']);
    await runMonth('2005-08');
    expect(await lines(sales, '2005-08')).toEqual([
      ['Sales levy', 5_000],
      ['Welfare', 30_000],
    ]);
    // Ops is exempt from Welfare by override and outside the department.
    expect(await lines(ops, '2005-08')).toEqual([]);
  });

  it('archiving a component archives every version', async () => {
    const res = await call(
      boss,
      'post',
      `/deduction-components/${v1Id}/archive`,
    );
    expect(res.status).toBe(200);
    const left = await prisma.deductionComponent.count({
      where: { seriesId: v1Id, archivedAt: null },
    });
    expect(left).toBe(0);
  });
});
