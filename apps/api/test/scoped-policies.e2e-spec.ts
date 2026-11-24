import { INestApplication } from '@nestjs/common';
import { PAYROLL_CYCLE_VERSIONS_MAX, ROLES } from '@fa/shared';
import request from 'supertest';
import { kolkataMinuteOfDay } from './../src/auth/shift.js';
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

/** `minute` moved by `delta` minutes, wrapped to a minute of the day. */
const wrap = (minute: number, delta: number) =>
  (((minute + delta) % 1440) + 1440) % 1440;

/** A shift that started 10 minutes ago (India time), so signing in now is 10 or 11 minutes late. */
function startedTenMinutesAgo() {
  const now = kolkataMinuteOfDay(new Date());
  return { shiftStartMinute: wrap(now, -10), shiftEndMinute: wrap(now, 180) };
}

/**
 * Scoped attendance and payroll policies (T-2149, D-2149, ORG-058, ORG-061, NEW-018, NEW-019): rules by department,
 * employee group (employee type) and employee, most specific wins. The file has its own agency, so its settings, rule
 * sets and payroll versions reach nobody else.
 */
describe('Scoped attendance and payroll policies (e2e, T-2149)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let agencyId: string;
  let boss: TestUser;
  let manager: TestUser;
  let accounts: TestUser;

  const http = () => request(app.getHttpServer());
  const post = async (user: TestUser, path: string, body: object = {}) =>
    http()
      .post(`/api/v1${path}`)
      .set('Cookie', await sessionFor(user))
      .set('X-Requested-With', 'fetch')
      .send(body);
  const get = async (user: TestUser, path: string) =>
    http()
      .get(`/api/v1${path}`)
      .set('Cookie', await sessionFor(user));

  beforeAll(async () => {
    ({ app, prisma } = await bootApp());
    agencyId = await useOwnAgency();
    boss = await createDeepa('BOSS');
    manager = await createDeepa('MANAGER', boss.id);
    accounts = await createDeepa('ACCOUNTS', manager.id);
  });

  afterAll(async () => {
    await prisma.attendanceShortfall.deleteMany({
      where: { attendanceDay: { userId: { in: userIds } } },
    });
    await prisma.attendanceDay.deleteMany({
      where: { userId: { in: userIds } },
    });
    await prisma.attendanceRuleOverride.deleteMany({ where: { agencyId } });
    await prisma.payrollCyclePolicy.deleteMany({ where: { agencyId } });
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

  describe('attendance rules', () => {
    it('are the Owner’s only (403), never for the whole agency, and need a value (400)', async () => {
      const body = {
        scopeKind: 'DEPARTMENT',
        department: 'Sales',
        lateGraceMinutes: 30,
        reason: 'Sales starts slow',
      };
      expect((await post(manager, '/attendance-rules', body)).status).toBe(403);
      expect((await post(accounts, '/attendance-rules', body)).status).toBe(
        403,
      );
      expect((await get(manager, '/attendance-rules')).status).toBe(403);
      for (const bad of [
        { scopeKind: 'AGENCY' },
        { department: undefined },
        { lateGraceMinutes: null },
        { lateGraceMinutes: 241 },
        { activeHoursTargetMinutes: -1 },
        { employeeType: 'INTERN' },
        { reason: ' ' },
      ]) {
        const res = await post(boss, '/attendance-rules', { ...body, ...bad });
        expect(res.status, JSON.stringify(bad)).toBe(400);
      }
      const stranger = await post(boss, '/attendance-rules', {
        scopeKind: 'EMPLOYEE',
        userId: '00000000-0000-4000-8000-000000000999',
        lateGraceMinutes: 5,
        reason: 'Nobody',
      });
      expect(stranger.status).toBe(404);
    });

    it('apply the most specific scope per value: employee > group > department > agency', async () => {
      const shift = startedTenMinutesAgo();
      const sales = await createDeepa('RECRUITER', manager.id, {
        ...shift,
        department: 'Sales',
      });
      const salesOwn = await createDeepa('RECRUITER', manager.id, {
        ...shift,
        department: '  sales ',
      });
      const salesIntern = await createDeepa('RECRUITER', manager.id, {
        ...shift,
        department: 'Sales',
        employeeType: 'INTERN',
      });
      const ops = await createDeepa('RECRUITER', manager.id, {
        ...shift,
        department: 'Ops',
      });

      const dept = await post(boss, '/attendance-rules', {
        scopeKind: 'DEPARTMENT',
        department: 'Sales',
        lateGraceMinutes: 30,
        activeHoursTargetMinutes: 300,
        reason: 'Sales starts slow',
      });
      expect(dept.status, JSON.stringify(dept.body)).toBe(201);
      expect(dept.body).toMatchObject({
        scopeKind: 'DEPARTMENT',
        department: 'Sales',
        lateGraceMinutes: 30,
        lunchAllowanceMinutes: null,
        archivedAt: null,
      });
      const own = await post(boss, '/attendance-rules', {
        scopeKind: 'EMPLOYEE',
        userId: salesOwn.id,
        lateGraceMinutes: 0,
        activeHoursTargetMinutes: 0,
        reason: 'Held to the start time',
      });
      expect(own.status, JSON.stringify(own.body)).toBe(201);
      expect(own.body.person).toEqual({ id: salesOwn.id, name: 'Deepa' });
      const group = await post(boss, '/attendance-rules', {
        scopeKind: 'EMPLOYEE_TYPE',
        employeeType: 'INTERN',
        lateGraceMinutes: 0,
        reason: 'Interns on time',
      });
      expect(group.status, JSON.stringify(group.body)).toBe(201);

      const effective = async (user: TestUser) =>
        (await get(boss, `/attendance-rules/effective?userId=${user.id}`)).body;
      expect(await effective(sales)).toMatchObject({
        lateGraceMinutes: { value: 30, scopeKind: 'DEPARTMENT' },
        activeHoursTargetMinutes: { value: 300, scopeKind: 'DEPARTMENT' },
        lunchAllowanceMinutes: { value: 30, scopeKind: 'AGENCY' },
      });
      expect(await effective(salesOwn)).toMatchObject({
        lateGraceMinutes: { value: 0, scopeKind: 'EMPLOYEE' },
        activeHoursTargetMinutes: { value: 0, scopeKind: 'EMPLOYEE' },
      });
      // The group sets the grace only, so the target still comes from the department.
      expect(await effective(salesIntern)).toMatchObject({
        lateGraceMinutes: { value: 0, scopeKind: 'EMPLOYEE_TYPE' },
        activeHoursTargetMinutes: { value: 300, scopeKind: 'DEPARTMENT' },
      });
      // A rule for Sales leaves Ops on the agency settings.
      expect(await effective(ops)).toMatchObject({
        lateGraceMinutes: { value: 0, scopeKind: 'AGENCY' },
        activeHoursTargetMinutes: { value: 420, scopeKind: 'AGENCY' },
      });

      // Signing in checks the person in (D-156); the late mark is frozen with their grace.
      const lateOf = async (user: TestUser) => {
        await sessionFor(user);
        const day = await prisma.attendanceDay.findFirstOrThrow({
          where: { userId: user.id },
          select: { lateMinutes: true },
        });
        return day.lateMinutes;
      };
      expect(await lateOf(sales)).toBe(0);
      expect(await lateOf(salesOwn)).toBeGreaterThanOrEqual(9);
      expect(await lateOf(salesIntern)).toBeGreaterThanOrEqual(9);
      expect(await lateOf(ops)).toBeGreaterThanOrEqual(9);

      // Checking out at once is a short day: each shortfall carries the person's own target; a 0 target raises none.
      for (const user of [sales, salesOwn, ops]) {
        expect((await post(user, '/attendance/check-out')).status).toBe(200);
      }
      const targets = await prisma.attendanceShortfall.findMany({
        where: {
          attendanceDay: { userId: { in: [sales.id, salesOwn.id, ops.id] } },
        },
        select: {
          targetMinutes: true,
          attendanceDay: { select: { userId: true } },
        },
      });
      expect(
        Object.fromEntries(
          targets.map((t) => [t.attendanceDay.userId, t.targetMinutes]),
        ),
      ).toEqual({ [sales.id]: 300, [ops.id]: 420 });
    });

    it('scope the inactivity threshold and overtime like the other values, with 400 outside the limits (T-2331, D-22331)', async () => {
      const dev = await createDeepa('RECRUITER', manager.id, {
        department: 'Support',
      });
      const devOwn = await createDeepa('RECRUITER', manager.id, {
        department: 'Support',
      });
      const other = await createDeepa('RECRUITER', manager.id, {
        department: 'Billing',
      });
      const body = {
        scopeKind: 'DEPARTMENT',
        department: 'Support',
        idleMinutes: 2,
        overtimeMultiplierBp: 20_000,
        reason: 'Support watches the queue',
      };
      for (const bad of [
        { idleMinutes: 0 },
        { idleMinutes: 121 },
        { overtimeStandardMinutes: 59 },
        { overtimeStandardMinutes: 961 },
        { overtimeMultiplierBp: 9_999 },
        { overtimeMultiplierBp: 30_001 },
      ]) {
        const res = await post(boss, '/attendance-rules', { ...body, ...bad });
        expect(res.status, JSON.stringify(bad)).toBe(400);
      }
      expect((await post(boss, '/attendance-rules', body)).status).toBe(201);
      const own = await post(boss, '/attendance-rules', {
        scopeKind: 'EMPLOYEE',
        userId: devOwn.id,
        idleMinutes: 30,
        overtimeStandardMinutes: 420,
        reason: 'Works the long queue',
      });
      expect(own.status, JSON.stringify(own.body)).toBe(201);
      expect(own.body).toMatchObject({
        idleMinutes: 30,
        overtimeStandardMinutes: 420,
        overtimeMultiplierBp: null,
      });
      const effective = async (user: TestUser) =>
        (await get(boss, `/attendance-rules/effective?userId=${user.id}`)).body;
      expect(await effective(dev)).toMatchObject({
        idleMinutes: { value: 2, scopeKind: 'DEPARTMENT' },
        overtimeStandardMinutes: null,
        overtimeMultiplierBp: 20_000,
      });
      // The employee beats the department per value: its idle and standard day, the department's multiplier.
      expect(await effective(devOwn)).toMatchObject({
        idleMinutes: { value: 30, scopeKind: 'EMPLOYEE' },
        overtimeStandardMinutes: 420,
        overtimeMultiplierBp: 20_000,
      });
      // Billing keeps the agency's 5 minutes and the payroll policy for overtime.
      expect(await effective(other)).toMatchObject({
        idleMinutes: { value: 5, scopeKind: 'AGENCY' },
        overtimeStandardMinutes: null,
        overtimeMultiplierBp: null,
      });
    });

    it('replacing a scope archives its old set, and archiving falls back to the next scope', async () => {
      const person = await createDeepa('RECRUITER', manager.id, {
        department: 'Finance',
      });
      const first = await post(boss, '/attendance-rules', {
        scopeKind: 'DEPARTMENT',
        department: 'FINANCE',
        teaAllowanceMinutes: 15,
        reason: 'Long tea',
      });
      const second = await post(boss, '/attendance-rules', {
        scopeKind: 'DEPARTMENT',
        department: 'finance',
        teaAllowanceMinutes: 20,
        reason: 'Longer tea',
      });
      expect(second.status).toBe(201);
      const history = await get(boss, '/attendance-rules?archived=true');
      expect(
        history.body.items.find((r: { id: string }) => r.id === first.body.id),
      ).toMatchObject({ teaAllowanceMinutes: 15, archivedByName: 'Deepa' });
      const live = await get(boss, '/attendance-rules');
      expect(
        live.body.items.filter(
          (r: { department: string | null }) =>
            r.department?.toLowerCase() === 'finance',
        ),
      ).toHaveLength(1);
      const tea = async () =>
        (await get(boss, `/attendance-rules/effective?userId=${person.id}`))
          .body.teaAllowanceMinutes;
      expect(await tea()).toEqual({ value: 20, scopeKind: 'DEPARTMENT' });

      const archived = await post(
        boss,
        `/attendance-rules/${second.body.id}/archive`,
      );
      expect(archived.status).toBe(201);
      expect(archived.body.archivedAt).not.toBeNull();
      expect(await tea()).toEqual({ value: 10, scopeKind: 'AGENCY' });
      expect(
        (await post(boss, `/attendance-rules/${second.body.id}/archive`))
          .status,
      ).toBe(404);
    });
  });

  describe('payroll cycle versions', () => {
    it('take a scope; the same day is refused only within one scope (409)', async () => {
      const intern = await createDeepa('RECRUITER', manager.id, {
        employeeType: 'INTERN',
      });
      const base = {
        effectiveFrom: '2045-01-01',
        cycleStartDay: 1,
        reason: 'Scoped',
      };
      expect((await post(boss, '/payroll-cycle-policies', base)).status).toBe(
        201,
      );
      const group = await post(boss, '/payroll-cycle-policies', {
        ...base,
        scopeKind: 'EMPLOYEE_TYPE',
        employeeType: 'INTERN',
        cycleStartDay: 21,
      });
      expect(group.status, JSON.stringify(group.body)).toBe(201);
      expect(group.body).toMatchObject({
        scopeKind: 'EMPLOYEE_TYPE',
        employeeType: 'INTERN',
        department: null,
        person: null,
      });
      expect(
        (
          await post(boss, '/payroll-cycle-policies', {
            ...base,
            scopeKind: 'EMPLOYEE_TYPE',
            employeeType: 'INTERN',
          })
        ).status,
      ).toBe(409);
      expect(
        (
          await post(boss, '/payroll-cycle-policies', {
            ...base,
            scopeKind: 'DEPARTMENT',
          })
        ).status,
      ).toBe(400);
      const forIntern = await get(
        accounts,
        `/payroll-cycle-policies/for-month?month=2045-03&userId=${intern.id}`,
      );
      expect(forIntern.body).toMatchObject({
        cycleStartDay: 21,
        scopeKind: 'EMPLOYEE_TYPE',
        first: '2045-02-21',
      });
      const forAgency = await get(
        accounts,
        '/payroll-cycle-policies/for-month?month=2045-03',
      );
      expect(forAgency.body).toMatchObject({
        cycleStartDay: 1,
        scopeKind: 'AGENCY',
      });
      const list = await get(accounts, '/payroll-cycle-policies');
      // One version in force per scope (none yet: both start in 2045).
      expect(list.body.items).toHaveLength(2);
      await prisma.payrollCyclePolicy.deleteMany({
        where: { agencyId, effectiveFrom: toDbDate('2045-01-01') },
      });
    });

    it('a run pays each person on their most specific version: cycle and overtime (employee > department > agency)', async () => {
      const salary = 2_600_000;
      const joined = toDbDate('2005-08-28');
      // Joined 28 Aug. The agency runs the calendar month, so a payslip; a 26th-to-25th cycle ends 25 Aug, so none.
      const plain = await createDeepa('RECRUITER', manager.id, {
        salaryPaise: salary,
        joiningDate: joined,
        department: 'Ops',
      });
      const onOwnCycle = await createDeepa('RECRUITER', manager.id, {
        salaryPaise: salary,
        joiningDate: joined,
        department: 'Sales',
      });
      const salesOnDept = await createDeepa('RECRUITER', manager.id, {
        salaryPaise: salary,
        joiningDate: joined,
        department: 'Sales',
      });
      const salesBackOnMonth = await createDeepa('RECRUITER', manager.id, {
        salaryPaise: salary,
        joiningDate: toDbDate('2000-01-01'),
        department: 'Sales',
      });
      const version = (
        n: number,
        cycleStartDay: number,
        scope: {
          scopeKind: 'AGENCY' | 'DEPARTMENT' | 'EMPLOYEE';
          scopeValue: string;
          scopeUserId?: string;
        },
        overtimeMultiplierBp: number | null = null,
      ) => ({
        agencyId,
        version: n,
        effectiveFrom: toDbDate('2005-01-01'),
        cycleStartDay,
        overtimeMultiplierBp,
        reason: 'e2e scoped run',
        createdById: boss.id,
        ...scope,
      });
      await prisma.payrollCyclePolicy.createMany({
        data: [
          version(1, 1, { scopeKind: 'AGENCY', scopeValue: '' }),
          version(2, 26, { scopeKind: 'DEPARTMENT', scopeValue: 'sales' }),
          version(3, 26, {
            scopeKind: 'EMPLOYEE',
            scopeValue: onOwnCycle.id,
            scopeUserId: onOwnCycle.id,
          }),
          // Back on the calendar month, with overtime paid at 1.5 times.
          version(
            4,
            1,
            {
              scopeKind: 'EMPLOYEE',
              scopeValue: salesBackOnMonth.id,
              scopeUserId: salesBackOnMonth.id,
            },
            15_000,
          ),
        ],
      });
      // 09:00 to 19:00 on a weekday: 120 minutes over the 480-minute standard day.
      await prisma.attendanceDay.create({
        data: {
          userId: salesBackOnMonth.id,
          day: toDbDate('2005-08-10'),
          checkInAt: new Date('2005-08-10T09:00:00+05:30'),
          checkOutAt: new Date('2005-08-10T19:00:00+05:30'),
        },
      });

      const res = await post(accounts, '/payslips/run', { month: '2005-08' });
      expect(res.status, JSON.stringify(res.body)).toBe(200);
      const slips = await prisma.payslip.findMany({
        where: {
          userId: {
            in: [plain.id, onOwnCycle.id, salesOnDept.id, salesBackOnMonth.id],
          },
          month: toDbDate('2005-08-01'),
        },
        select: {
          userId: true,
          earnings: { select: { name: true, value: true } },
        },
      });
      const byUser = new Map(slips.map((s) => [s.userId, s]));
      // Ops: the agency's calendar month. Sales: the department's 26th cycle (ends 25 Aug, before they joined).
      // The employee version beats the department's: back on the calendar month, with overtime.
      expect(byUser.has(plain.id)).toBe(true);
      expect(byUser.has(onOwnCycle.id)).toBe(false);
      expect(byUser.has(salesOnDept.id)).toBe(false);
      expect(byUser.get(salesBackOnMonth.id)?.earnings).toContainEqual({
        name: 'Overtime',
        value: 120,
      });
      // The agency run pays no overtime to people on it.
      expect(
        byUser.get(plain.id)?.earnings.some((e) => e.name === 'Overtime'),
      ).toBe(false);
      expect(res.body.created).toBe(2);
    });

    it('an agency holds at most PAYROLL_CYCLE_VERSIONS_MAX versions (422), so every read of them is bounded', async () => {
      await prisma.payrollCyclePolicy.deleteMany({ where: { agencyId } });
      const person = await createDeepa('RECRUITER', manager.id);
      // Fill the cap with one person's daily versions in 2050.
      await prisma.payrollCyclePolicy.createMany({
        data: Array.from({ length: PAYROLL_CYCLE_VERSIONS_MAX }, (_, i) => ({
          agencyId,
          version: i + 1,
          scopeKind: 'EMPLOYEE' as const,
          scopeValue: person.id,
          scopeUserId: person.id,
          effectiveFrom: new Date(Date.UTC(2050, 0, 1 + i)),
          cycleStartDay: 1,
          reason: 'e2e cap',
          createdById: boss.id,
        })),
      });
      const res = await post(boss, '/payroll-cycle-policies', {
        effectiveFrom: '2049-01-01',
        cycleStartDay: 1,
        reason: 'One too many',
      });
      expect(res.status, JSON.stringify(res.body)).toBe(422);
      expect(
        await prisma.payrollCyclePolicy.count({ where: { agencyId } }),
      ).toBe(PAYROLL_CYCLE_VERSIONS_MAX);
      await prisma.payrollCyclePolicy.deleteMany({ where: { agencyId } });
    });

    it('a person’s own cycle moves only their attendance cutoff; approval and disbursement stay on the payslip month (T-2191, D-22191)', async () => {
      const salary = 3_000_000;
      const joined = toDbDate('2000-01-01');
      const onAgency = await createDeepa('RECRUITER', manager.id, {
        salaryPaise: salary,
        joiningDate: joined,
      });
      const onOwnCycle = await createDeepa('RECRUITER', manager.id, {
        salaryPaise: salary,
        joiningDate: joined,
      });
      const base = {
        agencyId,
        effectiveFrom: toDbDate('2006-01-01'),
        overtimeMultiplierBp: 15_000,
        reason: 'e2e own cycle',
        createdById: boss.id,
      };
      await prisma.payrollCyclePolicy.createMany({
        data: [
          // The agency runs the calendar month; this person runs the 26th to the 25th.
          {
            ...base,
            version: 1,
            cycleStartDay: 1,
            scopeKind: 'AGENCY',
            scopeValue: '',
          },
          {
            ...base,
            version: 2,
            cycleStartDay: 26,
            scopeKind: 'EMPLOYEE',
            scopeValue: onOwnCycle.id,
            scopeUserId: onOwnCycle.id,
          },
        ],
      });

      // The attendance cutoff: the agency's March ends on the 31st, the person's on 25 March (from 26 February).
      const agencyCycle = await get(
        accounts,
        `/payroll-cycle-policies/for-month?month=2006-03&userId=${onAgency.id}`,
      );
      const ownCycle = await get(
        accounts,
        `/payroll-cycle-policies/for-month?month=2006-03&userId=${onOwnCycle.id}`,
      );
      expect(agencyCycle.status, JSON.stringify(agencyCycle.body)).toBe(200);
      expect(agencyCycle.body).toMatchObject({
        first: '2006-03-01',
        last: '2006-03-31',
      });
      expect(ownCycle.body).toMatchObject({
        first: '2006-02-26',
        last: '2006-03-25',
        scopeKind: 'EMPLOYEE',
      });

      // Long days of 120 overtime minutes each (09:00 to 19:00). 27 and 28 Feb are only in the own cycle, 27 and 28 Mar
      // only in the agency's, so each person has two long days in their own cycle and one in the other one.
      const longDay = (userId: string, day: string) => ({
        userId,
        day: toDbDate(day),
        checkInAt: new Date(`${day}T09:00:00+05:30`),
        checkOutAt: new Date(`${day}T19:00:00+05:30`),
      });
      await prisma.attendanceDay.createMany({
        data: [
          longDay(onAgency.id, '2006-02-27'),
          longDay(onAgency.id, '2006-03-27'),
          longDay(onAgency.id, '2006-03-28'),
          longDay(onOwnCycle.id, '2006-02-27'),
          longDay(onOwnCycle.id, '2006-02-28'),
          longDay(onOwnCycle.id, '2006-03-27'),
        ],
      });
      const run = await post(accounts, '/payslips/run', { month: '2006-03' });
      expect(run.status, JSON.stringify(run.body)).toBe(200);
      const slips = await prisma.payslip.findMany({
        where: {
          userId: { in: [onAgency.id, onOwnCycle.id] },
          month: toDbDate('2006-03-01'),
          archivedAt: null,
        },
        select: {
          id: true,
          userId: true,
          earnings: { select: { name: true, value: true } },
        },
      });
      const slipOf = (userId: string) => {
        const slip = slips.find((s) => s.userId === userId);
        if (!slip) throw new Error(`No March payslip for ${userId}`);
        return slip;
      };
      const overtime = (userId: string) =>
        slipOf(userId).earnings.filter((e) => e.name === 'Overtime');
      // Each person's overtime is counted up to their own cutoff: the other cycle would give 120.
      expect(overtime(onAgency.id)).toEqual([{ name: 'Overtime', value: 240 }]);
      expect(overtime(onOwnCycle.id)).toEqual([
        { name: 'Overtime', value: 240 },
      ]);

      // Approval is by the payslip month: approving March approves both payslips, own cycle or not (the Owner
      // approves, since Accounts ran them).
      const approve = await post(boss, '/payroll-disbursements/approve', {
        month: '2006-03',
      });
      expect(approve.status, JSON.stringify(approve.body)).toBe(200);
      const approved = await prisma.payslip.findMany({
        where: { id: { in: slips.map((s) => s.id) } },
        select: { approvedAt: true },
      });
      expect(approved.every((s) => s.approvedAt !== null)).toBe(true);

      // Disbursement dates follow the payslip month too: 27 Feb is inside the person's cycle and still refused.
      const pay = (paidOn: string, reference: string) =>
        post(accounts, '/payroll-disbursements', {
          payslipId: slipOf(onOwnCycle.id).id,
          outcome: 'PAID',
          amountPaise: 100_000,
          reference,
          paidOn,
        });
      const early = await pay('2006-02-27', 'UTRT2191EARLY');
      expect(early.status, JSON.stringify(early.body)).toBe(400);
      expect(early.body.message).toBe(
        "The date can't be before the month this payslip is for.",
      );
      const onMonth = await pay('2006-03-01', 'UTRT2191MONTH');
      expect(onMonth.status, JSON.stringify(onMonth.body)).toBe(201);
      await prisma.payrollCyclePolicy.deleteMany({ where: { agencyId } });
    });

    it('scoped overtime from the attendance rules wins over the payroll policy (T-2331, D-22331)', async () => {
      await prisma.payrollCyclePolicy.deleteMany({ where: { agencyId } });
      const mk = (department: string) =>
        createDeepa('RECRUITER', manager.id, {
          salaryPaise: 2_200_000,
          joiningDate: toDbDate('2000-01-01'),
          department,
        });
      const fromPolicy = await mk('Ot Plain');
      const fromRule = await mk('Ot Rule');
      const ruleOnly = await mk('Ot Multiplier');
      // The agency version pays overtime at 1.5 times after a 480-minute day.
      await prisma.payrollCyclePolicy.create({
        data: {
          agencyId,
          version: 1,
          scopeKind: 'AGENCY',
          scopeValue: '',
          effectiveFrom: toDbDate('2005-01-01'),
          cycleStartDay: 1,
          overtimeMultiplierBp: 15_000,
          reason: 'e2e overtime',
          createdById: boss.id,
        },
      });
      await prisma.attendanceRuleOverride.createMany({
        data: [
          // A 420-minute standard day, paid at twice the rate.
          {
            agencyId,
            scopeKind: 'DEPARTMENT',
            scopeValue: 'ot rule',
            scopeLabel: 'Ot Rule',
            overtimeStandardMinutes: 420,
            overtimeMultiplierBp: 20_000,
            reason: 'e2e overtime',
            createdById: boss.id,
          },
          // Only the multiplier: the standard day stays the policy's 480.
          {
            agencyId,
            scopeKind: 'DEPARTMENT',
            scopeValue: 'ot multiplier',
            scopeLabel: 'Ot Multiplier',
            overtimeMultiplierBp: 10_000,
            reason: 'e2e overtime',
            createdById: boss.id,
          },
        ],
      });
      // 09:00 to 19:00 on a weekday: 600 worked minutes.
      for (const user of [fromPolicy, fromRule, ruleOnly]) {
        await prisma.attendanceDay.create({
          data: {
            userId: user.id,
            day: toDbDate('2005-09-14'),
            checkInAt: new Date('2005-09-14T09:00:00+05:30'),
            checkOutAt: new Date('2005-09-14T19:00:00+05:30'),
          },
        });
      }
      const res = await post(accounts, '/payslips/run', { month: '2005-09' });
      expect(res.status, JSON.stringify(res.body)).toBe(200);
      const slips = await prisma.payslip.findMany({
        where: {
          userId: { in: [fromPolicy.id, fromRule.id, ruleOnly.id] },
          month: toDbDate('2005-09-01'),
        },
        select: {
          userId: true,
          earnings: { select: { name: true, value: true, amountPaise: true } },
        },
      });
      const overtime = (id: string) =>
        slips
          .find((s) => s.userId === id)
          ?.earnings.find((e) => e.name === 'Overtime');
      expect(overtime(fromPolicy.id)?.value).toBe(120);
      expect(overtime(fromRule.id)?.value).toBe(180);
      expect(overtime(ruleOnly.id)?.value).toBe(120);
      // 2x on 180 minutes beats the policy's 1.5x on 120; 1x on 120 is below it.
      const paise = (id: string) => overtime(id)?.amountPaise ?? 0;
      expect(paise(fromRule.id)).toBeGreaterThan(paise(fromPolicy.id));
      expect(paise(ruleOnly.id)).toBeLessThan(paise(fromPolicy.id));
      await prisma.attendanceRuleOverride.deleteMany({ where: { agencyId } });
      await prisma.payrollCyclePolicy.deleteMany({ where: { agencyId } });
    });
  });
});
