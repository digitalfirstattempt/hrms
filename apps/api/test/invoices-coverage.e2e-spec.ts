import { randomInt, randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { addDays, indiaDay, toDbDate } from './../src/common/date-only.js';
import { PrismaService } from './../src/prisma/prisma.service.js';
import {
  COMPANY_GSTIN,
  COMPANY_STATE,
  COMPANY_STATUTORY,
} from './company-settings-fixture.js';
import {
  type TestUser,
  bootApp,
  createDeepa,
  deleteAgencySubscriptions,
  sessionFor,
  userIds,
} from './helpers.js';

const TODAY = indiaDay(new Date());
const randomPhone = () =>
  `7${String(randomInt(0, 1_000_000_000)).padStart(9, '0')}`;

/** Invoices: the amount in words at every size, the PDF over a page, and the refusals a raise makes before it writes. */
describe('Invoices coverage (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let agencyId: string;
  let boss: TestUser;
  let manager: TestUser;
  let accounts: TestUser;
  let tl: TestUser;
  let recruiter: TestUser;
  let otherManager: TestUser;
  const c: Record<string, string> = {};
  const clientIds: string[] = [];

  const http = () => request(app.getHttpServer());
  const get = (cookie: string, path: string) =>
    http().get(`/api/v1${path}`).set('Cookie', cookie);
  const post = (cookie: string, path: string, body: object = {}) =>
    http()
      .post(`/api/v1${path}`)
      .set('Cookie', cookie)
      .set('X-Requested-With', 'fetch')
      .send(body);

  async function makeClient(extra: object = {}) {
    const row = await prisma.client.create({
      data: {
        agencyId,
        name: `Deepa Textiles ${randomUUID().slice(0, 8)}`,
        gstin: '27BBBBB1111B1Z5',
        address: '7 Sample Lane, Pune, Maharashtra 411002',
        feePaise: 3_600_000,
        billingDays: 0,
        managerId: manager.id,
        createdById: boss.id,
        ...extra,
      },
      select: { id: true, name: true },
    });
    clientIds.push(row.id);
    return row;
  }

  /** A joined candidate whose job carries its own fee, billable now. */
  async function placement(clientId: string, feePaise: number | null) {
    const candidate = await prisma.candidate.create({
      data: {
        agencyId,
        name: `Deepa ${randomUUID().slice(0, 8)}`,
        phone: randomPhone(),
        ownerId: recruiter.id,
      },
      select: { id: true },
    });
    const requirement = await prisma.requirement.create({
      data: {
        clientId,
        title: `Telecaller ${randomUUID().slice(0, 8)}`,
        feePaise,
        createdById: manager.id,
      },
      select: { id: true },
    });
    const submission = await prisma.submission.create({
      data: {
        candidateId: candidate.id,
        requirementId: requirement.id,
        ownerId: recruiter.id,
        stage: 'JOINED',
      },
      select: { id: true },
    });
    const joining = await prisma.joining.create({
      data: {
        submissionId: submission.id,
        joiningDate: toDbDate(addDays(TODAY, -5)),
        billingDays: 0,
        createdById: manager.id,
      },
      select: { id: true },
    });
    return joining.id;
  }

  async function raise(clientId: string, feePaise: number, extra: object = {}) {
    const joiningId = await placement(clientId, feePaise);
    const res = await post(c.accounts, '/invoices', {
      clientId,
      joiningIds: [joiningId],
      ...extra,
    });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    return res.body as {
      id: string;
      totalPaise: number;
      statutory: { totalInWords: string | null };
    };
  }

  beforeAll(async () => {
    ({ app, prisma } = await bootApp());
    agencyId = (
      await prisma.agency.create({
        data: { name: `Deepa Invoices Coverage ${randomUUID().slice(0, 8)}` },
      })
    ).id;
    const here = { agencyId };
    boss = await createDeepa('BOSS', null, here);
    manager = await createDeepa('MANAGER', boss.id, here);
    otherManager = await createDeepa('MANAGER', boss.id, here);
    accounts = await createDeepa('ACCOUNTS', manager.id, here);
    tl = await createDeepa('TL', manager.id, here);
    recruiter = await createDeepa('RECRUITER', tl.id, here);
    c.boss = await sessionFor(boss);
    c.manager = await sessionFor(manager);
    c.otherManager = await sessionFor(otherManager);
    c.accounts = await sessionFor(accounts);
    c.tl = await sessionFor(tl);
    c.recruiter = await sessionFor(recruiter);
    await prisma.companySettings.create({
      data: {
        agencyId,
        gstin: COMPANY_GSTIN,
        state: COMPANY_STATE,
        ...COMPANY_STATUTORY,
        updatedById: boss.id,
      },
    });
  });

  afterAll(async () => {
    const mine = { clientId: { in: clientIds } };
    await prisma.invoiceEligibilityOverride.deleteMany({
      where: { invoice: mine },
    });
    await prisma.invoiceLine.deleteMany({ where: { invoice: mine } });
    await prisma.invoice.deleteMany({ where: mine });
    const subs = { requirement: { clientId: { in: clientIds } } };
    await prisma.joining.deleteMany({ where: { submission: subs } });
    await prisma.submission.deleteMany({ where: subs });
    await prisma.candidate.deleteMany({ where: { ownerId: { in: userIds } } });
    await prisma.requirement.deleteMany({ where: mine });
    await prisma.client.deleteMany({ where: { id: { in: clientIds } } });
    for (const role of ['RECRUITER', 'ACCOUNTS', 'TL', 'MANAGER'] as const) {
      await prisma.user.deleteMany({
        where: { id: { in: userIds }, role, reportsToId: { not: null } },
      });
    }
    await prisma.companySettings.deleteMany({ where: { agencyId } });
    await prisma.invoiceSeries.deleteMany({ where: { agencyId } });
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await deleteAgencySubscriptions(prisma, [agencyId]);
    await prisma.agency.deleteMany({ where: { id: agencyId } });
    await app.close();
  });

  it('writes the total in words from paise up to crores', async () => {
    const client = await makeClient();
    const tiny = await raise(client.id, 1);
    expect(tiny.statutory.totalInWords).toBe(`One Paisa Only`);
    const lakh = await raise(client.id, 11_000_000);
    expect(lakh.statutory.totalInWords).toContain('Lakh');
    expect(lakh.statutory.totalInWords).not.toContain('Crore');
    const crore = await raise(client.id, 1_234_567_800);
    expect(crore.statutory.totalInWords).toMatch(/^Rupees? .*Crore .*Lakh/);
    expect(crore.statutory.totalInWords).toMatch(/Only$/);
    const paisa = await raise(client.id, 5_000);
    expect(paisa.statutory.totalInWords).toMatch(/^Rupees /);
    const odd = await raise(client.id, 1_234);
    expect(odd.statutory.totalInWords).toContain('Paise Only');
    expect(odd.totalPaise).toBeGreaterThan(1_234);
  });

  it('prints long notes over more than one page, and the agency footer', async () => {
    const client = await makeClient();
    const long = Array.from({ length: 330 }, (_, i) =>
      i % 3 === 2 ? '' : 'a',
    ).join('\n');
    const invoice = await raise(client.id, 900_000, { notes: long });
    const res = await get(c.accounts, `/invoices/${invoice.id}/pdf`)
      .buffer(true)
      .parse((r, done) => {
        const chunks: Buffer[] = [];
        r.on('data', (chunk: Buffer) => chunks.push(chunk));
        r.on('end', () => done(null, Buffer.concat(chunks)));
      });
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toContain('application/pdf');
    const pdf = (res.body as Buffer).toString('latin1');
    expect(pdf.startsWith('%PDF')).toBe(true);
    expect((pdf.match(/\/Type \/Page\b/g) ?? []).length).toBeGreaterThan(1);
    await prisma.agencyBranding.upsert({
      where: { agencyId },
      create: {
        agencyId,
        accentColor: '#112233',
        footerNote: 'Thank you for your business.',
        updatedById: boss.id,
      },
      update: { footerNote: 'Thank you for your business.' },
    });
    const again = await get(c.accounts, `/invoices/${invoice.id}/pdf`)
      .buffer(true)
      .parse((r, done) => {
        const chunks: Buffer[] = [];
        r.on('data', (chunk: Buffer) => chunks.push(chunk));
        r.on('end', () => done(null, Buffer.concat(chunks)));
      });
    expect(again.status).toBe(200);
    expect((again.body as Buffer).length).toBeGreaterThan(1000);
    await get(c.otherManager, `/invoices/${invoice.id}/pdf`).expect(404);
    await get(c.tl, `/invoices/${invoice.id}/pdf`).expect(403);
    await prisma.agencyBranding.deleteMany({ where: { agencyId } });
  });

  it('refuses a raise for a job with a zero fee, a client with no GSTIN and a company with no settings', async () => {
    const client = await makeClient();
    const free = await placement(client.id, 0);
    const zero = await post(c.accounts, '/invoices', {
      clientId: client.id,
      joiningIds: [free],
    });
    expect(zero.status).toBe(400);
    expect(JSON.stringify(zero.body)).toContain('agreed fee');
    const noGstin = await makeClient({ gstin: null });
    const joining = await placement(noGstin.id, 500_000);
    const refused = await post(c.accounts, '/invoices', {
      clientId: noGstin.id,
      joiningIds: [joining],
    });
    expect(refused.status).toBe(400);
    expect(JSON.stringify(refused.body)).toContain('GSTIN');
    const unconfigured = await prisma.agency.create({
      data: { name: `Deepa No Settings ${randomUUID().slice(0, 6)}` },
    });
    const lone = await createDeepa('ACCOUNTS', null, {
      agencyId: unconfigured.id,
    });
    const loneClient = await prisma.client.create({
      data: {
        agencyId: unconfigured.id,
        name: `Deepa Lone ${randomUUID().slice(0, 6)}`,
        gstin: '27BBBBB1111B1Z5',
        address: '1 Lane, Pune',
        managerId: lone.id,
        createdById: lone.id,
        feePaise: 100_000,
      },
      select: { id: true },
    });
    const nothing = await post(await sessionFor(lone), '/invoices', {
      clientId: loneClient.id,
      joiningIds: [randomUUID()],
    });
    expect(nothing.status).toBe(400);
    expect(nothing.body.message).toContain(
      "Set First Attempt's GSTIN and state",
    );
    await prisma.client.delete({ where: { id: loneClient.id } });
    await prisma.user.delete({ where: { id: lone.id } });
    await deleteAgencySubscriptions(prisma, [unconfigured.id]);
    await prisma.agency.delete({ where: { id: unconfigured.id } });
  });

  describe('stored JSON read back', () => {
    const basis = (extra: Record<string, unknown> = {}) => ({
      month: '2026-10',
      model: 'PER_HEAD',
      ratePaise: 200_000,
      rateBasisPoints: null,
      feeBase: null,
      effectiveFrom: '2026-10-01',
      headcount: 3,
      excludedHeadcount: 0,
      grossPaise: 9_000_000,
      employerContributionsPaise: 500_000,
      basePaise: 9_500_000,
      serviceFeePaise: 600_000,
      passThroughPaise: 0,
      adjustmentsPaise: 0,
      ...extra,
    });
    const minimum = (extra: Record<string, unknown> = {}) => ({
      minMonthlyPaise: 1_000_000,
      minHeadcount: null,
      commitmentHeads: 0,
      commitmentPaise: 0,
      topUpPaise: 0,
      exception: null,
      ...extra,
    });

    async function shownBasis(invoiceId: string, value: unknown) {
      await prisma.invoice.update({
        where: { id: invoiceId },
        data: { staffingBasis: JSON.parse(JSON.stringify(value)) },
      });
      const res = await get(c.accounts, `/invoices/${invoiceId}`).expect(200);
      return res.body.staffingBasis as Record<string, unknown> | null;
    }

    it('reads a staffing basis with its optional parts, and nothing from one that does not hold together', async () => {
      const client = await makeClient();
      const invoice = await raise(client.id, 500_000);
      const bare = await shownBasis(invoice.id, basis());
      expect(bare).toMatchObject({
        month: '2026-10',
        headcount: 3,
        extrasCostPaise: 0,
        quarterTrueUpPaise: 0,
        minimum: null,
      });
      expect(bare).not.toHaveProperty('rateParts');
      const full = await shownBasis(
        invoice.id,
        basis({
          extrasCostPaise: 7_000,
          extrasMarkupPaise: 700,
          quarterTrueUpPaise: 1_500,
          minimum: minimum({ exception: 'WAIVED' }),
          rateParts: [
            { from: '2026-10-01', days: 15, revisionId: null },
            { from: '2026-10-16', days: 16, revisionId: randomUUID() },
          ],
        }),
      );
      expect(full).toMatchObject({
        extrasCostPaise: 7_000,
        extrasMarkupPaise: 700,
        quarterTrueUpPaise: 1_500,
      });
      expect((full!.minimum as { exception: string }).exception).toBe('WAIVED');
      expect(full!.rateParts).toHaveLength(2);
      const noMinimum = await shownBasis(invoice.id, basis({ minimum: null }));
      expect(noMinimum).toMatchObject({ minimum: null });
      // A split month whose parts do not read back loses only the parts.
      for (const rateParts of [
        'x',
        [1],
        [{ from: 4, days: 1, revisionId: null }],
        [{ from: 'a', days: 1, revisionId: 3 }],
      ]) {
        const odd = await shownBasis(invoice.id, basis({ rateParts }));
        expect(odd).not.toBeNull();
        expect(odd).not.toHaveProperty('rateParts');
      }
      const bad: [string, unknown][] = [
        ['a list', []],
        ['text', 'basis'],
        ['no month', basis({ month: 5 })],
        ['an unknown model', basis({ model: 'GOLD' })],
        ['an unknown fee base', basis({ feeBase: 'LUCK' })],
        ['an effective day that is not text', basis({ effectiveFrom: 5 })],
        ['a rate that is not a number', basis({ ratePaise: 'high' })],
        ['a missing count', { ...basis(), headcount: undefined }],
        ['a minimum that is a list', basis({ minimum: [] })],
        [
          'a minimum figure that is text',
          basis({ minimum: minimum({ minMonthlyPaise: 'x' }) }),
        ],
        [
          'a minimum with no top-up',
          basis({ minimum: { ...minimum(), topUpPaise: undefined } }),
        ],
        [
          'an unknown exception',
          basis({ minimum: minimum({ exception: 'FREE' }) }),
        ],
      ];
      for (const [label, value] of bad) {
        expect(await shownBasis(invoice.id, value), label).toBeNull();
      }
    });

    it('shows only the overridden failures that read back as a code and a message', async () => {
      const client = await makeClient();
      const invoice = await raise(client.id, 400_000);
      const note = (failures: unknown) =>
        prisma.invoiceEligibilityOverride.upsert({
          where: { invoiceId: invoice.id },
          create: {
            invoiceId: invoice.id,
            reason: 'Agreed with the client.',
            failures: JSON.parse(JSON.stringify(failures)),
            overriddenById: boss.id,
          },
          update: { failures: JSON.parse(JSON.stringify(failures)) },
        });
      const shown = async () =>
        (await get(c.accounts, `/invoices/${invoice.id}`).expect(200)).body
          .eligibilityOverride.failures as {
          code: string;
          message: string;
        }[];
      await note([
        { code: 'CLIENT_UNAPPROVED', message: 'The client is not approved.' },
        'text',
        null,
        [],
        { code: 4, message: 'x' },
        { code: 'ONLY_CODE' },
      ]);
      expect(await shown()).toEqual([
        { code: 'CLIENT_UNAPPROVED', message: 'The client is not approved.' },
      ]);
      await note({ not: 'a list' });
      expect(await shown()).toEqual([]);
      await prisma.invoiceEligibilityOverride.deleteMany({
        where: { invoiceId: invoice.id },
      });
    });
  });

  describe('eligibility, aging and exports', () => {
    const messagesOf = (res: request.Response) =>
      (
        (res.body.items ?? []) as {
          failures: { code: string; message: string }[];
        }[]
      ).flatMap((i) => i.failures.map((f) => `${f.code}: ${f.message}`));
    const check = (cookie: string, clientId: string, joiningIds: string[]) =>
      post(cookie, '/invoices/eligibility', { clientId, joiningIds });

    it('names a client on hold or closed, a joining that has not come and a fee of zero, without raising anything', async () => {
      const hold = await makeClient({ status: 'ON_HOLD' });
      const closed = await makeClient({ status: 'CLOSED' });
      const future = await makeClient();
      const free = await makeClient();
      const onHold = await placement(hold.id, 500_000);
      const shut = await placement(closed.id, 500_000);
      const later = await placement(future.id, 500_000);
      await prisma.joining.update({
        where: { id: later },
        data: { joiningDate: toDbDate(addDays(TODAY, 9)) },
      });
      const zero = await placement(free.id, 0);
      const held = await check(c.accounts, hold.id, [onHold]);
      expect(held.status, JSON.stringify(held.body)).toBe(200);
      expect(
        messagesOf(held).some(
          (m) => m.startsWith('CLIENT_NOT_ACTIVE') && m.endsWith('is on hold.'),
        ),
      ).toBe(true);
      expect(
        messagesOf(await check(c.accounts, closed.id, [shut])).some((m) =>
          m.endsWith('is closed.'),
        ),
      ).toBe(true);
      expect(
        messagesOf(await check(c.accounts, future.id, [later])).some((m) =>
          m.startsWith('JOINING_DATE_NOT_REACHED'),
        ),
      ).toBe(true);
      expect(
        messagesOf(await check(c.accounts, free.id, [zero])).some((m) =>
          m.includes('is zero.'),
        ),
      ).toBe(true);
      expect(
        await prisma.invoice.count({
          where: { clientId: { in: [hold.id, closed.id, future.id, free.id] } },
        }),
      ).toBe(0);
      await post(c.manager, '/invoices/eligibility', {
        clientId: hold.id,
        joiningIds: [onHold],
      }).expect(403);
      await post(c.accounts, '/invoices/eligibility', {
        clientId: randomUUID(),
        joiningIds: [onHold],
      }).expect(404);
    });

    it('answers an aging page for a client with nothing owing as zeros, and exports cash receipts as cash', async () => {
      const client = await makeClient();
      const aging = await get(
        c.accounts,
        `/invoices/receivables-aging?clientId=${client.id}`,
      ).expect(200);
      expect(aging.body.total).toBe(0);
      expect(aging.body.items).toEqual([]);
      expect(
        Object.values(
          aging.body.buckets as Record<
            string,
            { invoiceCount: number; outstandingPaise: number }
          >,
        ).every((b) => b.invoiceCount === 0 && b.outstandingPaise === 0),
      ).toBe(true);
      const invoice = await raise(client.id, 600_000);
      const receipt = await post(c.accounts, '/receipts', {
        clientId: client.id,
        amountPaise: 100_000,
        receivedOn: TODAY,
        method: 'CASH',
        allocations: [{ invoiceId: invoice.id, amountPaise: 100_000 }],
      }).expect(201);
      expect(receipt.body.allocatedPaise).toBe(100_000);
      const csv = await get(
        c.accounts,
        `/invoices/accounting-export?kind=RECEIPTS&target=TALLY&from=${TODAY}&to=${TODAY}`,
      );
      expect(csv.status, JSON.stringify(csv.body)).toBe(200);
      expect(csv.headers['content-type']).toContain('text/csv');
      expect(csv.text).toContain('Cash');
      await get(
        c.tl,
        `/invoices/accounting-export?kind=RECEIPTS&target=TALLY&from=${TODAY}&to=${TODAY}`,
      ).expect(403);
      await get(
        c.accounts,
        `/invoices/accounting-export?kind=RECEIPTS&target=TALLY&from=${TODAY}&to=2020-01-01`,
      ).expect(400);
      await get(
        c.accounts,
        `/invoices/accounting-export?kind=BOGUS&target=TALLY&from=${TODAY}&to=${TODAY}`,
      ).expect(400);
      await prisma.payment.deleteMany({
        where: { invoice: { clientId: client.id } },
      });
      await prisma.receipt.deleteMany({ where: { clientId: client.id } });
    });
  });

  describe('bulk staffing invoices with nothing to bill', () => {
    it('reports a problem row for each payroll client and raises none of them, naming only the clients it can see', async () => {
      const a = await makeClient({
        serviceType: 'PAYROLL_STAFFING',
        commercialModel: 'PER_HEAD',
        feePaise: 200_000,
      });
      const b = await makeClient({
        serviceType: 'PAYROLL_STAFFING',
        commercialModel: 'RETAINER',
        feePaise: 1_000_000,
      });
      const month = '2026-08';
      const page = await get(
        c.accounts,
        `/invoices/staffing/bulk?month=${month}&pageSize=100`,
      ).expect(200);
      const mine = (
        page.body.items as {
          clientId: string;
          rows: { status: string; problem: string | null; invoice: unknown }[];
        }[]
      ).filter((i) => [a.id, b.id].includes(i.clientId));
      expect(mine).toHaveLength(2);
      for (const item of mine) {
        expect(item.rows.length).toBeGreaterThanOrEqual(1);
        expect(
          item.rows.every(
            (r) =>
              r.status === 'PROBLEM' &&
              typeof r.problem === 'string' &&
              r.invoice === null,
          ),
        ).toBe(true);
      }
      const search = await get(
        c.accounts,
        `/invoices/staffing/bulk?month=${month}&q=${encodeURIComponent(a.name)}`,
      ).expect(200);
      expect(
        search.body.items.map((i: { clientId: string }) => i.clientId),
      ).toEqual([a.id]);
      await get(c.accounts, `/invoices/staffing/bulk?month=2999-01`).expect(
        400,
      );
      await get(c.manager, `/invoices/staffing/bulk?month=${month}`).expect(
        403,
      );
      const stranger = randomUUID();
      const raised = await post(c.accounts, '/invoices/staffing/bulk', {
        month,
        items: [{ clientId: a.id }, { clientId: stranger }],
      }).expect(200);
      expect(raised.body.raised).toBe(0);
      expect(raised.body.failed).toBe(2);
      const names = raised.body.results.map(
        (r: { clientName: string | null; error: string | null }) => [
          r.clientName,
          typeof r.error,
        ],
      );
      expect(names).toEqual([
        [a.name, 'string'],
        [null, 'string'],
      ]);
      const twice = await post(c.accounts, '/invoices/staffing/bulk', {
        month,
        items: [{ clientId: a.id }, { clientId: a.id }],
      }).expect(400);
      expect(twice.body.message).toBe('An invoice is ticked twice.');
      await post(c.accounts, '/invoices/staffing/bulk', {
        month: '2999-01',
        items: [{ clientId: a.id }],
      }).expect(400);
      expect(
        await prisma.invoice.count({
          where: { clientId: { in: [a.id, b.id] } },
        }),
      ).toBe(0);
    });
  });

  describe('long invoices, reverse charge and missing details', () => {
    const pdfOf = async (invoiceId: string) => {
      const res = await get(c.accounts, `/invoices/${invoiceId}/pdf`)
        .buffer(true)
        .parse((r, done) => {
          const chunks: Buffer[] = [];
          r.on('data', (chunk: Buffer) => chunks.push(chunk));
          r.on('end', () => done(null, Buffer.concat(chunks)));
        });
      expect(res.status).toBe(200);
      return (res.body as Buffer).toString('latin1');
    };

    it('breaks the totals and the notes onto a new page when the lines fill the first, and prints reverse charge', async () => {
      const client = await makeClient();
      const joinings: string[] = [];
      for (let i = 0; i < 24; i++)
        joinings.push(await placement(client.id, 700_000 + i));
      const res = await post(c.accounts, '/invoices', {
        clientId: client.id,
        joiningIds: joinings,
        notes: Array.from({ length: 8 }, (_, i) => `Note line ${i + 1}`).join(
          '\n',
        ),
      });
      expect(res.status, JSON.stringify(res.body)).toBe(201);
      const plain = await pdfOf(res.body.id);
      expect(
        (plain.match(/\/Type \/Page\b/g) ?? []).length,
      ).toBeGreaterThanOrEqual(2);
      await prisma.invoice.update({
        where: { id: res.body.id },
        data: { taxTreatment: 'REVERSE_CHARGE' },
      });
      const reverse = await pdfOf(res.body.id);
      expect(reverse).not.toEqual(plain);
    });

    it('lists a job with a fee of zero as blocked, and refuses a raise while a company detail is missing', async () => {
      const client = await makeClient();
      await placement(client.id, 0);
      const billable = await get(
        c.accounts,
        `/invoices/billable-joinings?clientId=${client.id}`,
      ).expect(200);
      const reasons = (
        billable.body.items as { blockedReason: string | null }[]
      ).map((i) => i.blockedReason);
      expect(reasons).toContain('The agreed fee is zero.');
      const joining = await placement(client.id, 500_000);
      await prisma.companySettings.updateMany({
        where: { agencyId },
        data: { bankIfsc: null },
      });
      try {
        const refused = await post(c.accounts, '/invoices', {
          clientId: client.id,
          joiningIds: [joining],
        });
        expect(refused.status).toBe(400);
        expect(refused.body.message).toContain("Add First Attempt's");
        expect(
          await prisma.invoice.count({ where: { clientId: client.id } }),
        ).toBe(0);
      } finally {
        await prisma.companySettings.updateMany({
          where: { agencyId },
          data: { bankIfsc: COMPANY_STATUTORY.bankIfsc },
        });
      }
    });

    it('lists staffing extras of a month and 404s a step on an extra that does not exist', async () => {
      const client = await makeClient({
        serviceType: 'PAYROLL_STAFFING',
        commercialModel: 'PER_HEAD',
      });
      const list = await get(
        c.accounts,
        `/clients/${client.id}/staffing-extras?month=2026-10`,
      ).expect(200);
      expect(list.body.items).toEqual([]);
      await post(
        c.accounts,
        `/clients/${client.id}/staffing-extras/${randomUUID()}/approve`,
        {
          approvedBy: 'Deepa',
          approvedOn: TODAY,
        },
      ).then((res) => expect([400, 404]).toContain(res.status));
      await post(
        c.accounts,
        `/clients/${client.id}/staffing-extras/${randomUUID()}/cancel`,
        { reason: 'Gone.' },
      ).then((res) => expect([400, 404]).toContain(res.status));
      await get(c.tl, `/clients/${client.id}/staffing-extras`).expect(403);
      await get(c.otherManager, `/clients/${client.id}/staffing-extras`).expect(
        404,
      );
    });
  });

  describe('per-selection billing without a stage log', () => {
    it('bills a selected candidate from the day the list is read when no move to Selected was logged', async () => {
      const client = await makeClient({
        feeModel: 'PER_SELECTION',
        feePaise: 2_000_000,
      });
      const candidate = await prisma.candidate.create({
        data: {
          agencyId,
          name: 'Deepa Selected',
          phone: randomPhone(),
          ownerId: recruiter.id,
        },
        select: { id: true },
      });
      const requirement = await prisma.requirement.create({
        data: {
          clientId: client.id,
          title: 'Telecaller',
          createdById: manager.id,
        },
        select: { id: true },
      });
      const submission = await prisma.submission.create({
        data: {
          candidateId: candidate.id,
          requirementId: requirement.id,
          ownerId: recruiter.id,
          stage: 'SELECTED',
        },
        select: { id: true },
      });
      const check = await post(c.accounts, '/invoices/eligibility', {
        clientId: client.id,
        submissionIds: [submission.id],
      });
      expect(check.status, JSON.stringify(check.body)).toBe(200);
      expect(check.body.items[0].submissionId).toBe(submission.id);
      await prisma.submission.delete({ where: { id: submission.id } });
    });
  });

  describe('aging for a Manager with no invoices', () => {
    it('shows zero in every bucket and no clients', async () => {
      const res = await get(
        c.otherManager,
        '/invoices/receivables-aging',
      ).expect(200);
      expect(res.body.total).toBe(0);
      expect(res.body.items).toEqual([]);
      const buckets = Object.values(
        res.body.buckets as Record<
          string,
          { invoiceCount: number; outstandingPaise: number }
        >,
      );
      expect(buckets.length).toBeGreaterThan(0);
      expect(
        buckets.every((b) => b.invoiceCount === 0 && b.outstandingPaise === 0),
      ).toBe(true);
      await get(c.recruiter, '/invoices/receivables-aging').expect(403);
    });
  });
});
