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
 * Months of one financial year (April 2007 to March 2008) no other spec uses. The run pays everyone in the
 * database, so the payslips it writes for other spec files' people are deleted at once. Only the old regime is
 * given rules here, and only the test people are on it: every other person is on the new regime, which has no
 * rules, so no other spec's payroll sees any TDS.
 */
const APRIL = '2007-04';
const MAY = '2007-05';
const JUNE = '2007-06';
const JULY = '2007-07';
const MONTH_DATES = [APRIL, MAY, JUNE, JULY].map(
  (m) => new Date(`${m}-01T00:00:00.000Z`),
);

const rupees = (n: number) => n * 100;

/** Made-up rules for the tests: nothing here is a real rate. */
const OLD_RULES = {
  standardDeductionPaise: rupees(50_000),
  rebateLimitPaise: rupees(500_000),
  rebateMaxPaise: rupees(12_500),
  cessBasisPoints: 400,
  slabs: [
    { fromPaise: 0, rateBasisPoints: 0 },
    { fromPaise: rupees(300_000), rateBasisPoints: 500 },
    { fromPaise: rupees(600_000), rateBasisPoints: 1000 },
    { fromPaise: rupees(900_000), rateBasisPoints: 2000 },
  ],
};

describe('TDS on salary (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  const http = () => request(app.getHttpServer());

  let boss: TestUser;
  let manager: TestUser;
  let accounts: TestUser;
  let recruiter: TestUser;
  /** What the old regime held before the spec, put back after it (the dev database is shared). */
  let beforeOld: Awaited<ReturnType<typeof readOld>>;

  const readOld = () =>
    prisma.taxRegimeConfig.findUnique({
      where: {
        agencyId_regime: { agencyId: BOOTSTRAP_AGENCY_ID, regime: 'OLD' },
      },
      select: {
        standardDeductionPaise: true,
        rebateLimitPaise: true,
        rebateMaxPaise: true,
        cessBasisPoints: true,
        slabs: { select: { fromPaise: true, rateBasisPoints: true } },
      },
    });

  const as = async (user: TestUser) => ({
    Cookie: await sessionFor(user),
    'X-Requested-With': 'fetch',
  });
  const tax = async (
    user: TestUser,
    method: 'get' | 'put' | 'patch',
    path: string,
    body?: object,
  ) => {
    const req = http()
      [method](`/api/v1/tax${path}`)
      .set(await as(user));
    return body ? req.send(body) : req;
  };
  const setOldRules = (body: object = OLD_RULES) =>
    tax(boss, 'put', '/config/OLD', body);

  async function run(month: string) {
    const res = await http()
      .post('/api/v1/payslips/run')
      .set(await as(accounts))
      .send({ month });
    // Payslips written for other spec files' people go at once, so their cleanup isn't blocked.
    const others = { month: { in: MONTH_DATES }, userId: { notIn: userIds } };
    await prisma.payslipDeduction.deleteMany({ where: { payslip: others } });
    await prisma.payslipEarning.deleteMany({ where: { payslip: others } });
    await prisma.payslipEmployerContribution.deleteMany({
      where: { payslip: others },
    });
    await prisma.payslip.deleteMany({ where: others });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    return res;
  }

  const slipOf = (user: TestUser, month: string) =>
    prisma.payslip.findFirstOrThrow({
      where: {
        userId: user.id,
        month: new Date(`${month}-01T00:00:00.000Z`),
        archivedAt: null,
      },
      select: {
        id: true,
        grossPaise: true,
        deductionsPaise: true,
        tdsPaise: true,
        deductions: {
          select: {
            componentId: true,
            name: true,
            kind: true,
            value: true,
            amountPaise: true,
          },
        },
      },
    });

  /** A person paid monthly from the first month, so no other spec's earlier run pays them. */
  const person = (
    reportsTo: TestUser,
    salaryPaise: number,
    extra: object = {},
  ) =>
    createDeepa('RECRUITER', reportsTo.id, {
      salaryPaise,
      joiningDate: toDbDate('2007-04-01'),
      ...extra,
    });

  beforeAll(async () => {
    ({ app, prisma } = await bootApp());
    boss = await createDeepa('BOSS');
    manager = await createDeepa('MANAGER', boss.id);
    accounts = await createDeepa('ACCOUNTS', manager.id);
    recruiter = await createDeepa('RECRUITER', manager.id);
    beforeOld = await readOld();
    await prisma.taxSlab.deleteMany({ where: { config: { regime: 'OLD' } } });
    await prisma.taxRegimeConfig.deleteMany({ where: { regime: 'OLD' } });
  });

  afterAll(async () => {
    const mine = {
      OR: [{ userId: { in: userIds } }, { generatedById: { in: userIds } }],
    };
    await prisma.payslipVoid.deleteMany({
      where: { voidedById: { in: userIds } },
    });
    await prisma.payslipDeduction.deleteMany({ where: { payslip: mine } });
    await prisma.payslipEarning.deleteMany({ where: { payslip: mine } });
    await prisma.payslipEmployerContribution.deleteMany({
      where: { payslip: mine },
    });
    await prisma.payslip.deleteMany({ where: mine });
    await prisma.taxChange.deleteMany({
      where: {
        OR: [{ changedById: { in: userIds } }, { userId: { in: userIds } }],
      },
    });
    await prisma.taxSlab.deleteMany({ where: { config: { regime: 'OLD' } } });
    await prisma.taxRegimeConfig.deleteMany({ where: { regime: 'OLD' } });
    if (beforeOld) {
      const { slabs, ...fields } = beforeOld;
      const config = await prisma.taxRegimeConfig.create({
        data: { agencyId: BOOTSTRAP_AGENCY_ID, regime: 'OLD', ...fields },
        select: { id: true },
      });
      await prisma.taxSlab.createMany({
        data: slabs.map((slab) => ({ configId: config.id, ...slab })),
      });
    }
    for (const role of [...ROLES].reverse()) {
      await prisma.user.deleteMany({
        where: { id: { in: userIds }, role, reportsToId: { not: null } },
      });
    }
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await app.close();
  });

  describe('access', () => {
    it.each<[string, () => TestUser]>([
      ['Manager', () => manager],
      ['Accounts', () => accounts],
      ['Recruiter', () => recruiter],
    ])('refuses a %s on every route (403)', async (_, who) => {
      const id = randomUUID();
      expect((await tax(who(), 'get', '/config')).status).toBe(403);
      expect((await tax(who(), 'put', '/config/OLD', OLD_RULES)).status).toBe(
        403,
      );
      expect((await tax(who(), 'get', '/people')).status).toBe(403);
      expect(
        (await tax(who(), 'patch', `/people/${id}`, { regime: 'OLD' })).status,
      ).toBe(403);
      expect((await tax(who(), 'get', '/changes')).status).toBe(403);
    });

    it('refuses a write without X-Requested-With (403)', async () => {
      const res = await http()
        .put('/api/v1/tax/config/OLD')
        .set('Cookie', await sessionFor(boss))
        .send(OLD_RULES);
      expect(res.status).toBe(403);
    });
  });

  describe('the rules in Settings', () => {
    it('answers both regimes as not configured until the Owner enters them, the new one first', async () => {
      const res = await tax(boss, 'get', '/config');
      expect(res.status).toBe(200);
      const old = res.body.regimes[1];
      expect(res.body.regimes[0].regime).toBe('NEW');
      expect(old).toMatchObject({
        regime: 'OLD',
        configured: false,
        slabs: [],
      });
    });

    it('the Owner enters the slabs, standard deduction, rebate and cess, each change leaving one audit row', async () => {
      const first = await setOldRules();
      expect(first.status, JSON.stringify(first.body)).toBe(200);
      expect(first.body).toEqual({
        regime: 'OLD',
        configured: true,
        ...OLD_RULES,
      });
      expect((await tax(boss, 'get', '/config')).body.regimes[1]).toEqual(
        first.body,
      );
      // The same rules again change nothing and write nothing.
      expect((await setOldRules()).status).toBe(200);
      const edited = await setOldRules({ ...OLD_RULES, cessBasisPoints: 300 });
      expect(edited.body.cessBasisPoints).toBe(300);
      const log = await prisma.taxChange.findMany({
        where: { changedById: boss.id, kind: 'CONFIG', regime: 'OLD' },
        orderBy: { createdAt: 'asc' },
        select: { fromValue: true, toValue: true },
      });
      expect(log).toHaveLength(2);
      expect(log[0]).toEqual({ fromValue: null, toValue: OLD_RULES });
      expect(log[1]).toEqual({
        fromValue: OLD_RULES,
        toValue: { ...OLD_RULES, cessBasisPoints: 300 },
      });
      const changes = await tax(boss, 'get', '/changes');
      expect(changes.status).toBe(200);
      expect(changes.body.items[0]).toMatchObject({
        kind: 'CONFIG',
        regime: 'OLD',
        changedBy: { id: boss.id },
        toRules: { cessBasisPoints: 300 },
        fromRules: { cessBasisPoints: 400 },
      });
      await setOldRules();
    });

    it.each<[string, object]>([
      ['no slabs', { ...OLD_RULES, slabs: [] }],
      [
        'a first slab above 0',
        { ...OLD_RULES, slabs: [{ fromPaise: 100, rateBasisPoints: 0 }] },
      ],
      [
        'two slabs starting at the same place',
        {
          ...OLD_RULES,
          slabs: [
            { fromPaise: 0, rateBasisPoints: 0 },
            { fromPaise: 5, rateBasisPoints: 500 },
            { fromPaise: 5, rateBasisPoints: 900 },
          ],
        },
      ],
      [
        'a rate above 100%',
        { ...OLD_RULES, slabs: [{ fromPaise: 0, rateBasisPoints: 10_001 }] },
      ],
      [
        'a negative standard deduction',
        { ...OLD_RULES, standardDeductionPaise: -1 },
      ],
      [
        'a rebate limit with no rebate amount',
        { ...OLD_RULES, rebateMaxPaise: 0 },
      ],
      ['a cess above 100%', { ...OLD_RULES, cessBasisPoints: 10_001 }],
      ['a fractional amount', { ...OLD_RULES, rebateLimitPaise: 1.5 }],
      ['an unknown field', { ...OLD_RULES, extra: true }],
      ['no body fields', {}],
    ])('rejects %s (400) and changes nothing', async (_, body) => {
      const before = await prisma.taxChange.count({
        where: { changedById: boss.id },
      });
      expect((await setOldRules(body)).status).toBe(400);
      expect(
        await prisma.taxChange.count({ where: { changedById: boss.id } }),
      ).toBe(before);
    });

    it('rejects an unknown regime (400)', async () => {
      expect((await tax(boss, 'put', '/config/ELDER', OLD_RULES)).status).toBe(
        400,
      );
    });

    it('the database refuses a malformed rule written around the API', async () => {
      const config = await prisma.taxRegimeConfig.findUniqueOrThrow({
        where: {
          agencyId_regime: { agencyId: BOOTSTRAP_AGENCY_ID, regime: 'OLD' },
        },
        select: { id: true },
      });
      await expect(
        prisma.taxSlab.create({
          data: { configId: config.id, fromPaise: 1, rateBasisPoints: 20_000 },
        }),
      ).rejects.toThrow();
      await expect(
        prisma.taxRegimeConfig.update({
          where: {
            agencyId_regime: { agencyId: BOOTSTRAP_AGENCY_ID, regime: 'OLD' },
          },
          data: { rebateLimitPaise: 100, rebateMaxPaise: 0 },
        }),
      ).rejects.toThrow();
    });
  });

  describe("each person's regime", () => {
    it('defaults to the new regime, and the Owner changes it with one audit row', async () => {
      const deepa = await createDeepa('RECRUITER', manager.id);
      const list = await tax(
        boss,
        'get',
        `/people?q=${encodeURIComponent(deepa.email)}`,
      );
      expect(list.status).toBe(200);
      expect(list.body.items).toEqual([
        expect.objectContaining({ id: deepa.id, taxRegime: 'NEW' }),
      ]);
      const res = await tax(boss, 'patch', `/people/${deepa.id}`, {
        regime: 'OLD',
      });
      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({ id: deepa.id, taxRegime: 'OLD' });
      // The same regime again writes nothing.
      expect(
        (await tax(boss, 'patch', `/people/${deepa.id}`, { regime: 'OLD' }))
          .status,
      ).toBe(200);
      const log = await prisma.taxChange.findMany({
        where: { userId: deepa.id },
        select: {
          kind: true,
          fromValue: true,
          toValue: true,
          changedById: true,
        },
      });
      expect(log).toEqual([
        {
          kind: 'PERSON_REGIME',
          fromValue: { regime: 'NEW' },
          toValue: { regime: 'OLD' },
          changedById: boss.id,
        },
      ]);
      const filtered = await tax(
        boss,
        'get',
        `/people?q=${encodeURIComponent(deepa.email)}&regime=NEW`,
      );
      expect(filtered.body.total).toBe(0);
      const changes = await tax(boss, 'get', '/changes');
      expect(changes.body.items[0]).toMatchObject({
        kind: 'PERSON_REGIME',
        user: { id: deepa.id },
        fromRegime: 'NEW',
        toRegime: 'OLD',
      });
    });

    it('is a 404 for an unknown or an archived person and a 400 for a bad regime or id', async () => {
      expect(
        (await tax(boss, 'patch', `/people/${randomUUID()}`, { regime: 'OLD' }))
          .status,
      ).toBe(404);
      const gone = await createDeepa('RECRUITER', manager.id);
      await prisma.user.update({
        where: { id: gone.id },
        data: { archivedAt: new Date() },
      });
      expect(
        (await tax(boss, 'patch', `/people/${gone.id}`, { regime: 'OLD' }))
          .status,
      ).toBe(404);
      expect(
        (
          await tax(boss, 'patch', `/people/${recruiter.id}`, {
            regime: 'MIDDLE',
          })
        ).status,
      ).toBe(400);
      expect(
        (await tax(boss, 'patch', '/people/not-an-id', { regime: 'OLD' }))
          .status,
      ).toBe(400);
      const list = await tax(
        boss,
        'get',
        `/people?q=${encodeURIComponent(gone.email)}`,
      );
      expect(list.body.total).toBe(0);
    });

    it('pages the list', async () => {
      const res = await tax(boss, 'get', '/people?page=1&pageSize=2');
      expect(res.status).toBe(200);
      expect(res.body.items.length).toBeLessThanOrEqual(2);
      expect(res.body).toMatchObject({ page: 1, pageSize: 2 });
      expect((await tax(boss, 'get', '/people?pageSize=1000')).status).toBe(
        400,
      );
    });
  });

  describe('the payslip’s TDS follows the person’s year-to-date pay', () => {
    let oldRegime: TestUser;
    let newRegime: TestUser;

    beforeAll(async () => {
      await setOldRules();
      oldRegime = await person(manager, rupees(100_000), { taxRegime: 'OLD' });
      newRegime = await person(manager, rupees(100_000));
    });

    it('takes an even share of the year’s tax from April, as a TDS line inside the deductions', async () => {
      await run(APRIL);
      // 12 x 100,000: taxable 1,150,000 -> 95,000 + cess 3,800 = 98,800 over 12 months
      const slip = await slipOf(oldRegime, APRIL);
      expect(slip.tdsPaise).toBe(823_333);
      expect(slip.deductionsPaise).toBe(823_333);
      expect(slip.deductions).toEqual([
        {
          componentId: null,
          name: 'TDS (old regime)',
          kind: 'FLAT_PAISE',
          value: 823_333,
          amountPaise: 823_333,
        },
      ]);
      // The new regime has no rules entered, so nothing is taken.
      expect((await slipOf(newRegime, APRIL)).tdsPaise).toBe(0);
    });

    it('shows the TDS on the payslip response, in the net and flagged as the TDS line', async () => {
      const slip = await slipOf(oldRegime, APRIL);
      const res = await http()
        .get(`/api/v1/payslips/${slip.id}`)
        .set(await as(accounts));
      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({
        tdsPaise: 823_333,
        deductionsPaise: 823_333,
        netPaise: rupees(100_000) - 823_333,
        deductions: [
          expect.objectContaining({ name: 'TDS (old regime)', tds: true }),
        ],
      });
      const pdf = await http()
        .get(`/api/v1/payslips/${slip.id}/pdf`)
        .set(await as(accounts))
        .buffer(true)
        .parse((r, cb) => {
          const chunks: Buffer[] = [];
          r.on('data', (c: Buffer) => chunks.push(c));
          r.on('end', () => cb(null, Buffer.concat(chunks)));
        });
      expect(pdf.status).toBe(200);
      expect((pdf.body as Buffer).toString('latin1')).toContain(
        '(TDS \\(old regime\\))',
      );
    });

    it('follows a raise: May’s instalment moves the rest of the year', async () => {
      await prisma.user.update({
        where: { id: oldRegime.id },
        data: { salaryPaise: rupees(150_000) },
      });
      await run(MAY);
      // paid 100,000 and 823,333 taken; 11 months left at 150,000: 100,000 + 1,650,000 = 1,750,000
      // taxable 1,700,000 -> 15,000 + 30,000 + 160,000 = 205,000 + cess 8,200 = 213,200
      expect((await slipOf(oldRegime, MAY)).tdsPaise).toBe(
        Math.round((rupees(213_200) - 823_333) / 11),
      );
    });

    it('does not count a voided payslip: the next month projects from what is really in force', async () => {
      const june = await person(manager, rupees(100_000), {
        taxRegime: 'OLD',
        joiningDate: toDbDate('2007-06-01'),
      });
      await run(JUNE);
      // joined in June: 10 months left at 100,000 = 1,000,000: taxable 950,000 -> 55,000 + cess 2,200 over 10
      const first = await slipOf(june, JUNE);
      expect(first.tdsPaise).toBe(Math.round(rupees(57_200) / 10));
      const voided = await http()
        .post(`/api/v1/payslips/${first.id}/void`)
        .set(await as(accounts))
        .send({ reason: 'Wrong month for the test.' });
      expect(voided.status, JSON.stringify(voided.body)).toBe(200);
      await run(JULY);
      // June's payslip is void, so July starts from nothing: 9 months at 100,000 = 900,000
      // taxable 850,000 -> 15,000 + 25,000 = 40,000 + cess 1,600 over 9
      expect((await slipOf(june, JULY)).tdsPaise).toBe(
        Math.round(rupees(41_600) / 9),
      );
    });

    it('does not move an issued payslip when the rules change afterwards', async () => {
      const before = await slipOf(oldRegime, APRIL);
      await setOldRules({ ...OLD_RULES, cessBasisPoints: 0 });
      const after = await slipOf(oldRegime, APRIL);
      expect(after.tdsPaise).toBe(before.tdsPaise);
      await setOldRules();
    });

    it('running payroll again for a month writes nothing new', async () => {
      // The run reads every salaried user in the shared database, so `created` also counts other
      // specs' people (T-819). Check only this spec's own people: the same payslips, none added.
      const mine = {
        userId: { in: [oldRegime.id, newRegime.id] },
        month: MONTH_DATES[0],
        archivedAt: null,
      };
      const idsOf = async () =>
        (
          await prisma.payslip.findMany({
            where: mine,
            select: { id: true },
            orderBy: { id: 'asc' },
          })
        ).map((slip) => slip.id);
      const before = await idsOf();
      expect(before).toHaveLength(2);
      const res = await run(APRIL);
      expect(res.status, JSON.stringify(res.body)).toBe(200);
      // Same ids: the rerun wrote no payslip for either of this spec's people.
      expect(await idsOf()).toEqual(before);
    });
  });
});
