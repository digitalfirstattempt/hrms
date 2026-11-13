import { randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import {
  EMPLOYER_CONTRIBUTION_COMPONENTS_MAX,
  EMPLOYER_COST_VERSIONS_MAX,
  ROLES,
} from '@fa/shared';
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

const BASE = '/api/v1/employer-contribution-components';
type Method = 'get' | 'post' | 'patch';

describe('Employer contribution components: branches (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let agencyId: string;
  let boss: TestUser;
  let manager: TestUser;
  let accounts: TestUser;
  let tl: TestUser;
  let recruiter: TestUser;
  let salaried: TestUser;
  let weekly: TestUser;
  let basic: TestUser;
  let noSalary: TestUser;
  let otherAgencyPerson: TestUser;
  let otherAgencyId: string;

  const http = () => request(app.getHttpServer());
  const call = async (
    user: TestUser,
    method: Method,
    path = '',
    body?: object,
    query?: object,
  ) => {
    const req = http()
      [method](`${BASE}${path}`)
      .set('Cookie', await sessionFor(user))
      .set('X-Requested-With', 'fetch');
    if (query) req.query(query);
    return body ? req.send(body) : req;
  };
  const make = async (body: object) => {
    const res = await call(boss, 'post', '', body);
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    return res.body as { id: string };
  };
  const clearConfig = async () => {
    await prisma.employerCostExemptionChange.deleteMany({
      where: { agencyId },
    });
    await prisma.employerCostExemption.deleteMany({ where: { agencyId } });
    await prisma.payslipEmployerContribution.deleteMany({
      where: { payslip: { user: { agencyId } } },
    });
    await prisma.payslipEarning.deleteMany({
      where: { payslip: { user: { agencyId } } },
    });
    await prisma.payslipDeduction.deleteMany({
      where: { payslip: { user: { agencyId } } },
    });
    await prisma.payslip.deleteMany({ where: { user: { agencyId } } });
    await prisma.employerContributionComponentChange.deleteMany({
      where: { agencyId },
    });
    await prisma.employerContributionComponent.deleteMany({
      where: { agencyId },
    });
  };

  beforeAll(async () => {
    ({ app, prisma } = await bootApp());
    agencyId = await useOwnAgency();
    const other = await prisma.agency.create({
      data: { name: 'Deepa Elsewhere Staffing' },
      select: { id: true },
    });
    otherAgencyId = other.id;
    boss = await createDeepa('BOSS');
    manager = await createDeepa('MANAGER', boss.id);
    accounts = await createDeepa('ACCOUNTS', manager.id);
    tl = await createDeepa('TL', manager.id);
    recruiter = await createDeepa('RECRUITER', tl.id);
    salaried = await createDeepa('RECRUITER', tl.id, {
      salaryPaise: 3_000_000,
      joiningDate: toDbDate('2000-06-01'),
    });
    basic = await createDeepa('RECRUITER', tl.id, {
      salaryPaise: 3_000_000,
      basicSalaryPaise: 1_200_000,
      joiningDate: toDbDate('2000-06-01'),
    });
    weekly = await createDeepa('RECRUITER', tl.id, {
      salaryPaise: 400_000,
      basicSalaryPaise: 100_000,
      paymentFrequency: 'WEEKLY',
      joiningDate: toDbDate('2000-06-01'),
    });
    noSalary = await createDeepa('RECRUITER', tl.id);
    otherAgencyPerson = await createDeepa('RECRUITER', null, {
      agencyId: otherAgencyId,
      salaryPaise: 100_000,
    });
  });

  afterEach(async () => {
    await clearConfig();
  });

  afterAll(async () => {
    await clearConfig();
    await deleteAgencyPayroll(prisma, agencyId);
    for (const role of [...ROLES].reverse()) {
      await prisma.user.deleteMany({
        where: { id: { in: userIds }, role, reportsToId: { not: null } },
      });
    }
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await prisma.agency.delete({ where: { id: otherAgencyId } });
    await deleteOwnAgency(prisma);
    await app.close();
  });

  it('answers 401 without a session and 403 to a TL on every route', async () => {
    const id = randomUUID();
    const routes: [Method, string, object?][] = [
      ['get', ''],
      ['get', '/changes'],
      ['get', '/preview'],
      ['post', '', { name: 'X', kind: 'FLAT_PAISE', value: 1 }],
      ['patch', `/${id}`, { value: 1 }],
      ['post', `/${id}/versions`, { effectiveFrom: '2030-01-01' }],
      ['post', `/${id}/archive`],
    ];
    for (const [method, path, body] of routes) {
      const anon = await http()
        [method](`${BASE}${path}`)
        .set('X-Requested-With', 'fetch')
        .send(body);
      expect(anon.status, `${method} ${path}`).toBe(401);
      const denied = await call(tl, method, path, body);
      expect(denied.status, `${method} ${path}`).toBe(403);
    }
  });

  it('creates with every optional field left out and writes the defaults and an audit row', async () => {
    const created = await make({
      name: 'Deepa default cost',
      kind: 'PERCENT_OF_GROSS',
      value: 400,
    });
    const row = await prisma.employerContributionComponent.findUniqueOrThrow({
      where: { id: created.id },
    });
    expect(row).toMatchObject({
      agencyId,
      category: 'OTHER',
      capPaise: null,
      effectiveTo: null,
      appliesToEmployeeTypes: [],
      wageCeilingPaise: null,
      ceilingRule: 'CAP_BASE',
      wageBase: 'GROSS',
      rounding: 'PAISE_HALF_UP',
      active: true,
      sortOrder: 0,
      createdById: boss.id,
    });
    expect(row.effectiveFrom.toISOString().slice(0, 10)).toBe('2000-01-01');
    const log = await prisma.employerContributionComponentChange.findMany({
      where: { componentId: created.id },
    });
    expect(log).toHaveLength(1);
    expect(log[0]).toMatchObject({
      action: 'CREATED',
      fromValue: null,
      changedById: boss.id,
      agencyId,
    });
  });

  it('refuses a duplicate name starting the same day with 409, and a bad body with 400', async () => {
    await make({ name: 'Deepa PF', kind: 'FLAT_PAISE', value: 500 });
    const dup = await call(boss, 'post', '', {
      name: 'Deepa PF',
      kind: 'FLAT_PAISE',
      value: 900,
    });
    expect(dup.status).toBe(409);
    for (const body of [
      { name: 'X', kind: 'FLAT_PAISE', value: 1, wageBase: 'NET' },
      { name: 'X', kind: 'FLAT_PAISE', value: 1, effectiveTo: 'soon' },
      { name: 'X', kind: 'FLAT_PAISE', value: 1, wageCeilingPaise: 1.5 },
      { name: 'X', kind: 'PERCENT_OF_GROSS', value: 20_000 },
      {
        name: 'X',
        kind: 'FLAT_PAISE',
        value: 1,
        effectiveFrom: '2026-02-30',
      },
      {
        name: 'X',
        kind: 'FLAT_PAISE',
        value: 1,
        effectiveFrom: '2026-02-01',
        effectiveTo: '2026-13-01',
      },
      {
        name: 'X',
        kind: 'FLAT_PAISE',
        value: 1,
        effectiveFrom: '2026-02-01',
        effectiveTo: '2026-01-31',
      },
    ]) {
      const res = await call(boss, 'post', '', body);
      expect(res.status, JSON.stringify(body)).toBe(400);
    }
    expect(
      await prisma.employerContributionComponent.count({ where: { agencyId } }),
    ).toBe(1);
  });

  it('refuses a thirteenth distinct name (422) and a rename past the limit', async () => {
    await prisma.employerContributionComponent.createMany({
      data: Array.from(
        { length: EMPLOYER_CONTRIBUTION_COMPONENTS_MAX - 1 },
        (_, i) => ({
          agencyId,
          name: `Deepa cost ${i}`,
          kind: 'FLAT_PAISE' as const,
          value: 100,
          createdById: boss.id,
          effectiveFrom: toDbDate('2000-01-01'),
        }),
      ),
    });
    // A twelfth name fits; a second version of the twelfth fits as well.
    const twelfth = await make({
      name: 'Deepa twelfth',
      kind: 'FLAT_PAISE',
      value: 100,
      effectiveTo: '2026-01-31',
    });
    const over = await call(boss, 'post', '', {
      name: 'Deepa thirteenth',
      kind: 'FLAT_PAISE',
      value: 100,
    });
    expect(over.status).toBe(422);
    expect(over.body.message).toContain(
      `at most ${EMPLOYER_CONTRIBUTION_COMPONENTS_MAX}`,
    );
    const later = await make({
      name: 'Deepa twelfth',
      kind: 'FLAT_PAISE',
      value: 200,
      effectiveFrom: '2026-02-01',
    });
    const rename = await call(boss, 'patch', `/${later.id}`, {
      name: 'Deepa renamed',
    });
    expect(rename.status).toBe(422);
    // A rename onto a name that exists is not new.
    const ok = await call(boss, 'patch', `/${later.id}`, {
      name: 'Deepa cost 0',
      effectiveFrom: '2026-02-01',
    });
    expect(ok.status, JSON.stringify(ok.body)).toBe(409);
    expect(twelfth.id).toBeTruthy();
  });

  it('refuses a new version past the version limit (422)', async () => {
    await prisma.employerContributionComponent.createMany({
      data: Array.from({ length: EMPLOYER_COST_VERSIONS_MAX }, (_, i) => ({
        agencyId,
        name: `Deepa bulk ${i % 6}`,
        kind: 'FLAT_PAISE' as const,
        value: 100,
        createdById: boss.id,
        effectiveFrom: toDbDate(`${2001 + Math.floor(i / 6)}-01-01`),
        effectiveTo: toDbDate(`${2001 + Math.floor(i / 6)}-12-31`),
      })),
    });
    const res = await call(boss, 'post', '', {
      name: 'Deepa bulk 0',
      kind: 'FLAT_PAISE',
      value: 1,
      effectiveFrom: '2090-01-01',
    });
    expect(res.status).toBe(422);
    expect(res.body.message).toContain(`${EMPLOYER_COST_VERSIONS_MAX}`);
    const first = await prisma.employerContributionComponent.findFirstOrThrow({
      where: { agencyId, name: 'Deepa bulk 0' },
      orderBy: { effectiveFrom: 'desc' },
    });
    const revise = await call(boss, 'post', `/${first.id}/versions`, {
      effectiveFrom: '2090-01-01',
    });
    // The latest version has an end day, so it cannot be followed: 409 comes first.
    expect([409, 422]).toContain(revise.status);
  });

  it('edits every field, writes one audit row, and an edit that changes nothing writes none', async () => {
    const created = await make({
      name: 'Deepa edit me',
      kind: 'PERCENT_OF_GROSS',
      value: 500,
      capPaise: 10_000,
    });
    const same = await call(boss, 'patch', `/${created.id}`, { value: 500 });
    expect(same.status).toBe(200);
    expect(
      await prisma.employerContributionComponentChange.count({
        where: { componentId: created.id, action: 'UPDATED' },
      }),
    ).toBe(0);

    const res = await call(boss, 'patch', `/${created.id}`, {
      name: 'Deepa edited',
      kind: 'PERCENT_OF_GROSS',
      value: 600,
      capPaise: null,
      category: 'EMPLOYER_PF',
      effectiveFrom: '2005-01-01',
      effectiveTo: '2030-12-31',
      appliesToEmployeeTypes: ['FULL_TIME'],
      wageCeilingPaise: 1_500_000,
      ceilingRule: 'EXEMPT_ABOVE',
      wageBase: 'BASIC',
      rounding: 'RUPEE_UP',
      active: false,
      sortOrder: 4,
    });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body).toMatchObject({
      name: 'Deepa edited',
      value: 600,
      capPaise: null,
      category: 'EMPLOYER_PF',
      effectiveFrom: '2005-01-01',
      effectiveTo: '2030-12-31',
      appliesToEmployeeTypes: ['FULL_TIME'],
      wageCeilingPaise: 1_500_000,
      ceilingRule: 'EXEMPT_ABOVE',
      wageBase: 'BASIC',
      rounding: 'RUPEE_UP',
      active: false,
      sortOrder: 4,
      inUse: false,
    });
    const back = await call(boss, 'patch', `/${created.id}`, {
      effectiveTo: null,
      wageCeilingPaise: null,
    });
    expect(back.body).toMatchObject({
      effectiveTo: null,
      wageCeilingPaise: null,
    });
    const log = await prisma.employerContributionComponentChange.findMany({
      where: { componentId: created.id, action: 'UPDATED' },
    });
    expect(log).toHaveLength(2);
    expect(log.every((l) => l.changedById === boss.id)).toBe(true);
  });

  it('answers 404 for an unknown or other-agency version and 400 for bad edits', async () => {
    const foreign = await prisma.employerContributionComponent.create({
      data: {
        agencyId: otherAgencyId,
        name: 'Deepa foreign',
        kind: 'FLAT_PAISE',
        value: 1,
        createdById: boss.id,
        effectiveFrom: toDbDate('2000-01-01'),
      },
    });
    try {
      for (const id of [randomUUID(), foreign.id]) {
        expect((await call(boss, 'patch', `/${id}`, { value: 2 })).status).toBe(
          404,
        );
        expect(
          (
            await call(boss, 'post', `/${id}/versions`, {
              effectiveFrom: '2030-01-01',
            })
          ).status,
        ).toBe(404);
        expect((await call(boss, 'post', `/${id}/archive`)).status).toBe(404);
      }
    } finally {
      await prisma.employerContributionComponent.delete({
        where: { id: foreign.id },
      });
    }
    const created = await make({
      name: 'Deepa bad',
      kind: 'FLAT_PAISE',
      value: 1,
    });
    for (const body of [
      { effectiveTo: '1999-01-01' },
      { effectiveFrom: '2026-02-30' },
      { kind: 'PERCENT_OF_GROSS', value: 10_001 },
      { wageCeilingPaise: 100 },
      { name: null },
    ]) {
      const res = await call(boss, 'patch', `/${created.id}`, body);
      expect(res.status, JSON.stringify(body)).toBe(400);
    }
    expect((await call(boss, 'patch', '/nope', { value: 1 })).status).toBe(400);
  });

  it('chains versions: revise with every field, then the guard rails', async () => {
    const v1 = await make({
      name: 'Deepa chain',
      kind: 'PERCENT_OF_GROSS',
      value: 1200,
      effectiveFrom: '2026-01-01',
    });
    const bad = (body: object, id = v1.id) =>
      call(boss, 'post', `/${id}/versions`, body);
    expect((await bad({ effectiveFrom: 'x' })).status).toBe(400);
    expect((await bad({ effectiveFrom: '2026-02-30' })).status).toBe(400);
    const early = await bad({ effectiveFrom: '2026-01-01' });
    expect(early.status).toBe(400);
    expect(early.body.message).toContain('must start after 2026-01-01');
    expect(
      (
        await bad({
          effectiveFrom: '2026-07-01',
          kind: 'FLAT_PAISE',
          value: 5,
          capPaise: 50,
        })
      ).status,
    ).toBe(400);
    expect(
      (await bad({ effectiveFrom: '2026-07-01', effectiveTo: '2026-06-01' }))
        .status,
    ).toBe(400);

    const v2 = await bad({
      effectiveFrom: '2026-07-01',
      effectiveTo: '2027-06-30',
      kind: 'PERCENT_OF_GROSS',
      value: 1300,
      capPaise: 5_000,
      category: 'EMPLOYER_PF',
      appliesToEmployeeTypes: ['FULL_TIME'],
      wageCeilingPaise: 1_500_000,
      ceilingRule: 'CAP_BASE',
      wageBase: 'BASIC',
      rounding: 'RUPEE_UP',
      active: true,
      sortOrder: 3,
    });
    expect(v2.status, JSON.stringify(v2.body)).toBe(201);
    expect(v2.body).toMatchObject({
      name: 'Deepa chain',
      effectiveFrom: '2026-07-01',
      effectiveTo: '2027-06-30',
      value: 1300,
      wageBase: 'BASIC',
      sortOrder: 3,
    });
    const old = await prisma.employerContributionComponent.findUniqueOrThrow({
      where: { id: v1.id },
    });
    expect(old.effectiveTo?.toISOString().slice(0, 10)).toBe('2026-06-30');
    const actions = await prisma.employerContributionComponentChange.findMany({
      where: { componentId: { in: [v1.id, v2.body.id] } },
      select: { action: true },
    });
    expect(actions.map((a) => a.action).sort()).toEqual([
      'CREATED',
      'REVISED',
      'UPDATED',
    ]);

    // v1 now has an end day: a version cannot follow it.
    const ended = await bad({ effectiveFrom: '2028-01-01' });
    expect(ended.status).toBe(409);
    expect(ended.body.message).toContain('already has an end day');
    // v2 has an end day too; one with a later version after an open end overlaps.
    const v3 = await bad({ effectiveFrom: '2028-01-01' }, v2.body.id);
    expect(v3.status).toBe(409);
  });

  it('a version that follows an open one beyond an existing later version overlaps (409)', async () => {
    const a = await make({
      name: 'Deepa overlap',
      kind: 'FLAT_PAISE',
      value: 1,
      effectiveFrom: '2026-01-01',
    });
    await prisma.employerContributionComponent.create({
      data: {
        agencyId,
        name: 'Deepa overlap',
        kind: 'FLAT_PAISE',
        value: 2,
        createdById: boss.id,
        effectiveFrom: toDbDate('2027-01-01'),
        effectiveTo: toDbDate('2027-12-31'),
      },
    });
    // The first version is open-ended while the second sits inside it: only data written behind the API does that.
    const res = await call(boss, 'post', `/${a.id}/versions`, {
      effectiveFrom: '2026-06-01',
    });
    expect(res.status).toBe(409);
    expect(res.body.message).toContain('cannot overlap');
    const edit = await call(boss, 'patch', `/${a.id}`, { value: 9 });
    expect(edit.status).toBe(409);
  });

  it('a version a payslip used keeps its terms, its end day cannot pass the last used month, and it can still be paused and archived', async () => {
    const pf = await make({
      name: 'Deepa used',
      kind: 'PERCENT_OF_GROSS',
      value: 1000,
      effectiveFrom: '2011-01-01',
    });
    const run = await http()
      .post('/api/v1/payslips/run')
      .set('Cookie', await sessionFor(accounts))
      .set('X-Requested-With', 'fetch')
      .send({ month: '2011-04' });
    expect(run.status, JSON.stringify(run.body)).toBe(200);
    const used = await prisma.payslipEmployerContribution.count({
      where: { componentId: pf.id },
    });
    expect(used).toBeGreaterThan(0);

    const locked = await call(boss, 'patch', `/${pf.id}`, { value: 1100 });
    expect(locked.status).toBe(409);
    expect(locked.body.message).toContain('already used this version');
    const early = await call(boss, 'patch', `/${pf.id}`, {
      effectiveTo: '2011-03-31',
    });
    expect(early.status).toBe(409);
    expect(early.body.message).toContain('up to 2011-04-30');
    const ok = await call(boss, 'patch', `/${pf.id}`, {
      effectiveTo: '2011-04-30',
      active: false,
      sortOrder: 2,
    });
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);
    expect(ok.body).toMatchObject({ inUse: true, active: false });
    const revise = await call(boss, 'post', `/${pf.id}/versions`, {
      effectiveFrom: '2011-05-01',
    });
    expect(revise.status).toBe(409);
    // A fresh open version can be revised only from after the month a payslip used.
    const open = await make({
      name: 'Deepa used two',
      kind: 'FLAT_PAISE',
      value: 100,
      effectiveFrom: '2011-01-01',
    });
    await prisma.employerContributionComponent.update({
      where: { id: open.id },
      data: { effectiveTo: null },
    });
    const run2 = await http()
      .post('/api/v1/payslips/run')
      .set('Cookie', await sessionFor(accounts))
      .set('X-Requested-With', 'fetch')
      .send({ month: '2011-06' });
    expect(run2.status).toBe(200);
    const tooEarly = await call(boss, 'post', `/${open.id}/versions`, {
      effectiveFrom: '2011-03-01',
    });
    expect(tooEarly.status).toBe(409);
    expect(tooEarly.body.message).toContain('up to 2011-06-30');

    const archived = await call(boss, 'post', `/${pf.id}/archive`);
    expect(archived.status).toBe(200);
    expect(
      await prisma.employerContributionComponentChange.count({
        where: { componentId: pf.id, action: 'ARCHIVED' },
      }),
    ).toBe(1);
    expect((await call(boss, 'post', `/${pf.id}/archive`)).status).toBe(404);
  });

  it('lists live versions paginated and the change log with defaults for sparse rows', async () => {
    const a = await make({
      name: 'Deepa list a',
      kind: 'FLAT_PAISE',
      value: 1,
    });
    await make({ name: 'Deepa list b', kind: 'FLAT_PAISE', value: 2 });
    await prisma.employerContributionComponent.update({
      where: { id: a.id },
      data: { archivedAt: new Date() },
    });
    const list = await call(accounts, 'get', '', undefined, {
      page: 1,
      pageSize: 1,
    });
    expect(list.status).toBe(200);
    expect(list.body).toMatchObject({ total: 1, page: 1, pageSize: 1 });
    expect(list.body.items[0].name).toBe('Deepa list b');
    expect((await call(boss, 'get', '', undefined, { page: 0 })).status).toBe(
      400,
    );

    const sparse = await prisma.employerContributionComponentChange.create({
      data: {
        componentId: a.id,
        action: 'UPDATED',
        fromValue: {},
        toValue: { name: 'Bare' },
        agencyId,
        changedById: boss.id,
      },
    });
    const log = await call(boss, 'get', '/changes', undefined, {
      pageSize: 100,
    });
    expect(log.status).toBe(200);
    const row = log.body.items.find((i: { id: string }) => i.id === sparse.id);
    expect(row.from).toMatchObject({
      category: 'OTHER',
      effectiveFrom: '2000-01-01',
      effectiveTo: null,
      appliesToEmployeeTypes: [],
      wageCeilingPaise: null,
      ceilingRule: 'CAP_BASE',
      wageBase: 'GROSS',
      rounding: 'PAISE_HALF_UP',
    });
    expect(row.to.name).toBe('Bare');
    const created = log.body.items.find(
      (i: { action: string; from: unknown }) => i.action === 'CREATED',
    );
    expect(created.from).toBeNull();
  });

  it('previews a monthly, a weekly and a basic-wage person, marks an exempt cost, and refuses bad asks', async () => {
    await make({
      name: 'Deepa preview basic',
      kind: 'PERCENT_OF_GROSS',
      value: 1000,
      wageBase: 'BASIC',
      sortOrder: 1,
    });
    await make({
      name: 'Deepa preview gross',
      kind: 'PERCENT_OF_GROSS',
      value: 500,
      sortOrder: 2,
    });
    const monthly = await call(boss, 'get', '/preview', undefined, {
      userId: salaried.id,
      month: '2026-03',
    });
    expect(monthly.status, JSON.stringify(monthly.body)).toBe(200);
    expect(monthly.body).toMatchObject({
      grossPaise: 3_000_000,
      basicPaise: null,
    });
    // No basic set: the basic-wage cost falls back to the gross.
    expect(monthly.body.lines[0]).toMatchObject({ amountPaise: 300_000 });
    expect(monthly.body.totalPaise).toBe(450_000);

    const withBasic = await call(accounts, 'get', '/preview', undefined, {
      userId: basic.id,
      month: '2026-03',
    });
    expect(withBasic.body).toMatchObject({ basicPaise: 1_200_000 });
    expect(withBasic.body.lines[0].amountPaise).toBe(120_000);

    const weeks = await call(boss, 'get', '/preview', undefined, {
      userId: weekly.id,
      month: '2026-03',
    });
    expect(weeks.status).toBe(200);
    // March 2026 has five Mondays.
    expect(weeks.body).toMatchObject({
      grossPaise: 2_000_000,
      basicPaise: 500_000,
    });

    await prisma.employerCostExemption.create({
      data: {
        agencyId,
        userId: salaried.id,
        componentName: 'Deepa preview gross',
        createdById: boss.id,
      },
    });
    const exempt = await call(boss, 'get', '/preview', undefined, {
      userId: salaried.id,
      month: '2026-03',
    });
    const line = exempt.body.lines.find(
      (l: { name: string }) => l.name === 'Deepa preview gross',
    );
    expect(line).toMatchObject({ skipped: 'EXEMPT', amountPaise: 0 });
    expect(exempt.body.totalPaise).toBe(300_000);

    const unknown = await call(boss, 'get', '/preview', undefined, {
      userId: randomUUID(),
      month: '2026-03',
    });
    expect(unknown.status).toBe(404);
    const foreign = await call(boss, 'get', '/preview', undefined, {
      userId: otherAgencyPerson.id,
      month: '2026-03',
    });
    expect(foreign.status).toBe(404);
    const none = await call(boss, 'get', '/preview', undefined, {
      userId: noSalary.id,
      month: '2026-03',
    });
    expect(none.status).toBe(422);
    expect(
      (
        await call(boss, 'get', '/preview', undefined, {
          userId: salaried.id,
          month: '2026-13',
        })
      ).status,
    ).toBe(400);
    expect(
      (await call(boss, 'get', '/preview', undefined, { month: '2026-03' }))
        .status,
    ).toBe(400);
    expect(manager.id).toBeTruthy();
    expect(recruiter.id).toBeTruthy();
  });
});
