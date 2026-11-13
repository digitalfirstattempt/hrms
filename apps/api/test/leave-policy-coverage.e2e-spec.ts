import { randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { ROLES } from '@fa/shared';
import request from 'supertest';
import { baseAllowance, carriedDays } from './../src/leave-policy/allowance.js';
import {
  actionOf,
  describeChange,
} from './../src/leave-policy/change-lines.js';
import { PrismaService } from './../src/prisma/prisma.service.js';
import {
  type TestUser,
  bootApp,
  createDeepa,
  deleteAgencySubscriptions,
  sessionFor,
  userIds,
} from './helpers.js';

const base = (over: object = {}) => ({
  yearlyAllowanceDays: 12,
  carryForwardDays: 0,
  prorateFirstYear: false,
  ...over,
});

describe('Leave policy: pure rules (e2e suite)', () => {
  it('describes what a log row changed, for every subject and every field', () => {
    expect(actionOf(null, { a: 1 })).toBe('CREATED');
    expect(actionOf(undefined, {})).toBe('CREATED');
    expect(actionOf({}, null)).toBe('DELETED');
    expect(actionOf({}, {})).toBe('UPDATED');

    expect(describeChange('HOLIDAY', null, { date: 'x' })).toEqual([]);
    expect(describeChange('WEEKLY_OFF', null, { names: ['Sunday'] })).toEqual([
      'Now Sunday',
    ]);
    expect(
      describeChange(
        'WEEKLY_OFF',
        { names: ['Sunday'] },
        { names: ['Saturday', 'Sunday'] },
      ),
    ).toEqual(['Now Saturday, Sunday (was Sunday)']);
    expect(
      describeChange('WEEKLY_OFF', { names: [1] }, { names: [1] }),
    ).toEqual([]);
    expect(describeChange('WEEKLY_OFF', 'bad', 'bad')).toEqual([]);
    expect(describeChange('LEAVE_TYPE', { name: 'x' }, null)).toEqual([]);
    expect(describeChange('LEAVE_TYPE', null, 'text')).toEqual([]);
    expect(describeChange('LEAVE_TYPE', null, [1])).toEqual([]);

    // A new type: every setting is a line.
    expect(
      describeChange('LEAVE_TYPE', null, {
        name: 'Casual',
        paid: true,
        yearlyAllowanceDays: 1,
        carryForwardDays: 3,
        prorateFirstYear: true,
        appliesToEmployeeTypes: ['INTERN', 'FULL_TIME', 'NOPE'],
      }),
    ).toEqual([
      'Paid',
      '1 day a year',
      'Carries up to 3 days into the next year',
      'First year is pro-rated',
      expect.stringMatching(/^For .* only$/),
    ]);
    expect(describeChange('LEAVE_TYPE', undefined, { paid: false })).toEqual([
      'Unpaid',
      'No yearly limit',
    ]);

    const from = {
      name: 'Casual',
      paid: true,
      yearlyAllowanceDays: 12,
      carryForwardDays: 0,
      prorateFirstYear: false,
      appliesToEmployeeTypes: [],
      active: true,
    };
    expect(
      describeChange('LEAVE_TYPE', from, {
        name: 'Sick',
        paid: false,
        yearlyAllowanceDays: null,
        carryForwardDays: 2,
        prorateFirstYear: true,
        appliesToEmployeeTypes: ['INTERN'],
        active: false,
      }),
    ).toEqual([
      'Name changed from Casual to Sick',
      'Changed from paid to unpaid',
      'Yearly allowance changed from 12 days to no limit',
      'Carry-forward changed from none to up to 2 days',
      'First year is now pro-rated',
      expect.stringContaining('(was every employee type)'),
      'Retired',
    ]);
    expect(
      describeChange(
        'LEAVE_TYPE',
        {
          ...from,
          paid: false,
          yearlyAllowanceDays: null,
          carryForwardDays: 2,
          prorateFirstYear: true,
          active: false,
        },
        from,
      ),
    ).toEqual([
      'Changed from unpaid to paid',
      'Yearly allowance changed from no limit to 12 days',
      'Carry-forward changed from up to 2 days to none',
      'First year is no longer pro-rated',
      'Back in use',
    ]);
    // Rows older than T-762 lack the last fields: defaults fill in, nothing is reported as moved.
    expect(
      describeChange(
        'LEAVE_TYPE',
        { name: 'Old', paid: true },
        { name: 'Old', paid: true },
      ),
    ).toEqual([]);
    expect(
      describeChange('LEAVE_TYPE', {}, { name: 'Old', paid: true }),
    ).toEqual(['Name changed from  to Old', 'Changed from unpaid to paid']);
  });

  it('works out the allowance and what carries over', () => {
    const rule = {
      yearlyAllowanceDays: 12,
      carryForwardDays: 5,
      prorateFirstYear: true,
    };
    expect(
      baseAllowance({ ...rule, yearlyAllowanceDays: null }, 2026, null),
    ).toBeNull();
    expect(baseAllowance(rule, 2026, null)).toBe(12);
    expect(baseAllowance(rule, 2026, '2025-05-01')).toBe(12);
    expect(
      baseAllowance({ ...rule, prorateFirstYear: false }, 2026, '2026-05-01'),
    ).toBe(12);
    expect(baseAllowance(rule, 2026, '2026-07-15')).toBe(6);
    expect(carriedDays({ ...rule, carryForwardDays: 0 }, 2026, null, 0)).toBe(
      0,
    );
    expect(carriedDays(rule, 2026, '2026-02-01', 0)).toBe(0);
    expect(carriedDays(rule, 2026, '2027-02-01', 0)).toBe(0);
    expect(
      carriedDays({ ...rule, yearlyAllowanceDays: null }, 2026, null, 0),
    ).toBe(0);
    expect(carriedDays(rule, 2026, '2020-01-01', 9)).toBe(3);
    expect(carriedDays(rule, 2026, '2020-01-01', 2)).toBe(5);
    expect(carriedDays(rule, 2026, null, 20)).toBe(0);
  });
});

describe('Leave policy: branches (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let agencyId: string;
  let boss: TestUser;
  let manager: TestUser;
  let accounts: TestUser;
  let tl: TestUser;
  let recruiter: TestUser;

  const http = () => request(app.getHttpServer());
  const call = async (
    user: TestUser,
    method: 'get' | 'post' | 'patch' | 'put' | 'delete',
    path: string,
    body?: object,
  ) => {
    const req = http()
      [method](`/api/v1/leave-policy${path}`)
      .set('Cookie', await sessionFor(user))
      .set('X-Requested-With', 'fetch');
    return body ? req.send(body) : req;
  };

  beforeAll(async () => {
    ({ app, prisma } = await bootApp());
    const agency = await prisma.agency.create({
      data: { name: 'Deepa Leave Staffing' },
      select: { id: true },
    });
    agencyId = agency.id;
    const mk = (role: (typeof ROLES)[number], to: string | null) =>
      createDeepa(role, to, { agencyId });
    boss = await mk('BOSS', null);
    manager = await mk('MANAGER', boss.id);
    accounts = await mk('ACCOUNTS', manager.id);
    tl = await mk('TL', manager.id);
    recruiter = await mk('RECRUITER', tl.id);
  });

  afterAll(async () => {
    await prisma.leavePolicyChange.deleteMany({ where: { agencyId } });
    await prisma.holiday.deleteMany({ where: { agencyId } });
    await prisma.leavePolicy.deleteMany({ where: { agencyId } });
    await prisma.leaveType.deleteMany({ where: { agencyId } });
    for (const role of [...ROLES].reverse()) {
      await prisma.user.deleteMany({
        where: { id: { in: userIds }, role, reportsToId: { not: null } },
      });
    }
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await deleteAgencySubscriptions(prisma, [agencyId]);
    await prisma.agency.delete({ where: { id: agencyId } });
    await app.close();
  });

  it('is the Owner’s alone: 401 without a session, 403 to every other role', async () => {
    const id = randomUUID();
    const routes: [
      'get' | 'post' | 'patch' | 'put' | 'delete',
      string,
      object?,
    ][] = [
      ['get', '/types'],
      ['post', '/types', { name: 'X', paid: true }],
      ['patch', `/types/${id}`, { name: 'Y' }],
      ['get', '/changes'],
      ['get', '/holidays'],
      ['post', '/holidays', { date: '2030-01-01', name: 'X' }],
      ['delete', `/holidays/${id}`],
      ['get', '/weekly-offs'],
      ['put', '/weekly-offs', { days: [0] }],
    ];
    for (const [method, path, body] of routes) {
      const anon = await http()
        [method](`/api/v1/leave-policy${path}`)
        .set('X-Requested-With', 'fetch')
        .send(body);
      expect(anon.status, `${method} ${path}`).toBe(401);
      for (const who of [manager, accounts, tl, recruiter]) {
        const res = await call(who, method, path, body);
        expect(res.status, `${method} ${path}`).toBe(403);
      }
    }
  });

  it('creates and edits leave types under every rule, logging each change', async () => {
    const bad = (body: object) => call(boss, 'post', '/types', body);
    expect((await bad({ name: '', paid: true })).status).toBe(400);
    expect((await bad({ name: 'X' })).status).toBe(400);
    expect(
      (await bad({ name: 'X', paid: true, yearlyAllowanceDays: 0 })).status,
    ).toBe(400);
    expect(
      (await bad({ name: 'X', paid: true, yearlyAllowanceDays: 400 })).status,
    ).toBe(400);
    expect(
      (await bad({ name: 'X', paid: true, appliesToEmployeeTypes: ['A'] }))
        .status,
    ).toBe(400);
    expect(
      (
        await bad({
          name: 'X',
          paid: true,
          appliesToEmployeeTypes: ['INTERN', 'INTERN'],
        })
      ).status,
    ).toBe(400);
    const unpaidCap = await bad({
      name: 'X',
      paid: false,
      yearlyAllowanceDays: 3,
    });
    expect(unpaidCap.status).toBe(400);
    expect(unpaidCap.body.message).toContain(
      'Unpaid leave has no yearly allowance',
    );
    const orphanCarry = await bad({
      name: 'X',
      paid: true,
      carryForwardDays: 2,
    });
    expect(orphanCarry.status).toBe(400);
    expect(orphanCarry.body.message).toContain('need a yearly allowance');
    const bigCarry = await bad({
      name: 'X',
      paid: true,
      yearlyAllowanceDays: 5,
      carryForwardDays: 6,
    });
    expect(bigCarry.status).toBe(400);
    expect(bigCarry.body.message).toBe(
      'Carry-forward can not be more than the yearly allowance.',
    );

    const casual = await bad({
      name: 'Casual leave',
      paid: true,
      ...base({ carryForwardDays: 3, prorateFirstYear: true }),
      appliesToEmployeeTypes: ['INTERN', 'FULL_TIME'],
    });
    expect(casual.status, JSON.stringify(casual.body)).toBe(201);
    expect(casual.body.appliesToEmployeeTypes).toEqual(['FULL_TIME', 'INTERN']);
    const dup = await bad({ name: 'casual LEAVE', paid: true });
    expect(dup.status).toBe(409);
    const unpaid = await bad({ name: 'Unpaid leave', paid: false });
    expect(unpaid.status).toBe(201);
    expect(unpaid.body).toMatchObject({
      yearlyAllowanceDays: null,
      carryForwardDays: 0,
      prorateFirstYear: false,
      appliesToEmployeeTypes: [],
      active: true,
    });

    const edit = (id: string, body: object) =>
      call(boss, 'patch', `/types/${id}`, body);
    expect((await edit(randomUUID(), { name: 'Z' })).status).toBe(404);
    expect((await edit(casual.body.id, { name: 'Unpaid leave' })).status).toBe(
      409,
    );
    expect((await edit(casual.body.id, { active: 'no' })).status).toBe(400);
    expect(
      (await edit(unpaid.body.id, { yearlyAllowanceDays: 5 })).status,
    ).toBe(400);
    expect((await edit(unpaid.body.id, { carryForwardDays: 1 })).status).toBe(
      400,
    );

    const before = await prisma.leavePolicyChange.count({
      where: { agencyId },
    });
    const same = await edit(casual.body.id, {
      name: 'Casual leave',
      active: true,
    });
    expect(same.status).toBe(200);
    expect(await prisma.leavePolicyChange.count({ where: { agencyId } })).toBe(
      before,
    );

    // Making a paid type unpaid drops its cap, carry-forward and pro-rating with it.
    const unpaidNow = await edit(casual.body.id, { paid: false });
    expect(unpaidNow.status, JSON.stringify(unpaidNow.body)).toBe(200);
    expect(unpaidNow.body).toMatchObject({
      paid: false,
      yearlyAllowanceDays: null,
      carryForwardDays: 0,
      prorateFirstYear: false,
    });
    const paidAgain = await edit(casual.body.id, {
      paid: true,
      yearlyAllowanceDays: 10,
      carryForwardDays: 2,
      prorateFirstYear: true,
      appliesToEmployeeTypes: [],
      name: 'Casual days',
      active: false,
    });
    expect(paidAgain.status, JSON.stringify(paidAgain.body)).toBe(200);
    expect(paidAgain.body).toMatchObject({
      name: 'Casual days',
      active: false,
      appliesToEmployeeTypes: [],
    });
    const cleared = await edit(casual.body.id, {
      carryForwardDays: null,
      prorateFirstYear: null,
      appliesToEmployeeTypes: null,
    });
    expect(cleared.status).toBe(200);
    expect(cleared.body).toMatchObject({
      carryForwardDays: 0,
      prorateFirstYear: false,
    });
    const keepsCap = await edit(casual.body.id, { yearlyAllowanceDays: null });
    expect(keepsCap.status).toBe(200);
    expect(keepsCap.body.yearlyAllowanceDays).toBeNull();

    const log = await call(
      boss,
      'get',
      '/changes?subject=LEAVE_TYPE&pageSize=50',
    );
    expect(log.status).toBe(200);
    expect(log.body.total).toBeGreaterThanOrEqual(6);
    const created = log.body.items.find(
      (i: { action: string; label: string }) =>
        i.action === 'CREATED' && i.label === 'Casual leave',
    );
    expect(created.details).toContain('Paid');
    expect(created.changedBy.id).toBe(boss.id);
    const updated = log.body.items.find((i: { details: string[] }) =>
      i.details.some((d) => d === 'Retired'),
    );
    expect(updated.action).toBe('UPDATED');

    const list = await call(boss, 'get', '/types?active=false&q=casual');
    expect(list.body.items.map((i: { id: string }) => i.id)).toEqual([
      casual.body.id,
    ]);
    const live = await call(boss, 'get', '/types?active=true');
    expect(live.body.items.map((i: { id: string }) => i.id)).toEqual([
      unpaid.body.id,
    ]);
    expect((await call(boss, 'get', '/types?active=maybe')).status).toBe(400);
  });

  it('keeps holidays one per date, lists by year and name, and removes them with a log row', async () => {
    const add = (body: object) => call(boss, 'post', '/holidays', body);
    expect((await add({ date: '2030-02-30', name: 'X' })).status).toBe(400);
    expect((await add({ date: '30-01-2030', name: 'X' })).status).toBe(400);
    expect((await add({ date: '2030-01-30', name: '' })).status).toBe(400);
    const made = await add({ date: '2030-10-20', name: 'Deepa Diwali' });
    expect(made.status).toBe(201);
    const second = await add({
      date: '2031-01-26',
      name: 'Deepa Republic Day',
    });
    expect(second.status).toBe(201);
    const dup = await add({ date: '2030-10-20', name: 'Again' });
    expect(dup.status).toBe(409);
    expect(dup.body.message).toContain('is already a holiday (Deepa Diwali)');

    const year = await call(boss, 'get', '/holidays?year=2030');
    expect(year.body.items.map((i: { name: string }) => i.name)).toEqual([
      'Deepa Diwali',
    ]);
    const named = await call(boss, 'get', '/holidays?q=republic');
    expect(named.body.total).toBe(1);
    expect((await call(boss, 'get', '/holidays?year=1999')).status).toBe(400);

    expect(
      (await call(boss, 'delete', `/holidays/${randomUUID()}`)).status,
    ).toBe(404);
    expect((await call(boss, 'delete', '/holidays/nope')).status).toBe(400);
    const gone = await call(boss, 'delete', `/holidays/${made.body.id}`);
    expect(gone.status).toBe(204);
    expect(
      await prisma.holiday.count({ where: { agencyId, id: made.body.id } }),
    ).toBe(0);
    const log = await call(boss, 'get', '/changes?subject=HOLIDAY&q=diwali');
    expect(
      log.body.items.map((i: { action: string }) => i.action).sort(),
    ).toEqual(['CREATED', 'DELETED']);
    expect((await call(boss, 'get', '/changes?subject=NOPE')).status).toBe(400);
  });

  it('sets weekly offs: defaults first, a real change logged, the same set writes nothing', async () => {
    const first = await call(boss, 'get', '/weekly-offs');
    expect(first.body).toMatchObject({ updatedAt: null, updatedBy: null });
    expect(
      (await call(boss, 'put', '/weekly-offs', { days: [0, 1, 2, 3, 4, 5, 6] }))
        .status,
    ).toBe(400);
    expect(
      (await call(boss, 'put', '/weekly-offs', { days: [7] })).status,
    ).toBe(400);
    expect(
      (await call(boss, 'put', '/weekly-offs', { days: [1, 1] })).status,
    ).toBe(400);
    // Setting exactly the default first time still stores the row, with no change logged.
    const defaults = first.body.days as number[];
    const same = await call(boss, 'put', '/weekly-offs', {
      days: [...defaults].reverse(),
    });
    expect(same.status).toBe(200);
    expect(same.body.updatedBy.id).toBe(boss.id);
    expect(
      await prisma.leavePolicyChange.count({
        where: { agencyId, subject: 'WEEKLY_OFF' },
      }),
    ).toBe(0);
    const again = await call(boss, 'put', '/weekly-offs', { days: defaults });
    expect(again.status).toBe(200);
    expect(
      await prisma.leavePolicyChange.count({
        where: { agencyId, subject: 'WEEKLY_OFF' },
      }),
    ).toBe(0);
    const changed = await call(boss, 'put', '/weekly-offs', { days: [6, 0] });
    expect(changed.body.days).toEqual([0, 6]);
    const log = await call(boss, 'get', '/changes?subject=WEEKLY_OFF');
    expect(log.body.total).toBe(1);
    expect(log.body.items[0].details[0]).toMatch(
      /^Now Sunday, Saturday \(was /,
    );
  });
});
