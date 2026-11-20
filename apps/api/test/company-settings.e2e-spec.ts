import { INestApplication } from '@nestjs/common';
import { BOOTSTRAP_AGENCY_ID } from './../src/common/agency.js';
import { ROLES, type Role } from '@fa/shared';
import request from 'supertest';
import { PrismaService } from './../src/prisma/prisma.service.js';
import {
  COMPANY_GSTIN,
  COMPANY_STATE,
  COMPANY_STATUTORY,
  ensureCompanySettings,
  restoreCompanySettings,
} from './company-settings-fixture.js';
import {
  type TestUser,
  bootApp,
  createDeepa,
  sessionFor,
  userIds,
} from './helpers.js';

// T-501 (D-038): First Attempt's own GSTIN and state. The row is shared with the other finance
// specs running in parallel, so every PUT here writes the fixture values back.
describe('Company settings (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;

  const http = () => request(app.getHttpServer());
  const get = (cookie: string) =>
    http().get('/api/v1/company-settings').set('Cookie', cookie);
  const put = (cookie: string, body: object) =>
    http()
      .put('/api/v1/company-settings')
      .set('Cookie', cookie)
      .set('X-Requested-With', 'fetch')
      .send(body);

  let cookies: Record<Role, string>;
  let boss: TestUser;

  beforeAll(async () => {
    ({ app, prisma } = await bootApp());

    await ensureCompanySettings(prisma);
    boss = await createDeepa('BOSS');
    const manager = await createDeepa('MANAGER', boss.id);
    const tl = await createDeepa('TL', manager.id);
    const recruiter = await createDeepa('RECRUITER', tl.id);
    const accounts = await createDeepa('ACCOUNTS', manager.id);
    cookies = {
      BOSS: await sessionFor(boss),
      MANAGER: await sessionFor(manager),
      TL: await sessionFor(tl),
      RECRUITER: await sessionFor(recruiter),
      ACCOUNTS: await sessionFor(accounts),
    };
  });

  afterAll(async () => {
    await restoreCompanySettings(prisma);
    await prisma.companySettingsChange.deleteMany({
      where: { changedById: { in: userIds } },
    });
    for (const role of [...ROLES].reverse()) {
      await prisma.user.deleteMany({
        where: { id: { in: userIds }, role, reportsToId: { not: null } },
      });
    }
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await app.close();
  });

  it('is read by the Owner and Accounts (200) and refused to Manager, TL and Recruiter (403)', async () => {
    for (const role of ['BOSS', 'ACCOUNTS'] as const) {
      const res = await get(cookies[role]).expect(200);
      expect(res.body).toMatchObject({
        gstin: COMPANY_GSTIN,
        state: COMPANY_STATE,
      });
    }
    for (const role of ['MANAGER', 'TL', 'RECRUITER'] as const) {
      await get(cookies[role]).expect(403);
    }
  });

  it('is set by the Owner: trims the state, upper-cases the GSTIN and records who set it (200)', async () => {
    const res = await put(cookies.BOSS, {
      gstin: COMPANY_GSTIN.toLowerCase(),
      state: `  ${COMPANY_STATE}  `,
    });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body).toMatchObject({
      gstin: COMPANY_GSTIN,
      state: COMPANY_STATE,
    });
    const row = await prisma.companySettings.findFirstOrThrow({
      where: { agencyId: BOOTSTRAP_AGENCY_ID },
      select: { updatedById: true },
    });
    expect(row.updatedById).toBe(boss.id);
    expect(
      await prisma.companySettings.count({
        where: { agencyId: BOOTSTRAP_AGENCY_ID },
      }),
    ).toBe(1);
  });

  it('keeps one row when two Owners set it at once (200 and 200)', async () => {
    const results = await Promise.all([
      put(cookies.BOSS, { gstin: COMPANY_GSTIN, state: COMPANY_STATE }),
      put(cookies.BOSS, { gstin: COMPANY_GSTIN, state: COMPANY_STATE }),
    ]);
    expect(results.map((r) => r.status)).toEqual([200, 200]);
    expect(
      await prisma.companySettings.count({
        where: { agencyId: BOOTSTRAP_AGENCY_ID },
      }),
    ).toBe(1);
  });

  it('validates the GSTIN format and a missing state (400)', async () => {
    const before = await get(cookies.BOSS).expect(200);
    for (const body of [
      { gstin: 'NOT-A-GSTIN', state: COMPANY_STATE },
      { gstin: '27AAPFU0939F1Z', state: COMPANY_STATE },
      { gstin: COMPANY_GSTIN, state: '   ' },
      { gstin: COMPANY_GSTIN },
      { state: COMPANY_STATE },
      { gstin: COMPANY_GSTIN, state: COMPANY_STATE, updatedById: boss.id },
    ]) {
      await put(cookies.BOSS, body).expect(400);
    }
    const after = await get(cookies.BOSS).expect(200);
    expect(after.body).toEqual(before.body);
  });

  it('answers what the API works out: state code, PAN, rate, prefix, next number and nothing missing (T-857, D-201, D-202)', async () => {
    for (const role of ['BOSS', 'ACCOUNTS'] as const) {
      const res = await get(cookies[role]).expect(200);
      expect(res.body).toMatchObject({
        stateCode: '27',
        pan: 'AAPFU0939F',
        gstRatePercent: 18,
        numberPrefix: 'FA',
        missing: [],
      });
      expect(res.body.nextInvoiceNumber).toMatch(/^FA\/\d{2}-\d{2}\/\d{4,}$/);
    }
  });

  it('refuses a GSTIN whose check character is wrong, on the gstin field (400, T-857, D-203)', async () => {
    const before = await get(cookies.BOSS).expect(200);
    const res = await put(cookies.BOSS, {
      gstin: '27AAPFU0939F1ZA',
      state: COMPANY_STATE,
    }).expect(400);
    expect(res.body.fields.gstin[0]).toContain('does not pass the check');
    expect((await get(cookies.BOSS).expect(200)).body).toEqual(before.body);
  });

  it('refuses a state the GSTIN does not name, and a GSTIN with no GST state, on their own fields (400, D-203)', async () => {
    const wrongState = await put(cookies.BOSS, {
      gstin: COMPANY_GSTIN,
      state: 'Karnataka',
    }).expect(400);
    expect(wrongState.body.fields.state[0]).toContain('which is Maharashtra');
    // 28AAPFU0939F1Z? with its own correct check character: a well-formed GSTIN of a retired state code.
    const retired = await put(cookies.BOSS, {
      gstin: '28AAPFU0939F1ZT',
      state: COMPANY_STATE,
    }).expect(400);
    expect(retired.body.fields.gstin[0]).toContain('not a GST state code');
  });

  it('keeps the state as the GSTIN names it when typed in another case (200, D-203)', async () => {
    const res = await put(cookies.BOSS, {
      gstin: COMPANY_GSTIN,
      state: COMPANY_STATE.toUpperCase(),
    });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body.state).toBe(COMPANY_STATE);
  });

  it('is changed by nobody but the Owner: Accounts, Manager, TL and Recruiter get 403', async () => {
    for (const role of ['ACCOUNTS', 'MANAGER', 'TL', 'RECRUITER'] as const) {
      await put(cookies[role], {
        gstin: '29AAPFU0939F1ZT',
        state: 'Karnataka',
      }).expect(403);
    }
    const res = await get(cookies.BOSS).expect(200);
    expect(res.body.gstin).toBe(COMPANY_GSTIN);
  });

  // T-518 (D-098): the statutory values an invoice prints. The row is shared with the finance specs
  // running in parallel, so each test changes only optional values and writes the fixture back.
  describe('statutory values (T-518)', () => {
    const base = { gstin: COMPANY_GSTIN, state: COMPANY_STATE };
    afterEach(async () => {
      await restoreCompanySettings(prisma);
    });

    it('answers the statutory values the Owner and Accounts read', async () => {
      for (const role of ['BOSS', 'ACCOUNTS'] as const) {
        const res = await get(cookies[role]).expect(200);
        expect(res.body).toMatchObject(COMPANY_STATUTORY);
      }
    });

    it('is set by the Owner: trims, upper-cases the IFSC and stores the values (200)', async () => {
      const res = await put(cookies.BOSS, {
        ...base,
        ...COMPANY_STATUTORY,
        legalName: '  Deepa Staffing Private Limited  ',
        bankIfsc: 'test0000009',
        sacCode: '998511',
      });
      expect(res.status, JSON.stringify(res.body)).toBe(200);
      expect(res.body).toMatchObject({
        ...COMPANY_STATUTORY,
        legalName: 'Deepa Staffing Private Limited',
        bankIfsc: 'TEST0000009',
        sacCode: '998511',
      });
      const row = await prisma.companySettings.findFirstOrThrow({
        select: { bankIfsc: true, sacCode: true },
      });
      expect(row).toEqual({ bankIfsc: 'TEST0000009', sacCode: '998511' });
    });

    it('leaves a value the body omits as it is, and clears one sent null or empty (200)', async () => {
      const res = await put(cookies.BOSS, {
        ...base,
        terms: null,
        signatoryTitle: '   ',
      });
      expect(res.status, JSON.stringify(res.body)).toBe(200);
      expect(res.body).toMatchObject({
        legalName: COMPANY_STATUTORY.legalName,
        bankName: COMPANY_STATUTORY.bankName,
        terms: null,
        signatoryTitle: null,
      });
    });

    it('validates the IFSC, account number, SAC code and lengths (400)', async () => {
      for (const extra of [
        { bankIfsc: 'NOT AN IFSC' },
        { bankIfsc: 'TEST1000001' },
        { bankAccountNumber: '12 34' },
        { bankAccountNumber: '123' },
        { sacCode: '99' },
        { sacCode: 'ABCDEF' },
        { legalName: 'x'.repeat(201) },
        { address: 'x'.repeat(501) },
        { terms: 'x'.repeat(1001) },
        { signatoryName: 7 },
      ]) {
        await put(cookies.BOSS, { ...base, ...extra }).expect(400);
      }
      const after = await get(cookies.BOSS).expect(200);
      expect(after.body).toMatchObject(COMPANY_STATUTORY);
    });

    // T-2210 (D-22210): one change row per write, every field in clear but the bank account number.
    it('writes one change row with who, when and the values before and after, the account number masked', async () => {
      const startedAt = new Date();
      const res = await put(cookies.BOSS, {
        ...base,
        bankAccountNumber: '000987654321',
        signatoryName: 'Deepa R',
        terms: null,
      });
      expect(res.status, JSON.stringify(res.body)).toBe(200);
      const rows = await prisma.companySettingsChange.findMany({
        where: { changedById: boss.id, createdAt: { gte: startedAt } },
      });
      expect(rows).toHaveLength(1);
      expect(rows[0].agencyId).toBe(BOOTSTRAP_AGENCY_ID);
      expect(rows[0].changes).toEqual([
        { field: 'bankAccountNumber', from: '****6789', to: '****4321' },
        { field: 'terms', from: COMPANY_STATUTORY.terms, to: null },
        {
          field: 'signatoryName',
          from: COMPANY_STATUTORY.signatoryName,
          to: 'Deepa R',
        },
      ]);
      expect(JSON.stringify(rows[0].changes)).not.toContain('000987654321');
      expect(JSON.stringify(rows[0].changes)).not.toContain('000123456789');

      // The same values again change nothing and write no row.
      await put(cookies.BOSS, {
        ...base,
        bankAccountNumber: '000987654321',
      }).expect(200);
      expect(
        await prisma.companySettingsChange.count({
          where: { changedById: boss.id, createdAt: { gte: startedAt } },
        }),
      ).toBe(1);

      // The Owner and Accounts read the trail; the bank number stays masked.
      for (const role of ['BOSS', 'ACCOUNTS'] as const) {
        const trail = await http()
          .get('/api/v1/company-settings/changes?pageSize=100')
          .set('Cookie', cookies[role])
          .expect(200);
        const mine = trail.body.items.find(
          (i: { id: string }) => i.id === rows[0].id,
        );
        expect(mine).toMatchObject({
          changedBy: { id: boss.id, name: boss.name },
          createdAt: rows[0].createdAt.toISOString(),
        });
        expect(mine.changes[0]).toEqual({
          field: 'bankAccountNumber',
          label: 'Bank account number',
          from: '****6789',
          to: '****4321',
        });
      }
      for (const role of ['MANAGER', 'TL', 'RECRUITER'] as const) {
        await http()
          .get('/api/v1/company-settings/changes')
          .set('Cookie', cookies[role])
          .expect(403);
      }

      // An Audit Center row names the fields, never the values.
      const audit = await http()
        .get(`/api/v1/audit-events?area=SETTINGS&actorId=${boss.id}`)
        .set('Cookie', cookies.BOSS)
        .expect(200);
      expect(
        audit.body.items.map((i: { action: string; detail: string }) => [
          i.action,
          i.detail,
        ]),
      ).toContainEqual([
        'Company settings changed',
        'Bank account number, Terms, Signatory name',
      ]);
    });

    it('keeps the trail append-only on the app’s own connections', async () => {
      await put(cookies.BOSS, { ...base, signatoryName: 'Deepa K' }).expect(
        200,
      );
      const row = await prisma.companySettingsChange.findFirstOrThrow({
        where: { changedById: boss.id },
        orderBy: { createdAt: 'desc' },
      });
      const appDb = app.get(PrismaService);
      await expect(
        appDb.companySettingsChange.update({
          where: { id: row.id },
          data: { changes: [] },
        }),
      ).rejects.toThrow(/append-only/);
      await expect(
        appDb.companySettingsChange.delete({ where: { id: row.id } }),
      ).rejects.toThrow(/append-only/);
    });

    it('is changed by nobody but the Owner (403)', async () => {
      for (const role of ['ACCOUNTS', 'MANAGER', 'TL', 'RECRUITER'] as const) {
        await put(cookies[role], { ...base, legalName: 'Not allowed' }).expect(
          403,
        );
      }
      const res = await get(cookies.BOSS).expect(200);
      expect(res.body.legalName).toBe(COMPANY_STATUTORY.legalName);
    });
  });
});
