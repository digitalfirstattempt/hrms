import { BOOTSTRAP_AGENCY_ID } from './../src/common/agency.js';
import { randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { ROLES } from '@fa/shared';
import request from 'supertest';
import { toDbDate } from './../src/common/date-only.js';
import { PrismaService } from './../src/prisma/prisma.service.js';
import {
  type TestUser,
  bootApp,
  createDeepa,
  sessionFor,
  userIds,
} from './helpers.js';

/**
 * A month long past, so the run can't touch real dev payslips. People created by other spec files
 * running at the same time (no joining date) are paid by it too; `run` deletes their payslips at once.
 */
const MONTH = '2001-01';
const MONTH_DATE = new Date('2001-01-01T00:00:00.000Z');
/** The void tests (T-507) run payroll for their own month, so they don't change the one above. */
const VOID_MONTH = '2001-03';
const VOID_MONTH_DATE = new Date('2001-03-01T00:00:00.000Z');
/** The deduction tests (T-505, D-077) run payroll for their own months. */
const DED_MONTH = '2001-05';
const DED_MONTH_DATE = new Date('2001-05-01T00:00:00.000Z');
const NEG_MONTH = '2001-06';
const NEG_MONTH_DATE = new Date('2001-06-01T00:00:00.000Z');
/** The earning tests (T-750, D-083) run payroll for their own months. */
const EARN_MONTH = '2001-07';
const EARN_MONTH_DATE = new Date('2001-07-01T00:00:00.000Z');
const EARN_NEG_MONTH = '2001-08';
const EARN_NEG_MONTH_DATE = new Date('2001-08-01T00:00:00.000Z');
/** The unpaid-leave tests (T-761, D-084) run payroll for their own month: 25 working days with Sunday off. */
const UNPAID_PREFIX = 'Unpaid e2e ';
const LEAVE_MONTH = '2001-09';
const LEAVE_MONTH_DATE = new Date('2001-09-01T00:00:00.000Z');
/** The deduction override tests (T-752, D-085) run payroll for their own month. */
const OVR_MONTH = '2001-11';
const OVR_MONTH_DATE = new Date('2001-11-01T00:00:00.000Z');
/** The employer contribution tests (T-754, D-086) run payroll for their own month. */
const EMP_MONTH = '2001-12';
const EMP_MONTH_DATE = new Date('2001-12-01T00:00:00.000Z');
/** The weekly payroll tests (T-506, D-093): two Mondays of one month, 7 and 14 January 2002. */
const WEEK_MONTH_DATE = new Date('2002-01-01T00:00:00.000Z');
const WEEK_1 = '2002-01-07';
const WEEK_2 = '2002-01-14';
/** A third Monday, for the joiner and leaver tests, and the month that has weekly payslips beside monthly ones. */
const WEEK_3 = '2002-01-21';
/** Months of the later weekly tests: a monthly run beside weekly payslips, the cost report, a void, a race. */
const WEEK_FEB_DATE = new Date('2002-02-01T00:00:00.000Z');
const WEEK_MAR_DATE = new Date('2002-03-01T00:00:00.000Z');
const WEEK_AUG_DATE = new Date('2002-08-01T00:00:00.000Z');
/** Weekly components (T-521, D-101): the five Mondays of March 2004, and a week of April 2004 for unpaid leave. */
const COMPONENT_WEEKS = [
  '2004-03-01',
  '2004-03-08',
  '2004-03-15',
  '2004-03-22',
  '2004-03-29',
];
const COMPONENT_MONTH_DATE = new Date('2004-03-01T00:00:00.000Z');
const LEAVE_WEEK = '2004-04-05';
const LEAVE_WEEK_MONTH_DATE = new Date('2004-04-01T00:00:00.000Z');

const SETTLED_MONTH = '2005-05';
const SETTLED_MONTH_DATE = new Date('2005-05-01T00:00:00.000Z');

describe('Payroll (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;

  const http = () => request(app.getHttpServer());

  async function run(user: TestUser, body: object = { month: MONTH }) {
    const res = await http()
      .post('/api/v1/payslips/run')
      .set('Cookie', await sessionFor(user))
      .set('X-Requested-With', 'fetch')
      .send(body);
    // Payslips the run wrote for other spec files' people go at once, so their cleanup isn't blocked.
    const others = {
      month: {
        in: [
          MONTH_DATE,
          VOID_MONTH_DATE,
          DED_MONTH_DATE,
          NEG_MONTH_DATE,
          EARN_MONTH_DATE,
          EARN_NEG_MONTH_DATE,
          LEAVE_MONTH_DATE,
          OVR_MONTH_DATE,
          EMP_MONTH_DATE,
          WEEK_MONTH_DATE,
          WEEK_FEB_DATE,
          WEEK_MAR_DATE,
          WEEK_AUG_DATE,
          COMPONENT_MONTH_DATE,
          LEAVE_WEEK_MONTH_DATE,
        ],
      },
      userId: { notIn: userIds },
    };
    await prisma.payslipDeduction.deleteMany({ where: { payslip: others } });
    await prisma.payslipEarning.deleteMany({ where: { payslip: others } });
    await prisma.payslipEmployerContribution.deleteMany({
      where: { payslip: others },
    });
    await prisma.payslip.deleteMany({ where: others });
    return res;
  }

  let boss: TestUser;
  let manager: TestUser;
  let accounts: TestUser;
  let recruiter: TestUser;
  let unsalaried: TestUser;
  let weekly: TestUser;
  let notJoined: TestUser;
  let payslipId: string;

  beforeAll(async () => {
    ({ app, prisma } = await bootApp());

    boss = await createDeepa('BOSS');
    manager = await createDeepa('MANAGER', boss.id);
    accounts = await createDeepa('ACCOUNTS', manager.id);
    recruiter = await createDeepa('RECRUITER', manager.id, {
      salaryPaise: 3_512_345,
      joiningDate: toDbDate('2000-06-01'),
    });
    unsalaried = await createDeepa('RECRUITER', manager.id, {
      joiningDate: toDbDate('2000-06-01'),
    });
    weekly = await createDeepa('RECRUITER', manager.id, {
      salaryPaise: 500_000,
      joiningDate: toDbDate('2000-06-01'),
      paymentFrequency: 'WEEKLY',
    });
    notJoined = await createDeepa('RECRUITER', manager.id, {
      salaryPaise: 500_000,
      joiningDate: toDbDate('2001-02-01'),
    });

    const res = await run(accounts);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const slip = await prisma.payslip.findFirst({
      where: { userId: recruiter.id, month: MONTH_DATE },
      select: { id: true },
    });
    payslipId = slip!.id;
  });

  afterAll(async () => {
    const heldClients = { createdById: { in: userIds } };
    await prisma.deploymentSettlement.deleteMany({
      where: { createdById: { in: userIds } },
    });
    await prisma.employeeDeployment.deleteMany({
      where: { client: heldClients },
    });
    await prisma.client.deleteMany({ where: heldClients });
    await prisma.payslipVoid.deleteMany({
      where: { voidedById: { in: userIds } },
    });
    const mine = {
      OR: [{ userId: { in: userIds } }, { generatedById: { in: userIds } }],
    };
    await prisma.leaveStatusChange.deleteMany({
      where: { leaveRequest: { userId: { in: userIds } } },
    });
    await prisma.leaveRequest.deleteMany({
      where: { userId: { in: userIds } },
    });
    await prisma.leaveType.deleteMany({
      where: { name: { startsWith: UNPAID_PREFIX } },
    });
    await prisma.payslipDeduction.deleteMany({ where: { payslip: mine } });
    await prisma.payslipEarning.deleteMany({ where: { payslip: mine } });
    await prisma.payslipEmployerContribution.deleteMany({
      where: { payslip: mine },
    });
    await prisma.payslip.deleteMany({ where: mine });
    await prisma.deductionOverrideChange.deleteMany({
      where: { changedById: { in: userIds } },
    });
    await prisma.deductionOverride.deleteMany({
      where: { createdById: { in: userIds } },
    });
    await prisma.deductionComponentChange.deleteMany({
      where: { changedById: { in: userIds } },
    });
    await prisma.deductionComponent.deleteMany({
      where: { createdById: { in: userIds } },
    });
    await prisma.employerContributionComponentChange.deleteMany({
      where: { changedById: { in: userIds } },
    });
    await prisma.employerContributionComponent.deleteMany({
      where: { createdById: { in: userIds } },
    });
    await prisma.earningComponentChange.deleteMany({
      where: { changedById: { in: userIds } },
    });
    await prisma.earningComponent.deleteMany({
      where: { createdById: { in: userIds } },
    });
    for (const role of [...ROLES].reverse()) {
      await prisma.user.deleteMany({
        where: { id: { in: userIds }, role, reportsToId: { not: null } },
      });
    }
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await app.close();
  });

  describe('POST /payslips/run', () => {
    it('paid the salaried monthly recruiter, and nobody weekly, unsalaried or not yet joined', async () => {
      const slips = await prisma.payslip.findMany({
        where: { userId: { in: userIds } },
        select: { userId: true, grossPaise: true, generatedById: true },
      });
      expect(slips).toEqual([
        {
          userId: recruiter.id,
          grossPaise: 3_512_345,
          generatedById: accounts.id,
        },
      ]);
      for (const id of [unsalaried.id, weekly.id, notJoined.id]) {
        expect(slips.some((s) => s.userId === id)).toBe(false);
      }
    });

    it('running again adds nothing for people already paid (200)', async () => {
      const res = await run(boss);
      expect(res.status).toBe(200);
      expect(res.body.month).toBe(MONTH);
      expect(res.body.alreadyGenerated).toBeGreaterThanOrEqual(1);
      // The unsalaried recruiter is counted (others' people may be too).
      expect(res.body.missingSalary).toBeGreaterThanOrEqual(1);
      expect(
        await prisma.payslip.count({ where: { userId: recruiter.id } }),
      ).toBe(1);
    });

    it.each([
      [{ month: '2001-13' }],
      [{ month: '2001-1' }],
      [{}],
      [{ month: MONTH, extra: true }],
    ])('rejects a bad body %j (400)', async (body) => {
      const res = await run(accounts, body);
      expect(res.status).toBe(400);
    });

    it("rejects a month that hasn't started (400)", async () => {
      const res = await run(accounts, { month: '2999-01' });
      expect(res.status).toBe(400);
      expect(res.body.message).toBe(
        "You can't run payroll for a month that hasn't started.",
      );
    });

    it.each<[string, () => TestUser]>([
      ['Manager', () => manager],
      ['Recruiter', () => recruiter],
    ])('refuses a %s (403)', async (_, who) => {
      const res = await run(who());
      expect(res.status).toBe(403);
    });
  });

  describe('GET /payslips', () => {
    it('Accounts lists the month with the employee and the total (200)', async () => {
      const emailPart = recruiter.email.slice(6, 42);
      const res = await http()
        .get('/api/v1/payslips')
        .query({ month: MONTH, q: emailPart })
        .set('Cookie', await sessionFor(accounts))
        .expect(200);
      expect(res.body).toMatchObject({
        total: 1,
        page: 1,
        totalGrossPaise: 3_512_345,
      });
      expect(res.body.items[0]).toMatchObject({
        id: payslipId,
        month: MONTH,
        grossPaise: 3_512_345,
        employee: {
          id: recruiter.id,
          role: 'RECRUITER',
          joiningDate: '2000-06-01',
          paymentFrequency: 'MONTHLY',
        },
        generatedBy: { id: accounts.id, role: 'ACCOUNTS' },
      });
    });

    it('rejects a bad month filter (400)', async () => {
      await http()
        .get('/api/v1/payslips')
        .query({ month: 'October' })
        .set('Cookie', await sessionFor(accounts))
        .expect(400);
    });

    it.each<[string, () => TestUser]>([
      ['Manager', () => manager],
      ['Recruiter', () => recruiter],
    ])('refuses a %s, even for their own payslip (403)', async (_, who) => {
      await http()
        .get('/api/v1/payslips')
        .set('Cookie', await sessionFor(who()))
        .expect(403);
    });
  });

  describe('GET /payslips/:id', () => {
    it('the Owner reads a payslip (200)', async () => {
      const res = await http()
        .get(`/api/v1/payslips/${payslipId}`)
        .set('Cookie', await sessionFor(boss))
        .expect(200);
      expect(res.body.employee.id).toBe(recruiter.id);
    });

    it('is 404 for an unknown id and 400 for a bad one', async () => {
      const cookie = await sessionFor(boss);
      await http()
        .get(`/api/v1/payslips/${randomUUID()}`)
        .set('Cookie', cookie)
        .expect(404);
      await http()
        .get('/api/v1/payslips/not-a-uuid')
        .set('Cookie', cookie)
        .expect(400);
    });
  });

  describe('GET /payslips/:id/pdf', () => {
    it('downloads the payslip as a PDF attachment (200)', async () => {
      const res = await http()
        .get(`/api/v1/payslips/${payslipId}/pdf`)
        .set('Cookie', await sessionFor(accounts))
        // A binary body arrives as a Buffer.
        .responseType('blob')
        .expect(200);
      expect(res.headers['content-type']).toBe('application/pdf');
      expect(res.headers['content-disposition']).toMatch(
        /^attachment; filename="payslip-PAY-\d{4,}-2001-01\.pdf"/,
      );
      const body = res.body as Buffer;
      expect(Number(res.headers['content-length'])).toBe(body.length);
      const text = body.toString('latin1');
      expect(text.startsWith('%PDF-1.4')).toBe(true);
      expect(text).toContain('(Payslip for January 2001)');
      expect(text).toContain('(INR 35,123.45)');
    });

    it('refuses the employee themselves (403) and is 404 for an unknown payslip', async () => {
      await http()
        .get(`/api/v1/payslips/${payslipId}/pdf`)
        .set('Cookie', await sessionFor(recruiter))
        .expect(403);
      await http()
        .get(`/api/v1/payslips/${randomUUID()}/pdf`)
        .set('Cookie', await sessionFor(accounts))
        .expect(404);
    });
  });

  describe('POST /payslips/:id/void', () => {
    const REASON = 'Salary was raised before the run.';
    const voidSlip = async (user: TestUser, id: string, body: object) =>
      http()
        .post(`/api/v1/payslips/${id}/void`)
        .set('Cookie', await sessionFor(user))
        .set('X-Requested-With', 'fetch')
        .send(body);

    it('a voided payslip is hidden and the next run writes a new one with the current salary', async () => {
      const deepa = await createDeepa('RECRUITER', manager.id, {
        salaryPaise: 2_000_000,
        joiningDate: toDbDate('2000-06-01'),
      });
      expect((await run(accounts, { month: VOID_MONTH })).status).toBe(200);
      const wrong = await prisma.payslip.findFirstOrThrow({
        where: { userId: deepa.id, month: VOID_MONTH_DATE },
        select: { id: true, code: true },
      });

      const voided = await voidSlip(accounts, wrong.id, {
        reason: ` ${REASON} `,
      });
      expect(voided.status, JSON.stringify(voided.body)).toBe(200);
      expect(voided.body).toMatchObject({
        code: wrong.code,
        month: VOID_MONTH,
        grossPaise: 2_000_000,
        reason: REASON,
        voidedBy: { id: accounts.id, role: 'ACCOUNTS' },
      });

      // Hidden from the list, the detail and the PDF.
      const cookie = await sessionFor(accounts);
      const list = await http()
        .get('/api/v1/payslips')
        .query({ month: VOID_MONTH, q: deepa.email.slice(6, 42) })
        .set('Cookie', cookie)
        .expect(200);
      expect(list.body).toMatchObject({ total: 0, totalGrossPaise: 0 });
      await http()
        .get(`/api/v1/payslips/${wrong.id}`)
        .set('Cookie', cookie)
        .expect(404);
      await http()
        .get(`/api/v1/payslips/${wrong.id}/pdf`)
        .set('Cookie', cookie)
        .expect(404);

      // Voiding it again is a conflict.
      const again = await voidSlip(boss, wrong.id, { reason: REASON });
      expect(again.status).toBe(409);
      expect(again.body.message).toBe('This payslip is already void.');

      // The salary is corrected, and the next run re-issues the payslip from it.
      await prisma.user.update({
        where: { id: deepa.id },
        data: { salaryPaise: 2_500_000 },
      });
      const rerun = await run(boss, { month: VOID_MONTH });
      expect(rerun.status).toBe(200);
      expect(rerun.body.created).toBeGreaterThanOrEqual(1);

      const reissued = await http()
        .get('/api/v1/payslips')
        .query({ month: VOID_MONTH, q: deepa.email.slice(6, 42) })
        .set('Cookie', cookie)
        .expect(200);
      expect(reissued.body.total).toBe(1);
      expect(reissued.body.items[0]).toMatchObject({
        grossPaise: 2_500_000,
        generatedBy: { id: boss.id },
        replaces: {
          code: wrong.code,
          grossPaise: 2_000_000,
          reason: REASON,
          voidedBy: { id: accounts.id },
        },
      });
      expect(reissued.body.items[0].id).not.toBe(wrong.id);

      // The audit row: who, when, from (the voided payslip), to (its replacement).
      const audit = await prisma.payslipVoid.findUniqueOrThrow({
        where: { payslipId: wrong.id },
        select: { voidedById: true, replacementId: true, createdAt: true },
      });
      expect(audit).toMatchObject({
        voidedById: accounts.id,
        replacementId: reissued.body.items[0].id,
      });
      const archived = await prisma.payslip.findUniqueOrThrow({
        where: { id: wrong.id },
        select: { archivedAt: true },
      });
      expect(archived.archivedAt).toEqual(audit.createdAt);
    });

    it.each([
      [{}],
      [{ reason: '   ' }],
      [{ reason: 'x'.repeat(501) }],
      [{ reason: REASON, extra: 1 }],
    ])('rejects a bad body %j (400)', async (body) => {
      const res = await voidSlip(accounts, payslipId, body);
      expect(res.status).toBe(400);
    });

    it('is 404 for an unknown payslip and 400 for a bad id', async () => {
      expect(
        (await voidSlip(boss, randomUUID(), { reason: REASON })).status,
      ).toBe(404);
      expect(
        (await voidSlip(boss, 'not-a-uuid', { reason: REASON })).status,
      ).toBe(400);
    });

    it.each<[string, () => TestUser]>([
      ['Manager', () => manager],
      ['Recruiter', () => recruiter],
    ])('refuses a %s (403) and leaves the payslip in force', async (_, who) => {
      const res = await voidSlip(who(), payslipId, { reason: REASON });
      expect(res.status).toBe(403);
      const slip = await prisma.payslip.findUniqueOrThrow({
        where: { id: payslipId },
        select: { archivedAt: true },
      });
      expect(slip.archivedAt).toBeNull();
    });
  });

  describe('deductions (T-505, D-077)', () => {
    const asJson = async (user: TestUser) => ({
      Cookie: await sessionFor(user),
      'X-Requested-With': 'fetch',
    });
    const components = async (
      user: TestUser,
      method: 'get' | 'post' | 'patch',
      path = '',
      body?: object,
    ) => {
      const req = http()[method](`/api/v1/deduction-components${path}`);
      req.set(await asJson(user));
      return body ? req.send(body) : req;
    };
    const PF = {
      name: 'Provident fund',
      kind: 'PERCENT_OF_GROSS',
      value: 1200,
      capPaise: 180_000,
      sortOrder: 0,
    };
    const PT = {
      name: 'Professional tax',
      kind: 'FLAT_PAISE',
      value: 20_000,
      sortOrder: 1,
    };

    // Components are global, so each test archives its own before the next payroll run anywhere.
    afterEach(async () => {
      await prisma.deductionComponent.updateMany({
        where: { createdById: { in: userIds }, archivedAt: null },
        data: { archivedAt: new Date() },
      });
    });

    it.each<[string, () => TestUser]>([
      ['Manager', () => manager],
      ['Accounts', () => accounts],
      ['Recruiter', () => recruiter],
    ])('refuses a %s on every route (403)', async (_, who) => {
      const id = randomUUID();
      expect((await components(who(), 'get')).status).toBe(403);
      expect((await components(who(), 'post', '', PF)).status).toBe(403);
      expect(
        (await components(who(), 'patch', `/${id}`, { value: 5 })).status,
      ).toBe(403);
      expect((await components(who(), 'post', `/${id}/archive`)).status).toBe(
        403,
      );
    });

    it('the Owner adds, edits and archives, each leaving one audit row, and lists them paged', async () => {
      const created = await components(boss, 'post', '', PF);
      expect(created.status, JSON.stringify(created.body)).toBe(201);
      expect(created.body).toMatchObject({ ...PF, active: true });
      const id = created.body.id as string;

      const noop = await components(boss, 'patch', `/${id}`, { value: 1200 });
      expect(noop.status).toBe(200);
      const edited = await components(boss, 'patch', `/${id}`, {
        value: 1250,
        capPaise: null,
      });
      expect(edited.status, JSON.stringify(edited.body)).toBe(200);
      expect(edited.body).toMatchObject({ value: 1250, capPaise: null });

      const list = await components(boss, 'get');
      expect(list.status).toBe(200);
      expect(list.body.items.some((c: { id: string }) => c.id === id)).toBe(
        true,
      );
      expect(list.body).toMatchObject({ page: 1 });

      const archived = await components(boss, 'post', `/${id}/archive`);
      expect(archived.status).toBe(200);
      expect((await components(boss, 'post', `/${id}/archive`)).status).toBe(
        404,
      );
      const after = await components(boss, 'get');
      expect(after.body.items.some((c: { id: string }) => c.id === id)).toBe(
        false,
      );

      const log = await prisma.deductionComponentChange.findMany({
        where: { componentId: id },
        orderBy: { createdAt: 'asc' },
      });
      expect(log.map((c) => c.action)).toEqual([
        'CREATED',
        'UPDATED',
        'ARCHIVED',
      ]);
      expect(log[0]).toMatchObject({ fromValue: null, changedById: boss.id });
      expect(log[1]).toMatchObject({
        fromValue: expect.objectContaining({ value: 1200, capPaise: 180_000 }),
        toValue: expect.objectContaining({ value: 1250, capPaise: null }),
        changedById: boss.id,
      });
    });

    it('validates: 400 for a bad kind, value, cap on a flat amount, 409 for a repeated name', async () => {
      expect(
        (await components(boss, 'post', '', { ...PF, kind: 'OTHER' })).status,
      ).toBe(400);
      expect(
        (await components(boss, 'post', '', { ...PF, value: 0 })).status,
      ).toBe(400);
      const over = await components(boss, 'post', '', { ...PF, value: 10_001 });
      expect(over.status).toBe(400);
      expect(over.body.message).toBe('A percentage can be at most 100%.');
      const capped = await components(boss, 'post', '', { ...PT, capPaise: 5 });
      expect(capped.status).toBe(400);
      expect(
        (await components(boss, 'post', '', { ...PF, extra: 1 })).status,
      ).toBe(400);
      expect((await components(boss, 'post', '', PF)).status).toBe(201);
      expect((await components(boss, 'post', '', PF)).status).toBe(409);
      expect(
        (await components(boss, 'patch', `/${randomUUID()}`, { value: 5 }))
          .status,
      ).toBe(404);
    });

    it('a payslip shows gross, each deduction and net, and a later edit leaves it unchanged', async () => {
      const deepa = await createDeepa('RECRUITER', manager.id, {
        salaryPaise: 3_500_000,
        joiningDate: toDbDate('2000-06-01'),
      });
      const pf = await components(boss, 'post', '', PF);
      const pt = await components(boss, 'post', '', PT);
      expect(pt.status).toBe(201);

      const ran = await run(accounts, { month: DED_MONTH });
      expect(ran.status, JSON.stringify(ran.body)).toBe(200);
      const cookie = await sessionFor(accounts);
      const q = { month: DED_MONTH, q: deepa.email.slice(6, 42) };
      const issued = await http()
        .get('/api/v1/payslips')
        .query(q)
        .set('Cookie', cookie)
        .expect(200);
      const slip = issued.body.items[0];
      // 12% of 35,000.00 = 4,200.00, over the 1,800.00 cap: 1,800.00; plus 200.00.
      expect(slip).toMatchObject({
        grossPaise: 3_500_000,
        deductionsPaise: 200_000,
        netPaise: 3_300_000,
      });
      expect(slip.deductions).toEqual([
        {
          name: 'Provident fund',
          kind: 'PERCENT_OF_GROSS',
          value: 1200,
          capPaise: 180_000,
          amountPaise: 180_000,
          tds: false,
        },
        {
          name: 'Professional tax',
          kind: 'FLAT_PAISE',
          value: 20_000,
          capPaise: null,
          amountPaise: 20_000,
          tds: false,
        },
      ]);
      expect(slip.netPaise).toBe(
        slip.grossPaise -
          slip.deductions.reduce(
            (sum: number, d: { amountPaise: number }) => sum + d.amountPaise,
            0,
          ),
      );

      // The Owner edits one component and archives the other, after the payslip is out.
      await components(boss, 'patch', `/${pf.body.id}`, {
        name: 'Provident fund (new rate)',
        value: 500,
        capPaise: null,
      }).then((r) => expect(r.status).toBe(200));
      await components(boss, 'post', `/${pt.body.id}/archive`).then((r) =>
        expect(r.status).toBe(200),
      );

      const again = await http()
        .get(`/api/v1/payslips/${slip.id}`)
        .set('Cookie', cookie)
        .expect(200);
      expect(again.body).toEqual(slip);

      const pdf = await http()
        .get(`/api/v1/payslips/${slip.id}/pdf`)
        .set('Cookie', cookie)
        .responseType('blob')
        .expect(200);
      const text = (pdf.body as Buffer).toString('latin1');
      expect(text).toContain('(Provident fund)');
      expect(text).toContain('(- INR 1,800.00)');
      expect(text).toContain('(Professional tax)');
      expect(text).toContain('(INR 33,000.00)');
      expect(text).not.toContain('new rate');
    });

    it('refuses a payslip whose net would be negative, names the person, and writes the others', async () => {
      const poor = await createDeepa('RECRUITER', manager.id, {
        name: 'Deepa Lowpay',
        salaryPaise: 10_000,
        joiningDate: toDbDate('2000-06-01'),
      });
      const fine = await createDeepa('RECRUITER', manager.id, {
        salaryPaise: 3_500_000,
        joiningDate: toDbDate('2000-06-01'),
      });
      await components(boss, 'post', '', PT);

      const ran = await run(accounts, { month: NEG_MONTH });
      expect(ran.status, JSON.stringify(ran.body)).toBe(200);
      expect(ran.body.negativeNet).toBeGreaterThanOrEqual(1);
      expect(ran.body.negativeNetPeople).toContain('Deepa Lowpay');
      expect(
        await prisma.payslip.count({
          where: { userId: poor.id, month: NEG_MONTH_DATE },
        }),
      ).toBe(0);
      expect(
        await prisma.payslip.count({
          where: { userId: fine.id, month: NEG_MONTH_DATE },
        }),
      ).toBe(1);
    });

    it('skips a person whose settlement for the month is approved and names them (T-1095, D-1110)', async () => {
      const joined = toDbDate('2000-06-01');
      const gone = await createDeepa('RECRUITER', manager.id, {
        name: 'Deepa Settled',
        salaryPaise: 3_000_000,
        joiningDate: joined,
      });
      const draft = await createDeepa('RECRUITER', manager.id, {
        name: 'Deepa Draft',
        salaryPaise: 3_000_000,
        joiningDate: joined,
      });
      const other = await createDeepa('RECRUITER', manager.id, {
        name: 'Deepa Othermonth',
        salaryPaise: 3_000_000,
        joiningDate: joined,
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
      const settle = async (
        userId: string,
        status: 'DRAFT' | 'APPROVED',
        month: Date,
      ) => {
        const deployment = await prisma.employeeDeployment.create({
          data: {
            clientId: client.id,
            userId,
            createdById: manager.id,
            site: 'Pune',
            startsOn: toDbDate('2005-01-01'),
            endsOn: toDbDate('2005-05-15'),
            status: 'ENDED',
          },
          select: { id: true },
        });
        await prisma.deploymentSettlement.create({
          data: {
            deploymentId: deployment.id,
            userId,
            status,
            lastWorkingDay: toDbDate('2005-05-15'),
            month,
            monthlySalaryPaise: 3_000_000,
            workedDays: 11,
            workingDays: 22,
            salaryDuePaise: 1_500_000,
            deductionLines: [],
            netPaise: 1_500_000,
            createdById: accounts.id,
            ...(status === 'APPROVED' && {
              approvedAt: new Date(),
              approvedById: accounts.id,
            }),
          },
        });
      };
      await settle(gone.id, 'APPROVED', SETTLED_MONTH_DATE);
      await settle(draft.id, 'DRAFT', SETTLED_MONTH_DATE);
      await settle(other.id, 'APPROVED', new Date('2005-04-01T00:00:00.000Z'));

      const ran = await run(accounts, { month: SETTLED_MONTH });
      expect(ran.status, JSON.stringify(ran.body)).toBe(200);
      expect(ran.body.settled).toBe(1);
      expect(ran.body.settledPeople).toEqual(['Deepa Settled']);
      const count = (userId: string) =>
        prisma.payslip.count({
          where: { userId, month: SETTLED_MONTH_DATE },
        });
      expect(await count(gone.id)).toBe(0);
      expect(await count(draft.id)).toBe(1);
      expect(await count(other.id)).toBe(1);

      // Running again still names them and writes nothing for them.
      const again = await run(accounts, { month: SETTLED_MONTH });
      expect(again.body.settledPeople).toEqual(['Deepa Settled']);
      expect(await count(gone.id)).toBe(0);
    });

    it('does not skip a person whose approved settlement is covered by a payslip, even after that payslip is voided (T-1095, D-1110)', async () => {
      const covered = await createDeepa('RECRUITER', manager.id, {
        name: 'Deepa Covered',
        salaryPaise: 3_000_000,
        joiningDate: toDbDate('2000-06-01'),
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
      const deployment = await prisma.employeeDeployment.create({
        data: {
          clientId: client.id,
          userId: covered.id,
          createdById: manager.id,
          site: 'Pune',
          startsOn: toDbDate('2005-01-01'),
          endsOn: toDbDate('2005-05-15'),
          status: 'ENDED',
        },
        select: { id: true },
      });
      await prisma.deploymentSettlement.create({
        data: {
          deploymentId: deployment.id,
          userId: covered.id,
          status: 'APPROVED',
          coveredByPayslip: true,
          lastWorkingDay: toDbDate('2005-05-15'),
          month: SETTLED_MONTH_DATE,
          monthlySalaryPaise: 3_000_000,
          workedDays: 11,
          workingDays: 22,
          salaryDuePaise: 0,
          deductionLines: [],
          netPaise: 0,
          createdById: accounts.id,
          approvedAt: new Date(),
          approvedById: accounts.id,
        },
      });
      const live = () =>
        prisma.payslip.findMany({
          where: {
            userId: covered.id,
            month: SETTLED_MONTH_DATE,
            archivedAt: null,
          },
          select: { id: true },
        });
      const first = await run(accounts, { month: SETTLED_MONTH });
      expect(first.status, JSON.stringify(first.body)).toBe(200);
      expect(first.body.settledPeople).not.toContain('Deepa Covered');
      const [slip] = await live();
      expect(slip).toBeDefined();
      const voided = await http()
        .post(`/api/v1/payslips/${slip.id}/void`)
        .set('Cookie', await sessionFor(accounts))
        .set('X-Requested-With', 'fetch')
        .send({ reason: 'Wrong salary entered.' });
      expect(voided.status, JSON.stringify(voided.body)).toBe(200);
      expect(await live()).toHaveLength(0);

      const again = await run(accounts, { month: SETTLED_MONTH });
      expect(again.status, JSON.stringify(again.body)).toBe(200);
      expect(again.body.settledPeople).not.toContain('Deepa Covered');
      expect(await live()).toHaveLength(1);
    });

    it('stops a component at its yearly ceiling within the financial year and starts over on 1 April (T-753, D-079)', async () => {
      const deepa = await createDeepa('RECRUITER', manager.id, {
        salaryPaise: 3_500_000,
        joiningDate: toDbDate('2000-06-01'),
      });
      // 200.00 a month, at most 300.00 a year.
      const tax = await components(boss, 'post', '', {
        ...PT,
        yearlyCapPaise: 30_000,
      });
      expect(tax.status, JSON.stringify(tax.body)).toBe(201);
      expect(tax.body.yearlyCapPaise).toBe(30_000);
      const deducted = async (month: string) => {
        const ran = await run(accounts, { month });
        expect(ran.status, JSON.stringify(ran.body)).toBe(200);
        const slip = await prisma.payslip.findFirstOrThrow({
          where: { userId: deepa.id, month: new Date(`${month}-01T00:00:00Z`) },
        });
        return slip.deductionsPaise;
      };
      // FY 2002-03: April takes 200.00, May the 100.00 left, June nothing; the next April starts a new year.
      expect(await deducted('2002-04')).toBe(20_000);
      expect(await deducted('2002-05')).toBe(10_000);
      expect(await deducted('2002-06')).toBe(0);
      expect(await deducted('2003-04')).toBe(20_000);

      // A bad ceiling is a 400, and removing it is allowed.
      expect(
        (
          await components(boss, 'post', '', {
            ...PT,
            name: 'X',
            yearlyCapPaise: 0,
          })
        ).status,
      ).toBe(400);
      const cleared = await components(boss, 'patch', `/${tax.body.id}`, {
        yearlyCapPaise: null,
      });
      expect(cleared.body.yearlyCapPaise).toBeNull();
    });

    it('the Owner reads the change log, newest first, with the fields before and after (T-753)', async () => {
      const created = await components(boss, 'post', '', PF);
      const id = created.body.id as string;
      await components(boss, 'patch', `/${id}`, { yearlyCapPaise: 250_000 });
      await components(boss, 'post', `/${id}/archive`);

      const log = await components(boss, 'get', '/changes?pageSize=100');
      expect(log.status, JSON.stringify(log.body)).toBe(200);
      const mine = (
        log.body.items as {
          action: string;
          from: unknown;
          to: { name: string; yearlyCapPaise: number | null };
          changedBy: { id: string };
        }[]
      ).filter((c) => c.to.name === PF.name && c.changedBy.id === boss.id);
      expect(mine.slice(0, 3).map((c) => c.action)).toEqual([
        'ARCHIVED',
        'UPDATED',
        'CREATED',
      ]);
      expect(mine[1]).toMatchObject({
        from: { yearlyCapPaise: null },
        to: { yearlyCapPaise: 250_000 },
      });
      expect(mine[2]?.from).toBeNull();
      expect(log.body).toMatchObject({ page: 1 });
      expect((await components(boss, 'get', '/changes?page=0')).status).toBe(
        400,
      );
    });

    it.each<[string, () => TestUser]>([
      ['Manager', () => manager],
      ['Accounts', () => accounts],
      ['Recruiter', () => recruiter],
    ])('refuses a %s on the change log (403)', async (_, who) => {
      expect((await components(who(), 'get', '/changes')).status).toBe(403);
    });

    it('with no components, payslips are as before: no lines, net equals gross', async () => {
      const res = await http()
        .get(`/api/v1/payslips/${payslipId}`)
        .set('Cookie', await sessionFor(boss))
        .expect(200);
      expect(res.body).toMatchObject({
        grossPaise: 3_512_345,
        deductionsPaise: 0,
        netPaise: 3_512_345,
        deductions: [],
      });
    });
  });
  describe('earnings (T-750, D-083)', () => {
    const asJson = async (user: TestUser) => ({
      Cookie: await sessionFor(user),
      'X-Requested-With': 'fetch',
    });
    const components = async (
      user: TestUser,
      method: 'get' | 'post' | 'patch',
      path = '',
      body?: object,
    ) => {
      const req = http()[method](`/api/v1/earning-components${path}`);
      req.set(await asJson(user));
      return body ? req.send(body) : req;
    };
    const CONVEYANCE = {
      name: 'Conveyance allowance',
      kind: 'FLAT_PAISE',
      value: 160_000,
      sortOrder: 0,
    };
    const INCENTIVE = {
      name: 'Incentive',
      kind: 'PERCENT_OF_GROSS',
      value: 500,
      capPaise: 30_000,
      sortOrder: 1,
    };

    // Components are global, so each test archives its own before the next payroll run anywhere.
    afterEach(async () => {
      await prisma.earningComponent.updateMany({
        where: { createdById: { in: userIds }, archivedAt: null },
        data: { archivedAt: new Date() },
      });
      await prisma.deductionComponent.updateMany({
        where: { createdById: { in: userIds }, archivedAt: null },
        data: { archivedAt: new Date() },
      });
    });

    it.each<[string, () => TestUser]>([
      ['Manager', () => manager],
      ['Accounts', () => accounts],
      ['Recruiter', () => recruiter],
    ])('refuses a %s on every route (403)', async (_, who) => {
      const id = randomUUID();
      expect((await components(who(), 'get')).status).toBe(403);
      expect((await components(who(), 'get', '/changes')).status).toBe(403);
      expect((await components(who(), 'post', '', CONVEYANCE)).status).toBe(
        403,
      );
      expect(
        (await components(who(), 'patch', `/${id}`, { value: 5 })).status,
      ).toBe(403);
      expect((await components(who(), 'post', `/${id}/archive`)).status).toBe(
        403,
      );
    });

    it('the Owner adds, edits and archives, each leaving one audit row, and reads the log', async () => {
      const created = await components(boss, 'post', '', INCENTIVE);
      expect(created.status, JSON.stringify(created.body)).toBe(201);
      expect(created.body).toMatchObject({ ...INCENTIVE, active: true });
      const id = created.body.id as string;
      expect(
        (await components(boss, 'patch', `/${id}`, { value: 500 })).status,
      ).toBe(200);
      const edited = await components(boss, 'patch', `/${id}`, {
        value: 600,
        capPaise: null,
      });
      expect(edited.body).toMatchObject({ value: 600, capPaise: null });
      expect((await components(boss, 'post', `/${id}/archive`)).status).toBe(
        200,
      );
      expect((await components(boss, 'post', `/${id}/archive`)).status).toBe(
        404,
      );
      const log = await prisma.earningComponentChange.findMany({
        where: { componentId: id },
        orderBy: { createdAt: 'asc' },
      });
      expect(log.map((c) => c.action)).toEqual([
        'CREATED',
        'UPDATED',
        'ARCHIVED',
      ]);
      const changes = await components(boss, 'get', '/changes');
      expect(changes.status).toBe(200);
      expect(changes.body.items[0]).toMatchObject({ action: 'ARCHIVED' });
    });

    it('validates: 400 for a bad kind, value, cap on a flat amount, 409 for a repeated name', async () => {
      const bad = (over: object) =>
        components(boss, 'post', '', { ...INCENTIVE, ...over });
      expect((await bad({ kind: 'OTHER' })).status).toBe(400);
      expect((await bad({ value: 0 })).status).toBe(400);
      expect((await bad({ value: 10_001 })).status).toBe(400);
      expect((await bad({ kind: 'FLAT_PAISE', value: 100 })).status).toBe(400);
      expect((await bad({ yearlyCapPaise: 5 })).status).toBe(400);
      expect((await bad({})).status).toBe(201);
      expect((await bad({})).status).toBe(409);
    });

    it('a payslip shows each earning, the total and net = earnings - deductions, and a later edit leaves it unchanged', async () => {
      const deepa = await createDeepa('RECRUITER', manager.id, {
        salaryPaise: 3_500_000,
        joiningDate: toDbDate('2000-06-01'),
      });
      const conv = await components(boss, 'post', '', CONVEYANCE);
      expect(conv.status).toBe(201);
      expect((await components(boss, 'post', '', INCENTIVE)).status).toBe(201);
      await http()
        .post('/api/v1/deduction-components')
        .set(await asJson(boss))
        .send({
          name: 'Professional tax',
          kind: 'FLAT_PAISE',
          value: 20_000,
        })
        .expect(201);

      const ran = await run(accounts, { month: EARN_MONTH });
      expect(ran.status, JSON.stringify(ran.body)).toBe(200);
      const cookie = await sessionFor(accounts);
      const issued = await http()
        .get('/api/v1/payslips')
        .query({ month: EARN_MONTH, q: deepa.email.slice(6, 42) })
        .set('Cookie', cookie)
        .expect(200);
      const slip = issued.body.items[0];
      // 5% of 35,000.00 = 1,750.00, held to the 300.00 cap; plus 1,600.00 flat = 1,900.00.
      expect(slip).toMatchObject({
        grossPaise: 3_500_000,
        earningsPaise: 190_000,
        totalEarningsPaise: 3_690_000,
        deductionsPaise: 20_000,
        netPaise: 3_670_000,
      });
      expect(slip.earnings).toEqual([
        {
          name: 'Conveyance allowance',
          kind: 'FLAT_PAISE',
          value: 160_000,
          capPaise: null,
          amountPaise: 160_000,
          incentive: false,
          overtime: false,
        },
        {
          name: 'Incentive',
          kind: 'PERCENT_OF_GROSS',
          value: 500,
          capPaise: 30_000,
          amountPaise: 30_000,
          incentive: false,
          overtime: false,
        },
      ]);

      await components(boss, 'patch', `/${conv.body.id}`, {
        name: 'Conveyance (new rate)',
        value: 5,
      }).then((r) => expect(r.status).toBe(200));
      const again = await http()
        .get(`/api/v1/payslips/${slip.id}`)
        .set('Cookie', cookie)
        .expect(200);
      expect(again.body).toEqual(slip);

      const pdf = await http()
        .get(`/api/v1/payslips/${slip.id}/pdf`)
        .set('Cookie', cookie)
        .responseType('blob')
        .expect(200);
      const text = (pdf.body as Buffer).toString('latin1');
      expect(text).toContain('(Conveyance allowance)');
      expect(text).toContain('(+ INR 1,600.00)');
      expect(text).toContain('(Total earnings)');
      expect(text).toContain('(INR 36,900.00)');
      expect(text).toContain('(INR 36,700.00)');
      expect(text).not.toContain('new rate');
    });

    it('earnings can cover deductions that pass gross, but not deductions that pass both', async () => {
      const low = await createDeepa('RECRUITER', manager.id, {
        name: 'Deepa Lowearn',
        salaryPaise: 10_000,
        joiningDate: toDbDate('2000-06-01'),
      });
      await http()
        .post('/api/v1/deduction-components')
        .set(await asJson(boss))
        .send({ name: 'Professional tax', kind: 'FLAT_PAISE', value: 20_000 })
        .expect(201);

      const refused = await run(accounts, { month: EARN_NEG_MONTH });
      expect(refused.body.negativeNetPeople).toContain('Deepa Lowearn');
      expect(
        await prisma.payslip.count({
          where: { userId: low.id, month: EARN_NEG_MONTH_DATE },
        }),
      ).toBe(0);

      await components(boss, 'post', '', CONVEYANCE).then((r) =>
        expect(r.status).toBe(201),
      );
      const paid = await run(accounts, { month: EARN_NEG_MONTH });
      expect(paid.status, JSON.stringify(paid.body)).toBe(200);
      const slip = await prisma.payslip.findFirstOrThrow({
        where: { userId: low.id, month: EARN_NEG_MONTH_DATE },
      });
      expect(slip).toMatchObject({
        grossPaise: 10_000,
        earningsPaise: 160_000,
        deductionsPaise: 20_000,
      });
    });
  });

  describe('unpaid leave (T-761, D-084)', () => {
    const SALARY = 2_500_000;
    const slipOf = async (userId: string, month = LEAVE_MONTH_DATE) =>
      prisma.payslip.findFirstOrThrow({
        where: { userId, month },
        include: { deductions: true },
      });

    it('a month with 2 approved unpaid days pays 2 days less than the same month with none', async () => {
      const [withLeave, without, paidOnly, pendingOnly] = await Promise.all(
        ['a', 'b', 'c', 'd'].map(() =>
          createDeepa('RECRUITER', manager.id, {
            salaryPaise: SALARY,
            joiningDate: toDbDate('2000-06-01'),
          }),
        ),
      );
      const unpaid = await prisma.leaveType.create({
        data: {
          agencyId: BOOTSTRAP_AGENCY_ID,
          name: `${UNPAID_PREFIX}${randomUUID()}`,
          paid: false,
        },
      });
      const paid = await prisma.leaveType.create({
        data: {
          agencyId: BOOTSTRAP_AGENCY_ID,
          name: `${UNPAID_PREFIX}${randomUUID()}`,
          paid: true,
        },
      });
      const leave = (
        userId: string,
        leaveTypeId: string,
        status: 'APPROVED' | 'PENDING',
      ) =>
        prisma.leaveRequest.create({
          data: {
            userId,
            leaveTypeId,
            status,
            // Mon 3 and Tue 4 September 2001.
            startDate: toDbDate('2001-09-03'),
            endDate: toDbDate('2001-09-04'),
            halfDays: 4,
            reason: 'Away',
          },
        });
      await leave(withLeave.id, unpaid.id, 'APPROVED');
      await leave(paidOnly.id, paid.id, 'APPROVED');
      await leave(pendingOnly.id, unpaid.id, 'PENDING');

      const ran = await run(accounts, { month: LEAVE_MONTH });
      expect(ran.status, JSON.stringify(ran.body)).toBe(200);
      const cookie = await sessionFor(accounts);

      const a = await slipOf(withLeave.id);
      const b = await slipOf(without.id);
      // 25,000.00 over 25 working days (Sunday off) is 1,000.00 a day. leave-policy.e2e-spec.ts moves the
      // shared weekly offs to Saturday and Sunday while it runs (20 working days, 1,250.00 a day), so either
      // answer is right; every figure below follows the amount this run took off.
      const took = a.unpaidLeavePaise;
      expect([200_000, 250_000]).toContain(took);
      expect(a).toMatchObject({ grossPaise: SALARY, unpaidLeaveHalfDays: 4 });
      expect(b).toMatchObject({ unpaidLeaveHalfDays: 0, unpaidLeavePaise: 0 });
      expect((await slipOf(paidOnly.id)).unpaidLeavePaise).toBe(0);
      expect((await slipOf(pendingOnly.id)).unpaidLeavePaise).toBe(0);

      const shown = await http()
        .get(`/api/v1/payslips/${a.id}`)
        .set('Cookie', cookie)
        .expect(200);
      const plain = await http()
        .get(`/api/v1/payslips/${b.id}`)
        .set('Cookie', cookie)
        .expect(200);
      expect(shown.body).toMatchObject({
        unpaidLeaveDays: 2,
        unpaidLeavePaise: took,
        netPaise: SALARY - took,
      });
      expect(plain.body.netPaise - shown.body.netPaise).toBe(took);

      const pdf = await http()
        .get(`/api/v1/payslips/${a.id}/pdf`)
        .set('Cookie', cookie)
        .responseType('blob')
        .expect(200);
      const text = (pdf.body as Buffer).toString('latin1');
      expect(text).toContain('Unpaid leave');
      const inr = (paise: number) =>
        `INR ${(paise / 100).toLocaleString('en-US', { minimumFractionDigits: 2 })}`;
      expect(text).toContain(`(- ${inr(took)})`);
      expect(text).toContain(`(${inr(SALARY - took)})`);
    });
  });

  describe('deduction exceptions and applicability (T-752, D-085)', () => {
    const asJson = async (user: TestUser) => ({
      Cookie: await sessionFor(user),
      'X-Requested-With': 'fetch',
    });
    const PF = {
      name: 'Provident fund',
      kind: 'PERCENT_OF_GROSS',
      value: 1000,
      sortOrder: 0,
    };

    // Components are global, so each test archives its own before the next payroll run anywhere.
    afterEach(async () => {
      await prisma.deductionOverride.updateMany({
        where: { createdById: { in: userIds }, archivedAt: null },
        data: { archivedAt: new Date() },
      });
      await prisma.deductionComponent.updateMany({
        where: { createdById: { in: userIds }, archivedAt: null },
        data: { archivedAt: new Date() },
      });
    });

    it('the Owner sets an override for one person, their next payslip uses it, and the change is audited', async () => {
      const [a, b] = await Promise.all([
        createDeepa('RECRUITER', manager.id, {
          salaryPaise: 1_000_000,
          joiningDate: toDbDate('2000-06-01'),
        }),
        createDeepa('RECRUITER', manager.id, {
          salaryPaise: 1_000_000,
          joiningDate: toDbDate('2000-06-01'),
        }),
      ]);
      const pf = await http()
        .post('/api/v1/deduction-components')
        .set(await asJson(boss))
        .send(PF)
        .expect(201);
      const create = await http()
        .post('/api/v1/deduction-overrides')
        .set(await asJson(boss))
        .send({
          userId: a.id,
          componentId: pf.body.id,
          exempt: false,
          kind: 'PERCENT_OF_GROSS',
          value: 500,
        });
      expect(create.status, JSON.stringify(create.body)).toBe(201);

      const ran = await run(accounts, { month: OVR_MONTH });
      expect(ran.status, JSON.stringify(ran.body)).toBe(200);
      const slips = await prisma.payslip.findMany({
        where: { userId: { in: [a.id, b.id] }, month: OVR_MONTH_DATE },
        select: { userId: true, deductionsPaise: true },
      });
      // 5% of 10,000.00 for the person with the override, 10% for the other.
      expect(
        Object.fromEntries(slips.map((s) => [s.userId, s.deductionsPaise])),
      ).toEqual({ [a.id]: 50_000, [b.id]: 100_000 });

      const log = await prisma.deductionOverrideChange.findMany({
        where: { overrideId: create.body.id },
      });
      expect(log).toHaveLength(1);
      expect(log[0]).toMatchObject({ action: 'CREATED', changedById: boss.id });
      const changes = await http()
        .get('/api/v1/deduction-overrides/changes')
        .set(await asJson(boss))
        .expect(200);
      expect(changes.body.items[0]).toMatchObject({
        action: 'CREATED',
        user: { id: a.id },
        changedBy: { id: boss.id },
      });
    });

    it('an exempt person pays nothing, and a component limited to other roles skips the person', async () => {
      const exempt = await createDeepa('RECRUITER', manager.id, {
        salaryPaise: 1_000_000,
        joiningDate: toDbDate('2000-06-01'),
      });
      const pf = await http()
        .post('/api/v1/deduction-components')
        .set(await asJson(boss))
        .send(PF)
        .expect(201);
      await http()
        .post('/api/v1/deduction-components')
        .set(await asJson(boss))
        .send({
          name: 'Managers levy',
          kind: 'FLAT_PAISE',
          value: 10_000,
          appliesToRoles: ['MANAGER'],
          sortOrder: 1,
        })
        .expect(201);
      const override = await http()
        .post('/api/v1/deduction-overrides')
        .set(await asJson(boss))
        .send({ userId: exempt.id, componentId: pf.body.id, exempt: true })
        .expect(201);
      // A second live override for the same person and deduction is refused.
      await http()
        .post('/api/v1/deduction-overrides')
        .set(await asJson(boss))
        .send({ userId: exempt.id, componentId: pf.body.id, exempt: true })
        .expect(409);

      await run(accounts, { month: OVR_MONTH });
      expect(
        await prisma.payslip.findFirstOrThrow({
          where: { userId: exempt.id, month: OVR_MONTH_DATE },
          select: { deductionsPaise: true },
        }),
      ).toEqual({ deductionsPaise: 0 });

      // Archiving it brings the component's own rule back for the next payslip.
      await http()
        .post(`/api/v1/deduction-overrides/${override.body.id}/archive`)
        .set(await asJson(boss))
        .expect(200);
      const log = await prisma.deductionOverrideChange.findMany({
        where: { overrideId: override.body.id },
        orderBy: { createdAt: 'asc' },
      });
      expect(log.map((l) => l.action)).toEqual(['CREATED', 'ARCHIVED']);
    });

    it('validates the body, and refuses everyone but the Owner (403)', async () => {
      const pf = await http()
        .post('/api/v1/deduction-components')
        .set(await asJson(boss))
        .send(PF)
        .expect(201);
      const body = { userId: recruiter.id, componentId: pf.body.id };
      for (const who of [manager, accounts, recruiter]) {
        expect(
          (
            await http()
              .get('/api/v1/deduction-overrides')
              .set(await asJson(who))
          ).status,
        ).toBe(403);
        expect(
          (
            await http()
              .post('/api/v1/deduction-overrides')
              .set(await asJson(who))
              .send({ ...body, exempt: true })
          ).status,
        ).toBe(403);
      }
      const post = async (extra: object) =>
        (
          await http()
            .post('/api/v1/deduction-overrides')
            .set(await asJson(boss))
            .send({ ...body, ...extra })
        ).status;
      expect(await post({ exempt: true, value: 100 })).toBe(400);
      expect(await post({ exempt: false })).toBe(400);
      expect(
        await post({ exempt: false, kind: 'PERCENT_OF_GROSS', value: 10_001 }),
      ).toBe(400);
      expect(
        await post({
          exempt: false,
          kind: 'FLAT_PAISE',
          value: 1,
          capPaise: 5,
        }),
      ).toBe(400);
      expect(await post({ exempt: true, userId: randomUUID() })).toBe(404);
      expect(await post({ exempt: true, componentId: randomUUID() })).toBe(404);
      expect(
        (
          await http()
            .patch(`/api/v1/deduction-overrides/${randomUUID()}`)
            .set(await asJson(boss))
            .send({ exempt: true })
        ).status,
      ).toBe(404);
    });
  });

  describe('employer contributions (T-754, D-086)', () => {
    const asJson = async (user: TestUser) => ({
      Cookie: await sessionFor(user),
      'X-Requested-With': 'fetch',
    });
    const components = async (
      user: TestUser,
      method: 'get' | 'post' | 'patch',
      path = '',
      body?: object,
    ) => {
      const req = http()[method](
        `/api/v1/employer-contribution-components${path}`,
      );
      req.set(await asJson(user));
      return body ? req.send(body) : req;
    };
    const PF = {
      name: 'Employer PF',
      kind: 'PERCENT_OF_GROSS',
      value: 1200,
      capPaise: 180_000,
      sortOrder: 0,
    };
    const ESI = {
      name: 'Employer ESI',
      kind: 'PERCENT_OF_GROSS',
      value: 325,
      sortOrder: 1,
    };

    // Components are global, so each test archives its own before the next payroll run anywhere.
    afterEach(async () => {
      await prisma.employerContributionComponent.updateMany({
        where: { createdById: { in: userIds }, archivedAt: null },
        data: { archivedAt: new Date() },
      });
    });

    it.each<[string, () => TestUser]>([
      ['Manager', () => manager],
      ['Accounts', () => accounts],
      ['Recruiter', () => recruiter],
    ])(
      'refuses a %s every write (403), and a Manager and Recruiter the reads too',
      async (name, who) => {
        const id = randomUUID();
        // Accounts reads the list and the log (T-900, D-357); it never writes.
        const reads = name === 'Accounts' ? 200 : 403;
        expect((await components(who(), 'get')).status).toBe(reads);
        expect((await components(who(), 'get', '/changes')).status).toBe(reads);
        expect((await components(who(), 'post', '', PF)).status).toBe(403);
        expect(
          (await components(who(), 'patch', `/${id}`, { value: 5 })).status,
        ).toBe(403);
        expect((await components(who(), 'post', `/${id}/archive`)).status).toBe(
          403,
        );
      },
    );

    it('the Owner adds, edits and archives, each leaving one audit row', async () => {
      const created = await components(boss, 'post', '', PF);
      expect(created.status, JSON.stringify(created.body)).toBe(201);
      expect(created.body).toMatchObject({ ...PF, active: true });
      const id = created.body.id as string;
      expect(
        (await components(boss, 'patch', `/${id}`, { value: 1300 })).status,
      ).toBe(200);
      expect((await components(boss, 'post', `/${id}/archive`)).status).toBe(
        200,
      );
      expect((await components(boss, 'post', `/${id}/archive`)).status).toBe(
        404,
      );
      const log = await prisma.employerContributionComponentChange.findMany({
        where: { componentId: id },
        orderBy: { createdAt: 'asc' },
      });
      expect(log.map((c) => c.action)).toEqual([
        'CREATED',
        'UPDATED',
        'ARCHIVED',
      ]);
      const changes = await components(boss, 'get', '/changes');
      expect(changes.body.items[0]).toMatchObject({ action: 'ARCHIVED' });
    });

    it('validates: 400 for a bad kind, value, cap on a flat amount, 409 for a repeated name', async () => {
      const bad = (over: object) =>
        components(boss, 'post', '', { ...PF, ...over });
      expect((await bad({ kind: 'OTHER' })).status).toBe(400);
      expect((await bad({ value: 0 })).status).toBe(400);
      expect((await bad({ value: 10_001 })).status).toBe(400);
      expect((await bad({ kind: 'FLAT_PAISE', value: 100 })).status).toBe(400);
      expect((await bad({})).status).toBe(201);
      expect((await bad({})).status).toBe(409);
    });

    it('a payroll run reports agency cost = gross + employer contributions, the payslip lists them and net is unchanged, and a later edit leaves it', async () => {
      const deepa = await createDeepa('RECRUITER', manager.id, {
        salaryPaise: 5_000_000,
        joiningDate: toDbDate('2000-06-01'),
      });
      const pf = await components(boss, 'post', '', PF);
      expect(pf.status).toBe(201);
      expect((await components(boss, 'post', '', ESI)).status).toBe(201);

      const ran = await run(accounts, { month: EMP_MONTH });
      expect(ran.status, JSON.stringify(ran.body)).toBe(200);
      // 12% of 50,000.00 = 6,000.00 held to the 1,800.00 cap; 3.25% = 1,625.00.
      // Other people from parallel files may be paid too, so the run's totals are at least Deepa's.
      expect(ran.body.employerContributionsPaise).toBeGreaterThanOrEqual(
        342_500,
      );
      expect(ran.body.agencyCostPaise).toBe(
        ran.body.grossPaise +
          ran.body.earningsPaise +
          ran.body.employerContributionsPaise,
      );

      const cookie = await sessionFor(accounts);
      const issued = await http()
        .get('/api/v1/payslips')
        .query({ month: EMP_MONTH, q: deepa.email.slice(6, 42) })
        .set('Cookie', cookie)
        .expect(200);
      const slip = issued.body.items[0];
      expect(slip).toMatchObject({
        grossPaise: 5_000_000,
        deductionsPaise: 0,
        netPaise: 5_000_000,
        employerContributionsPaise: 342_500,
      });
      expect(slip.employerContributions).toEqual([
        {
          name: 'Employer PF',
          kind: 'PERCENT_OF_GROSS',
          value: 1200,
          capPaise: 180_000,
          amountPaise: 180_000,
        },
        {
          name: 'Employer ESI',
          kind: 'PERCENT_OF_GROSS',
          value: 325,
          capPaise: null,
          amountPaise: 162_500,
        },
      ]);

      // The report totals every payslip in force that month (the file's other people are paid too), so
      // it must equal a direct sum.
      const report = await http()
        .get('/api/v1/payslips/cost-report')
        .query({ month: EMP_MONTH })
        .set('Cookie', cookie)
        .expect(200);
      const direct = await prisma.payslip.aggregate({
        where: { month: EMP_MONTH_DATE, archivedAt: null },
        _count: { _all: true },
        _sum: { grossPaise: true, employerContributionsPaise: true },
      });
      const gross = direct._sum.grossPaise ?? 0;
      const contributions = direct._sum.employerContributionsPaise ?? 0;
      expect(report.body).toMatchObject({
        month: EMP_MONTH,
        payslips: direct._count._all,
        grossPaise: gross,
        employerContributionsPaise: contributions,
        agencyCostPaise: gross + contributions,
      });
      const lines = report.body.contributions as {
        name: string;
        amountPaise: number;
      }[];
      expect(lines.map((c) => c.name)).toEqual(['Employer ESI', 'Employer PF']);
      expect(lines.reduce((sum, c) => sum + c.amountPaise, 0)).toBe(
        contributions,
      );

      // A version a payslip used keeps its terms (T-900, D-357): the Owner adds a new version from a later date instead.
      await components(boss, 'patch', `/${pf.body.id}`, {
        name: 'Employer PF (new rate)',
        value: 100,
      }).then((r) => expect(r.status).toBe(409));
      await components(boss, 'post', `/${pf.body.id}/versions`, {
        effectiveFrom: '2002-01-01',
        value: 100,
      }).then((r) => expect(r.status).toBe(201));
      const again = await http()
        .get(`/api/v1/payslips/${slip.id}`)
        .set('Cookie', cookie)
        .expect(200);
      expect(again.body).toEqual(slip);

      const pdf = await http()
        .get(`/api/v1/payslips/${slip.id}/pdf`)
        .set('Cookie', cookie)
        .responseType('blob')
        .expect(200);
      const text = (pdf.body as Buffer).toString('latin1');
      expect(text).toContain('(Employer PF)');
      expect(text).toContain('(INR 1,800.00)');
      expect(text).not.toContain('new rate');
    });

    it('the cost report is for the Owner and Accounts only, rejects a bad month, and is zero for an empty month', async () => {
      const get = async (user: TestUser, month: string) =>
        http()
          .get('/api/v1/payslips/cost-report')
          .query({ month })
          .set('Cookie', await sessionFor(user));
      expect((await get(manager, EMP_MONTH)).status).toBe(403);
      expect((await get(recruiter, EMP_MONTH)).status).toBe(403);
      expect((await get(boss, '2001-13')).status).toBe(400);
      const empty = await get(boss, '2001-10');
      expect(empty.status).toBe(200);
      expect(empty.body).toMatchObject({
        payslips: 0,
        agencyCostPaise: 0,
        contributions: [],
      });
    });
  });
  describe('weekly payroll (T-506, D-093)', () => {
    const post = async (user: TestUser, body: object) => run(user, body);

    it('writes one payslip per weekly person per week, from the weekly salary, and none for monthly staff', async () => {
      const res = await post(accounts, { week: WEEK_1 });
      expect(res.status, JSON.stringify(res.body)).toBe(200);
      expect(res.body).toMatchObject({
        month: '2002-01',
        weekStart: WEEK_1,
        negativeNet: 0,
      });
      const slips = await prisma.payslip.findMany({
        where: { userId: { in: userIds }, weekStart: { not: null } },
        select: {
          userId: true,
          grossPaise: true,
          month: true,
          weekStart: true,
        },
      });
      expect(slips).toEqual([
        {
          userId: weekly.id,
          grossPaise: 500_000,
          month: WEEK_MONTH_DATE,
          weekStart: new Date(`${WEEK_1}T00:00:00.000Z`),
        },
      ]);
    });

    it('running the week again adds nothing; the next week is a second payslip in the same month', async () => {
      const again = await post(boss, { week: WEEK_1 });
      // The counts also include other spec files' people the same run paid, so only the week is exact here.
      expect(again.body).toMatchObject({ weekStart: WEEK_1 });
      expect(again.body.alreadyGenerated).toBeGreaterThanOrEqual(1);
      expect(
        await prisma.payslip.count({
          where: { userId: weekly.id, weekStart: { not: null } },
        }),
      ).toBe(1);
      const next = await post(boss, { week: WEEK_2 });
      expect(next.status).toBe(200);
      expect(
        await prisma.payslip.count({
          where: { userId: weekly.id, weekStart: { not: null } },
        }),
      ).toBe(2);
    });

    it('lists, reads and downloads a weekly payslip, found by the month its week starts in', async () => {
      const cookie = await sessionFor(accounts);
      const list = await http()
        .get('/api/v1/payslips')
        .query({ month: '2002-01', q: weekly.email.slice(6, 42) })
        .set('Cookie', cookie)
        .expect(200);
      expect(
        list.body.items.map((i: { weekStart: string }) => i.weekStart).sort(),
      ).toEqual([WEEK_1, WEEK_2]);
      const slip = list.body.items.find(
        (i: { weekStart: string }) => i.weekStart === WEEK_1,
      );
      expect(slip).toMatchObject({
        month: '2002-01',
        grossPaise: 500_000,
        netPaise: 500_000,
        earnings: [],
        deductions: [],
        employee: { paymentFrequency: 'WEEKLY' },
      });
      const pdf = await http()
        .get(`/api/v1/payslips/${slip.id}/pdf`)
        .set('Cookie', cookie)
        .responseType('blob')
        .expect(200);
      expect(pdf.headers['content-disposition']).toMatch(
        /filename="payslip-PAY-\d{4,}-2002-01-07\.pdf"/,
      );
      const text = (pdf.body as Buffer).toString('latin1');
      expect(text).toContain('(Payslip for the week of 7 Jan 2002)');
      expect(text).toContain('(INR 5,000.00)');
    });

    it('a voided week is written again by the next weekly run', async () => {
      const slip = await prisma.payslip.findFirstOrThrow({
        where: {
          userId: weekly.id,
          weekStart: new Date(`${WEEK_1}T00:00:00.000Z`),
          archivedAt: null,
        },
      });
      await http()
        .post(`/api/v1/payslips/${slip.id}/void`)
        .set('Cookie', await sessionFor(accounts))
        .set('X-Requested-With', 'fetch')
        .send({ reason: 'Weekly salary was wrong.' })
        .expect(200);
      await prisma.user.update({
        where: { id: weekly.id },
        data: { salaryPaise: 600_000 },
      });
      const res = await post(accounts, { week: WEEK_1 });
      expect(res.status).toBe(200);
      expect(res.body.created).toBeGreaterThanOrEqual(1);
      const fresh = await prisma.payslip.findFirstOrThrow({
        where: {
          userId: weekly.id,
          weekStart: new Date(`${WEEK_1}T00:00:00.000Z`),
          archivedAt: null,
        },
        select: { id: true, grossPaise: true },
      });
      expect(fresh.grossPaise).toBe(600_000);
      const audit = await prisma.payslipVoid.findUniqueOrThrow({
        where: { payslipId: slip.id },
        select: { replacementId: true },
      });
      expect(audit.replacementId).toBe(fresh.id);
    });

    it('refuses a day that is not a Monday, a week not started, both or neither of month and week (400)', async () => {
      for (const body of [
        { week: '2002-01-08' },
        { week: '2999-01-04' },
        { week: 'next week' },
        { week: WEEK_1, month: MONTH },
        {},
        // null is not "left out": it is a 400 here, never a 500 further in.
        { month: null },
        { week: null },
        { month: MONTH, week: null },
        { month: null, week: WEEK_1 },
        // Year 0000 does not exist in the database; a calendar-invalid day is not a date.
        { week: '0000-01-03' },
        { week: '2002-02-30' },
        { month: '0000-13' },
      ]) {
        const res = await post(accounts, body);
        expect(res.status, JSON.stringify(body)).toBe(400);
      }
    });

    it('is closed to everyone but the Owner and Accounts (403)', async () => {
      for (const who of [manager, recruiter]) {
        expect((await post(who, { week: WEEK_1 })).status).toBe(403);
      }
    });

    it('pays a mid-week joiner (joined by the Sunday), not one who joins the Monday after, and not a leaver', async () => {
      const sundayJoiner = await createDeepa('RECRUITER', manager.id, {
        salaryPaise: 123_457,
        joiningDate: toDbDate('2002-01-27'),
        paymentFrequency: 'WEEKLY',
      });
      const midWeek = await createDeepa('RECRUITER', manager.id, {
        salaryPaise: 700_000,
        joiningDate: toDbDate('2002-01-23'),
        paymentFrequency: 'WEEKLY',
      });
      const nextMonday = await createDeepa('RECRUITER', manager.id, {
        salaryPaise: 700_000,
        joiningDate: toDbDate('2002-01-28'),
        paymentFrequency: 'WEEKLY',
      });
      const leaver = await createDeepa('RECRUITER', manager.id, {
        salaryPaise: 700_000,
        joiningDate: toDbDate('2000-06-01'),
        paymentFrequency: 'WEEKLY',
        archivedAt: new Date(),
      });
      const res = await post(accounts, { week: WEEK_3 });
      expect(res.status, JSON.stringify(res.body)).toBe(200);
      const paid = await prisma.payslip.findMany({
        where: {
          userId: {
            in: [sundayJoiner.id, midWeek.id, nextMonday.id, leaver.id],
          },
          weekStart: new Date(`${WEEK_3}T00:00:00.000Z`),
        },
        select: { userId: true, grossPaise: true },
        orderBy: { userId: 'asc' },
      });
      expect(paid.sort((a, b) => a.userId.localeCompare(b.userId))).toEqual(
        [
          { userId: sundayJoiner.id, grossPaise: 123_457 },
          { userId: midWeek.id, grossPaise: 700_000 },
        ].sort((a, b) => a.userId.localeCompare(b.userId)),
      );
    });

    it("a weekly payslip carries the month's components, a week's share of each (T-521, D-101)", async () => {
      await http()
        .post('/api/v1/deduction-components')
        .set('Cookie', await sessionFor(boss))
        .set('X-Requested-With', 'fetch')
        .send({
          name: 'Provident fund',
          kind: 'PERCENT_OF_GROSS',
          value: 1200,
        })
        .expect(201);
      const hand = await createDeepa('RECRUITER', manager.id, {
        salaryPaise: 800_000,
        joiningDate: toDbDate('2000-06-01'),
        paymentFrequency: 'WEEKLY',
      });
      try {
        const res = await post(accounts, { week: '2002-01-28' });
        expect(res.status, JSON.stringify(res.body)).toBe(200);
        const slip = await prisma.payslip.findFirstOrThrow({
          where: {
            userId: hand.id,
            weekStart: new Date('2002-01-28T00:00:00.000Z'),
          },
          include: {
            deductions: true,
            earnings: true,
            employerContributions: true,
          },
        });
        // January 2002 has four Mondays: 12% of 4 x 8,000.00, split four ways, is 12% of the week.
        expect(slip).toMatchObject({
          grossPaise: 800_000,
          deductionsPaise: 96_000,
          earningsPaise: 0,
          unpaidLeavePaise: 0,
          employerContributionsPaise: 0,
        });
        expect(slip.deductions).toMatchObject([
          { name: 'Provident fund', value: 1200, amountPaise: 96_000 },
        ]);
        expect(slip.earnings).toEqual([]);
        expect(slip.employerContributions).toEqual([]);
      } finally {
        await prisma.deductionComponent.updateMany({
          where: { createdById: { in: userIds }, archivedAt: null },
          data: { archivedAt: new Date() },
        });
      }
    });

    it("a person who changed from weekly to monthly keeps the weekly payslips and still gets the month's monthly one", async () => {
      const changed = await createDeepa('RECRUITER', manager.id, {
        salaryPaise: 600_000,
        joiningDate: toDbDate('2000-06-01'),
        paymentFrequency: 'WEEKLY',
      });
      await post(accounts, { week: '2002-02-04' });
      await prisma.user.update({
        where: { id: changed.id },
        data: { paymentFrequency: 'MONTHLY' },
      });
      const monthly = await post(accounts, { month: '2002-02' });
      expect(monthly.status, JSON.stringify(monthly.body)).toBe(200);
      const slips = await prisma.payslip.findMany({
        where: { userId: changed.id },
        select: { weekStart: true, month: true },
        orderBy: { weekStart: 'asc' },
      });
      expect(slips).toEqual([
        {
          weekStart: new Date('2002-02-04T00:00:00.000Z'),
          month: new Date('2002-02-01T00:00:00.000Z'),
        },
        { weekStart: null, month: new Date('2002-02-01T00:00:00.000Z') },
      ]);
      // A second monthly run adds nothing: the monthly payslip is the one in force.
      const again = await post(accounts, { month: '2002-02' });
      // `created` also counts other spec files' people paid by the same run, so count this person's rows.
      expect(again.status).toBe(200);
      expect(
        await prisma.payslip.count({
          where: { userId: changed.id, weekStart: null, archivedAt: null },
        }),
      ).toBe(1);
      await prisma.payslip.deleteMany({ where: { userId: changed.id } });
    });

    it('lists weekly payslips newest month first and filters by the month the week starts in', async () => {
      const cookie = await sessionFor(accounts);
      const res = await http()
        .get('/api/v1/payslips')
        .query({ month: '2002-01', pageSize: 100 })
        .set('Cookie', cookie)
        .expect(200);
      const mine = res.body.items.filter((i: { employee: { id: string } }) =>
        userIds.includes(i.employee.id),
      );
      expect(mine.length).toBeGreaterThanOrEqual(3);
      for (const slip of mine) {
        expect(slip.month).toBe('2002-01');
        expect(slip.weekStart).toMatch(/^2002-01-\d{2}$/);
        expect(slip.netPaise).toBe(
          slip.grossPaise +
            slip.earningsPaise -
            slip.unpaidLeavePaise -
            slip.deductionsPaise,
        );
      }
      const other = await http()
        .get('/api/v1/payslips')
        .query({ month: '2002-09', pageSize: 100 })
        .set('Cookie', cookie)
        .expect(200);
      expect(
        other.body.items.filter((i: { employee: { id: string } }) =>
          userIds.includes(i.employee.id),
        ),
      ).toEqual([]);
    });

    it('is hidden from a Manager and a Recruiter on every payslip route (403) and needs a session (401)', async () => {
      const slip = await prisma.payslip.findFirstOrThrow({
        where: {
          userId: weekly.id,
          weekStart: { not: null },
          archivedAt: null,
        },
        select: { id: true },
      });
      for (const who of [manager, recruiter]) {
        const cookie = await sessionFor(who);
        for (const path of [
          '/api/v1/payslips',
          `/api/v1/payslips/${slip.id}`,
          `/api/v1/payslips/${slip.id}/pdf`,
          '/api/v1/payslips/cost-report?month=2002-01',
        ]) {
          expect(
            (await http().get(path).set('Cookie', cookie)).status,
            path,
          ).toBe(403);
        }
      }
      await http()
        .post('/api/v1/payslips/run')
        .set('X-Requested-With', 'fetch')
        .send({ week: WEEK_1 })
        .expect(401);
    });

    it('two runs for one week at the same time write exactly one payslip per person', async () => {
      const racers = await Promise.all(
        [1, 2, 3].map((n) =>
          createDeepa('RECRUITER', manager.id, {
            salaryPaise: 100_000 * n,
            joiningDate: toDbDate('2000-06-01'),
            paymentFrequency: 'WEEKLY',
          }),
        ),
      );
      const [a, b] = await Promise.all([
        post(accounts, { week: '2002-08-05' }),
        post(boss, { week: '2002-08-05' }),
      ]);
      expect(a.status, JSON.stringify(a.body)).toBe(200);
      expect(b.status, JSON.stringify(b.body)).toBe(200);
      for (const racer of racers) {
        const rows = await prisma.payslip.findMany({
          where: {
            userId: racer.id,
            weekStart: new Date('2002-08-05T00:00:00.000Z'),
          },
          select: { archivedAt: true },
        });
        expect(rows).toEqual([{ archivedAt: null }]);
      }
      // Whoever lost the race for a person saw them as already paid: nobody is written twice.
      const mine = new Set(racers.map((r) => r.id));
      const written = (
        await prisma.payslip.findMany({
          where: { userId: { in: [...mine] } },
          select: { userId: true },
        })
      ).length;
      expect(written).toBe(racers.length);
      expect(a.body.created + b.body.created).toBeGreaterThanOrEqual(
        racers.length,
      );
      expect(a.body.created + a.body.alreadyGenerated).toBeGreaterThanOrEqual(
        racers.length,
      );
    });

    it("a monthly person with a weekly payslip in the month still gets the month's monthly payslip", async () => {
      const person = await createDeepa('RECRUITER', manager.id, {
        salaryPaise: 700_000,
        joiningDate: toDbDate('2000-06-01'),
        paymentFrequency: 'MONTHLY',
      });
      // A weekly payslip left from before they changed frequency, filed under February.
      await prisma.payslip.create({
        data: {
          userId: person.id,
          month: WEEK_FEB_DATE,
          weekStart: new Date('2002-02-11T00:00:00.000Z'),
          grossPaise: 100_000,
          generatedById: accounts.id,
        },
      });
      const res = await post(accounts, { month: '2002-02' });
      expect(res.status, JSON.stringify(res.body)).toBe(200);
      const monthlySlip = await prisma.payslip.findFirst({
        where: { userId: person.id, weekStart: null, archivedAt: null },
        select: { grossPaise: true, month: true },
      });
      expect(monthlySlip).toEqual({
        grossPaise: 700_000,
        month: WEEK_FEB_DATE,
      });
      expect(await prisma.payslip.count({ where: { userId: person.id } })).toBe(
        2,
      );
    });

    it('the cost report counts weekly payslips in the month their Monday falls in, at their gross', async () => {
      const staff = await Promise.all(
        [111_111, 222_222].map((salaryPaise) =>
          createDeepa('RECRUITER', manager.id, {
            salaryPaise,
            joiningDate: toDbDate('2000-06-01'),
            paymentFrequency: 'WEEKLY',
          }),
        ),
      );
      expect((await post(accounts, { week: '2002-03-04' })).status).toBe(200);
      expect((await post(accounts, { week: '2002-03-11' })).status).toBe(200);
      const report = await http()
        .get('/api/v1/payslips/cost-report')
        .query({ month: '2002-03' })
        .set('Cookie', await sessionFor(accounts))
        .expect(200);
      // Every weekly person of this file is paid for both weeks (others' payslips are deleted by `run`).
      const rows = await prisma.payslip.findMany({
        where: { month: WEEK_MAR_DATE, archivedAt: null },
        select: { userId: true, grossPaise: true, weekStart: true },
      });
      expect(rows.every((r) => userIds.includes(r.userId))).toBe(true);
      expect(rows.every((r) => r.weekStart !== null)).toBe(true);
      for (const person of staff) {
        expect(rows.filter((r) => r.userId === person.id)).toHaveLength(2);
      }
      const gross = rows.reduce((sum, r) => sum + r.grossPaise, 0);
      expect(gross).toBeGreaterThanOrEqual(2 * (111_111 + 222_222));
      expect(report.body).toMatchObject({
        month: '2002-03',
        payslips: rows.length,
        grossPaise: gross,
        earningsPaise: 0,
        unpaidLeavePaise: 0,
        deductionsPaise: 0,
        netPaise: gross,
        employerContributionsPaise: 0,
        agencyCostPaise: gross,
        contributions: [],
      });
    });

    it('voiding a weekly payslip answers with its week, and the next run links the re-issue', async () => {
      const person = await createDeepa('RECRUITER', manager.id, {
        salaryPaise: 450_000,
        joiningDate: toDbDate('2000-06-01'),
        paymentFrequency: 'WEEKLY',
      });
      await post(accounts, { week: '2002-02-18' });
      const slip = await prisma.payslip.findFirstOrThrow({
        where: {
          userId: person.id,
          weekStart: new Date('2002-02-18T00:00:00.000Z'),
        },
        select: { id: true },
      });
      const voided = await http()
        .post(`/api/v1/payslips/${slip.id}/void`)
        .set('Cookie', await sessionFor(accounts))
        .set('X-Requested-With', 'fetch')
        .send({ reason: 'Wrong week.' })
        .expect(200);
      expect(voided.body).toMatchObject({
        month: '2002-02',
        weekStart: '2002-02-18',
        grossPaise: 450_000,
      });
      await post(accounts, { week: '2002-02-18' });
      const reissued = await http()
        .get('/api/v1/payslips')
        .query({ month: '2002-02', q: person.email.slice(6, 42) })
        .set('Cookie', await sessionFor(accounts))
        .expect(200);
      expect(reissued.body.items).toHaveLength(1);
      expect(reissued.body.items[0]).toMatchObject({
        weekStart: '2002-02-18',
        replaces: { weekStart: '2002-02-18', reason: 'Wrong week.' },
      });
    });

    describe('the database refuses a malformed weekly payslip', () => {
      const row = async (extra: object) =>
        prisma.payslip.create({
          data: {
            userId: (await createDeepa('RECRUITER', manager.id)).id,
            month: new Date('2002-01-01T00:00:00.000Z'),
            grossPaise: 100,
            generatedById: accounts.id,
            ...extra,
          },
          select: { id: true },
        });

      it('payslips_week_start_monday: a week that starts on any other day', async () => {
        await expect(
          row({ weekStart: new Date('2002-01-08T00:00:00.000Z') }),
        ).rejects.toThrow(/payslips_week_start_monday/);
        await expect(
          row({ weekStart: new Date('2002-01-06T00:00:00.000Z') }),
        ).rejects.toThrow(/payslips_week_start_monday/);
      });

      it('payslips_week_start_in_month: a Monday outside the month it is filed under', async () => {
        await expect(
          row({ weekStart: new Date('2002-02-04T00:00:00.000Z') }),
        ).rejects.toThrow(/payslips_week_start_in_month/);
        // A week that starts in December is not January's, even if it ends there.
        await expect(
          row({ weekStart: new Date('2001-12-31T00:00:00.000Z') }),
        ).rejects.toThrow(/payslips_week_start_in_month/);
      });

      it('accepts a Monday in its month, and a monthly row with no week', async () => {
        await expect(
          row({ weekStart: new Date('2002-01-07T00:00:00.000Z') }),
        ).resolves.toBeDefined();
        await expect(row({})).resolves.toBeDefined();
      });

      it('one weekly payslip in force per person and week; a voided one frees the week; monthly is separate', async () => {
        const person = await createDeepa('RECRUITER', manager.id);
        const make = (extra: object) =>
          prisma.payslip.create({
            data: {
              userId: person.id,
              month: new Date('2002-01-01T00:00:00.000Z'),
              grossPaise: 100,
              generatedById: accounts.id,
              ...extra,
            },
            select: { id: true },
          });
        const week = { weekStart: new Date('2002-01-07T00:00:00.000Z') };
        const first = await make(week);
        await expect(make(week)).rejects.toThrow(
          /Unique constraint|payslips_userId_weekStart_key/,
        );
        // Another week of the month, and the month's monthly payslip, sit beside it.
        await expect(
          make({ weekStart: new Date('2002-01-14T00:00:00.000Z') }),
        ).resolves.toBeDefined();
        await expect(make({})).resolves.toBeDefined();
        await expect(make({})).rejects.toThrow(
          /Unique constraint|payslips_userId_month_key/,
        );
        // Voiding the first frees its week.
        await prisma.payslip.update({
          where: { id: first.id },
          data: { archivedAt: new Date() },
        });
        await expect(make(week)).resolves.toBeDefined();
      });
    });

    it('the monthly run still skips weekly staff', async () => {
      const res = await post(accounts, { month: MONTH });
      expect(res.status).toBe(200);
      expect(
        await prisma.payslip.count({
          where: { userId: weekly.id, weekStart: null },
        }),
      ).toBe(0);
    });
  });

  describe('weekly components and unpaid leave (T-521, D-101)', () => {
    const asJson = async (user: TestUser) => ({
      Cookie: await sessionFor(user),
      'X-Requested-With': 'fetch',
    });
    const create = async (path: string, body: object) => {
      const res = await http()
        .post(`/api/v1/${path}`)
        .set(await asJson(boss))
        .send(body);
      expect(res.status, JSON.stringify(res.body)).toBe(201);
      return res.body as { id: string };
    };
    const weeklyPerson = (role: 'ACCOUNTS' | 'RECRUITER' = 'RECRUITER') =>
      createDeepa(role, manager.id, {
        salaryPaise: 900_000,
        joiningDate: toDbDate('2000-06-01'),
        paymentFrequency: 'WEEKLY',
      });
    const slipOf = (userId: string, week: string) =>
      prisma.payslip.findFirstOrThrow({
        where: {
          userId,
          weekStart: new Date(`${week}T00:00:00.000Z`),
          archivedAt: null,
        },
        select: {
          id: true,
          deductionsPaise: true,
          deductions: { select: { name: true, amountPaise: true } },
        },
      });

    // Components are global, so each test archives its own before the next payroll run anywhere.
    afterEach(async () => {
      const live = { createdById: { in: userIds }, archivedAt: null };
      const archived = { archivedAt: new Date() };
      await prisma.deductionOverride.updateMany({
        where: live,
        data: archived,
      });
      await prisma.deductionComponent.updateMany({
        where: live,
        data: archived,
      });
      await prisma.earningComponent.updateMany({ where: live, data: archived });
      await prisma.employerContributionComponent.updateMany({
        where: live,
        data: archived,
      });
    });

    it('a weekly payslip carries a percent, a flat and an exempted component, split across the Mondays of the month', async () => {
      // March 2004 has five Mondays: a month's pay is 5 x 9,000.00 = 45,000.00.
      const [a, exempt] = await Promise.all([
        weeklyPerson('ACCOUNTS'),
        weeklyPerson(),
      ]);
      const pf = await create('deduction-components', {
        name: 'Provident fund',
        kind: 'PERCENT_OF_GROSS',
        value: 1200,
        sortOrder: 0,
      });
      await create('deduction-components', {
        name: 'Professional tax',
        kind: 'FLAT_PAISE',
        value: 20_003,
        sortOrder: 1,
      });
      await create('deduction-overrides', {
        userId: exempt.id,
        componentId: pf.id,
        exempt: true,
      });
      await create('earning-components', {
        name: 'Conveyance allowance',
        kind: 'FLAT_PAISE',
        value: 100_000,
        sortOrder: 0,
      });
      await create('employer-contribution-components', {
        name: 'Employer PF',
        kind: 'PERCENT_OF_GROSS',
        value: 1300,
        sortOrder: 0,
      });
      for (const week of COMPONENT_WEEKS) {
        const res = await run(accounts, { week });
        expect(res.status, JSON.stringify(res.body)).toBe(200);
      }

      // Week one: PF 12% of 45,000.00 / 5 = 1,080.00 (12% of the week); tax 200.03 / 5 = 40.00.
      const first = await slipOf(a.id, COMPONENT_WEEKS[0]);
      const shown = await http()
        .get(`/api/v1/payslips/${first.id}`)
        .set('Cookie', await sessionFor(accounts))
        .expect(200);
      expect(shown.body).toMatchObject({
        weekStart: COMPONENT_WEEKS[0],
        grossPaise: 900_000,
        earnings: [{ name: 'Conveyance allowance', amountPaise: 20_000 }],
        earningsPaise: 20_000,
        deductions: [
          { name: 'Provident fund', value: 1200, amountPaise: 108_000 },
          { name: 'Professional tax', amountPaise: 4_000 },
        ],
        deductionsPaise: 112_000,
        employerContributions: [{ name: 'Employer PF', amountPaise: 117_000 }],
        totalEarningsPaise: 920_000,
        // Net = gross + earnings - deductions.
        netPaise: 900_000 + 20_000 - 112_000,
      });

      // The tax's odd paise go to the last week, so the month's weeks add up to 200.03 exactly.
      const taxes = await Promise.all(
        COMPONENT_WEEKS.map(async (week) => {
          const slip = await slipOf(a.id, week);
          return slip.deductions.find((d) => d.name === 'Professional tax')!
            .amountPaise;
        }),
      );
      expect(taxes).toEqual([4_000, 4_000, 4_000, 4_000, 4_003]);

      // The exempt person pays the tax only.
      const theirs = await slipOf(exempt.id, COMPONENT_WEEKS[0]);
      expect(theirs.deductions).toEqual([
        { name: 'Professional tax', amountPaise: 4_000 },
      ]);

      // The person's own copy and the PDF show the same lines.
      const mine = await http()
        .get('/api/v1/my-payslips')
        .query({ month: '2004-03', pageSize: 10 })
        .set('Cookie', await sessionFor(a))
        .expect(200);
      expect(mine.body.total).toBe(COMPONENT_WEEKS.length);
      const own = mine.body.items.find(
        (i: { id: string }) => i.id === first.id,
      );
      expect(own).toMatchObject({
        deductions: shown.body.deductions,
        earnings: shown.body.earnings,
        netPaise: shown.body.netPaise,
      });
      const pdf = await http()
        .get(`/api/v1/payslips/${first.id}/pdf`)
        .set('Cookie', await sessionFor(accounts))
        .responseType('blob')
        .expect(200);
      const text = (pdf.body as Buffer).toString('latin1');
      expect(text).toContain('(Payslip for the week of 1 Mar 2004)');
      expect(text).toContain('(Provident fund)');
      expect(text).toContain('(Professional tax)');
      expect(text).toContain('(Conveyance allowance)');
      expect(text).toContain('(INR 8,080.00)');
    });

    it('approved unpaid leave in the week takes the weekly salary / working days off per day', async () => {
      const [withLeave, without, paidOnly] = await Promise.all([
        weeklyPerson(),
        weeklyPerson(),
        weeklyPerson(),
      ]);
      const unpaid = await prisma.leaveType.create({
        data: {
          agencyId: BOOTSTRAP_AGENCY_ID,
          name: `${UNPAID_PREFIX}${randomUUID()}`,
          paid: false,
        },
      });
      const paid = await prisma.leaveType.create({
        data: {
          agencyId: BOOTSTRAP_AGENCY_ID,
          name: `${UNPAID_PREFIX}${randomUUID()}`,
          paid: true,
        },
      });
      const leave = (userId: string, leaveTypeId: string) =>
        prisma.leaveRequest.create({
          data: {
            userId,
            leaveTypeId,
            status: 'APPROVED',
            // Tue 6 and Wed 7 April 2004.
            startDate: toDbDate('2004-04-06'),
            endDate: toDbDate('2004-04-07'),
            halfDays: 4,
            reason: 'Away',
          },
        });
      await leave(withLeave.id, unpaid.id);
      await leave(paidOnly.id, paid.id);

      const ran = await run(accounts, { week: LEAVE_WEEK });
      expect(ran.status, JSON.stringify(ran.body)).toBe(200);
      const cookie = await sessionFor(accounts);
      const read = async (userId: string) =>
        (
          await http()
            .get(`/api/v1/payslips/${(await slipOf(userId, LEAVE_WEEK)).id}`)
            .set('Cookie', cookie)
            .expect(200)
        ).body;
      const a = await read(withLeave.id);
      const b = await read(without.id);
      // 9,000.00 over the week's 6 working days (Sunday off) is 1,500.00 a day, 3,000.00 for two.
      // leave-policy.e2e-spec.ts moves the shared weekly offs to Saturday and Sunday while it runs
      // (5 working days, 1,800.00 a day), so either answer is right.
      const took = a.unpaidLeavePaise;
      expect([300_000, 360_000]).toContain(took);
      expect(a).toMatchObject({
        grossPaise: 900_000,
        unpaidLeaveDays: 2,
        netPaise: 900_000 - took,
      });
      expect(b).toMatchObject({ unpaidLeaveDays: 0, netPaise: 900_000 });
      expect((await read(paidOnly.id)).unpaidLeavePaise).toBe(0);

      // The week after it holds none of that leave.
      await run(accounts, { week: '2004-04-12' });
      expect((await read(withLeave.id)).weekStart).toBe(LEAVE_WEEK);
      const next = await prisma.payslip.findFirstOrThrow({
        where: {
          userId: withLeave.id,
          weekStart: new Date('2004-04-12T00:00:00.000Z'),
        },
        select: { unpaidLeavePaise: true },
      });
      expect(next.unpaidLeavePaise).toBe(0);
    });
  });
});
