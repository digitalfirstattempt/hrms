import { BOOTSTRAP_AGENCY_ID } from './../src/common/agency.js';
import { randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { ROLES } from '@fa/shared';
import request from 'supertest';
import { PrismaService } from './../src/prisma/prisma.service.js';
import {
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

const MONTH = '2026-08';
const MONTH_DATE = new Date('2026-08-01T00:00:00.000Z');
const GSTIN = '27BBBBB1111B1Z5';
const KARNATAKA_GSTIN = '29AAPFU0939F1ZR';
const day = (iso: string) => new Date(`${iso}T00:00:00.000Z`);

describe('Multi-site payroll billing (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let boss: TestUser;
  let manager: TestUser;
  let otherManager: TestUser;
  let accounts: TestUser;
  let tl: TestUser;
  const cookies = {} as Record<
    'boss' | 'manager' | 'otherManager' | 'accounts' | 'tl',
    string
  >;
  const clientIds: string[] = [];

  const http = () => request(app.getHttpServer());
  const send = (
    method: 'post' | 'put',
    cookie: string,
    path: string,
    body: object,
  ) =>
    http()
      [method](`/api/v1${path}`)
      .set('Cookie', cookie)
      .set('X-Requested-With', 'e2e')
      .send(body);
  const post = (cookie: string, path: string, body: object) =>
    send('post', cookie, path, body);
  const put = (cookie: string, path: string, body: object) =>
    send('put', cookie, path, body);
  const get = (cookie: string, path: string) =>
    http().get(`/api/v1${path}`).set('Cookie', cookie);
  const raise = (body: object) =>
    post(cookies.accounts, '/invoices/staffing', body);
  const preview = (body: object) =>
    post(cookies.accounts, '/invoices/staffing/preview', body);

  const makeClient = async (managerId = manager.id) => {
    const client = await prisma.client.create({
      data: {
        approvalStatus: 'APPROVED',
        agencyId: BOOTSTRAP_AGENCY_ID,
        name: `Deepa Sites ${randomUUID().slice(0, 8)}`,
        serviceType: 'PAYROLL_STAFFING',
        gstin: GSTIN,
        address: '7 Sample Lane, Pune, Maharashtra 411002',
        commercialModel: 'PER_HEAD',
        feePaise: 200_000,
        managerId,
        createdById: boss.id,
      },
      select: { id: true, name: true },
    });
    clientIds.push(client.id);
    return client;
  };

  async function person(clientId: string, site: string, approved = true) {
    const user = await createDeepa('RECRUITER', tl.id);
    const deployment = await prisma.employeeDeployment.create({
      data: {
        clientId,
        userId: user.id,
        createdById: boss.id,
        site,
        startsOn: day('2026-01-01'),
      },
      select: { id: true },
    });
    await prisma.payslip.create({
      data: {
        userId: user.id,
        generatedById: boss.id,
        month: MONTH_DATE,
        grossPaise: 1_000_000,
        earningsPaise: 100_000,
        unpaidLeavePaise: 50_000,
        employerContributionsPaise: 120_000,
      },
    });
    if (approved) {
      await prisma.deploymentTimesheet.create({
        data: {
          deploymentId: deployment.id,
          month: MONTH_DATE,
          status: 'CLIENT_APPROVED',
          verifiedAt: new Date(),
          verifiedById: boss.id,
          approverName: 'Deepa client',
          approvedOn: day('2026-08-31'),
          clientApprovedAt: new Date(),
          clientApprovedById: boss.id,
          createdById: boss.id,
        },
      });
    }
    return { ...user, deploymentId: deployment.id };
  }

  /** Approves a person's month later, as the client does after the first site was invoiced. */
  const approveLater = (deploymentId: string) =>
    prisma.deploymentTimesheet.create({
      data: {
        deploymentId,
        month: MONTH_DATE,
        status: 'CLIENT_APPROVED',
        verifiedAt: new Date(),
        verifiedById: boss.id,
        approverName: 'Deepa client',
        approvedOn: day('2026-08-31'),
        clientApprovedAt: new Date(),
        clientApprovedById: boss.id,
        createdById: boss.id,
      },
    });

  /** A client-approved amount, optionally for one person, ready to bill. */
  const approvedExtra = (
    clientId: string,
    userId: string | null,
    costPaise: number,
    description: string,
  ) =>
    prisma.staffingExtra.create({
      data: {
        clientId,
        month: MONTH_DATE,
        kind: 'OVERTIME',
        description,
        employeeId: userId,
        costPaise,
        treatment: 'PASS_THROUGH',
        status: 'CLIENT_APPROVED',
        approverName: 'Deepa client',
        approvedOn: day('2026-08-31'),
        approvalNote: 'Email from the client',
        approvedAt: new Date(),
        approvedById: boss.id,
        createdById: boss.id,
      },
      select: { id: true },
    });

  /** Pune (two spellings, two people), Nashik (one person), one person at Pune without approval. */
  async function threeSites() {
    const client = await makeClient();
    await person(client.id, 'Pune');
    await person(client.id, ' pune ');
    await person(client.id, 'Nashik');
    await person(client.id, 'Pune', false);
    return client;
  }

  const setSites = (clientId: string, mode: string, sites: object[] = []) =>
    put(cookies.boss, `/clients/${clientId}/site-billing`, { mode, sites });

  beforeAll(async () => {
    ({ app, prisma } = await bootApp());
    await ensureCompanySettings(prisma);
    boss = await createDeepa('BOSS');
    manager = await createDeepa('MANAGER', boss.id);
    otherManager = await createDeepa('MANAGER', boss.id);
    accounts = await createDeepa('ACCOUNTS', manager.id);
    tl = await createDeepa('TL', manager.id);
    cookies.boss = await sessionFor(boss);
    cookies.manager = await sessionFor(manager);
    cookies.otherManager = await sessionFor(otherManager);
    cookies.accounts = await sessionFor(accounts);
    cookies.tl = await sessionFor(tl);
  });

  afterAll(async () => {
    await restoreCompanySettings(prisma);
    const mine = { clientId: { in: clientIds } };
    await prisma.staffingExtraChange.deleteMany({ where: mine });
    await prisma.staffingExtra.deleteMany({ where: mine });
    await prisma.invoiceNote.deleteMany({ where: { invoice: mine } });
    await prisma.invoiceVoid.deleteMany({ where: { invoice: mine } });
    await prisma.invoiceLine.deleteMany({ where: { invoice: mine } });
    await prisma.invoice.deleteMany({ where: mine });
    await prisma.clientSiteBillingChange.deleteMany({ where: mine });
    await prisma.clientSiteRate.deleteMany({ where: mine });
    await prisma.clientBillingSite.deleteMany({ where: mine });
    await prisma.clientSiteBilling.deleteMany({ where: mine });
    await prisma.clientBillingMinimumChange.deleteMany({ where: mine });
    await prisma.clientBillingMinimum.deleteMany({ where: mine });
    await prisma.deploymentTimesheet.deleteMany({
      where: { deployment: { clientId: { in: clientIds } } },
    });
    await prisma.payslip.deleteMany({ where: { userId: { in: userIds } } });
    await prisma.employeeDeploymentChange.deleteMany({
      where: { deployment: { clientId: { in: clientIds } } },
    });
    await prisma.employeeDeployment.deleteMany({
      where: { clientId: { in: clientIds } },
    });
    await prisma.clientChange.deleteMany({ where: mine });
    await prisma.client.deleteMany({ where: { id: { in: clientIds } } });
    for (const role of [...ROLES].reverse()) {
      await prisma.user.deleteMany({
        where: { id: { in: userIds }, role, reportsToId: { not: null } },
      });
    }
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await app.close();
  });

  describe('the setting', () => {
    it('defaults to one invoice for every site and is read by Owner, Manager and Accounts only', async () => {
      const client = await makeClient();
      const path = `/clients/${client.id}/site-billing`;
      const res = await get(cookies.accounts, path);
      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({
        mode: 'CONSOLIDATED',
        sites: [],
        updatedAt: null,
        warning: null,
      });
      expect((await get(cookies.manager, path)).status).toBe(200);
      expect((await get(cookies.tl, path)).status).toBe(403);
      expect((await get(cookies.otherManager, path)).status).toBe(404);
    });

    it('is written by the Owner only, with every change logged and the audit centre reading it', async () => {
      const client = await makeClient();
      const sites = [
        {
          site: 'Pune',
          costCentre: 'CC-PUNE',
          gstin: KARNATAKA_GSTIN.toLowerCase(),
        },
        { site: 'Nashik' },
      ];
      for (const who of ['accounts', 'manager', 'tl'] as const) {
        const denied = await put(
          cookies[who],
          `/clients/${client.id}/site-billing`,
          { mode: 'PER_SITE', sites },
        );
        expect(denied.status).toBe(403);
      }
      const res = await setSites(client.id, 'PER_SITE', sites);
      expect(res.status, JSON.stringify(res.body)).toBe(200);
      expect(res.body.mode).toBe('PER_SITE');
      expect(res.body.sites).toEqual([
        {
          site: 'Nashik',
          costCentre: null,
          gstin: null,
          address: null,
          taxTreatment: 'STANDARD',
          ratePaise: null,
          rateBasisPoints: null,
          rateFrom: null,
          earlierRates: [],
        },
        {
          site: 'Pune',
          costCentre: 'CC-PUNE',
          gstin: KARNATAKA_GSTIN,
          address: null,
          taxTreatment: 'STANDARD',
          ratePaise: null,
          rateBasisPoints: null,
          rateFrom: null,
          earlierRates: [],
        },
      ]);

      // The same body again changes nothing and writes no row.
      await setSites(client.id, 'PER_SITE', sites);
      // A cost centre edit and a removal.
      await setSites(client.id, 'PER_SITE', [
        { site: 'Pune', costCentre: 'CC-PUNE-2', gstin: KARNATAKA_GSTIN },
      ]);
      const log = await get(
        cookies.accounts,
        `/clients/${client.id}/site-billing/changes`,
      );
      expect(log.body.total).toBe(5);
      expect(
        log.body.items.map(
          (r: { action: string; site: string | null }) =>
            `${r.action}:${r.site}`,
        ),
      ).toEqual(
        expect.arrayContaining([
          'MODE_SET:null',
          'SITE_SET:Pune',
          'SITE_SET:Nashik',
          'SITE_REMOVED:Nashik',
        ]),
      );
      const audit = await get(
        cookies.boss,
        `/audit-events?actorId=${boss.id}&area=CLIENTS`,
      );
      expect(JSON.stringify(audit.body)).toContain('Site billing');
    });

    it('refuses a retainer split by site, a repeated site and a bad GSTIN', async () => {
      const client = await makeClient();
      await prisma.client.update({
        where: { id: client.id },
        data: { commercialModel: 'RETAINER', feePaise: 500_000 },
      });
      const retainer = await setSites(client.id, 'PER_SITE');
      expect(retainer.status).toBe(400);
      expect(retainer.body.message).toContain('retainer');
      await prisma.client.update({
        where: { id: client.id },
        data: { commercialModel: 'PER_HEAD', feePaise: 200_000 },
      });
      const twice = await setSites(client.id, 'PER_SITE', [
        { site: 'Pune' },
        { site: '  PUNE ' },
      ]);
      expect(twice.status).toBe(400);
      const bad = await setSites(client.id, 'PER_SITE', [
        { site: 'Pune', gstin: '123' },
      ]);
      expect(bad.status).toBe(400);
      expect(bad.body.fields).toBeDefined();
    });
  });

  describe('tax treatment needs per-site invoices', () => {
    it('rejects a non-standard treatment in consolidated mode (T-1270)', async () => {
      const client = await threeSites();
      const res = await setSites(client.id, 'CONSOLIDATED', [
        { site: 'Pune', taxTreatment: 'EXEMPT' },
      ]);
      expect(res.status).toBe(400);
      expect(JSON.stringify(res.body)).toContain('per-site');
    });
  });

  describe('one invoice per site', () => {
    it('an exempt site raises an invoice with no tax, the PDF says why, and a credit note and the export follow (T-1270)', async () => {
      const client = await threeSites();
      await setSites(client.id, 'PER_SITE', [
        { site: 'Pune', taxTreatment: 'EXEMPT' },
        { site: 'Nashik' },
      ]);
      const seen = await preview({
        clientId: client.id,
        month: MONTH,
        site: 'Pune',
      });
      expect(seen.status, JSON.stringify(seen.body)).toBe(200);
      expect(seen.body.siteBilling.taxTreatment).toBe('EXEMPT');
      expect(seen.body.siteBilling.taxStatement).toContain('Exempt supply');
      expect(seen.body).toMatchObject({
        gstRatePercent: 0,
        totalPaise: seen.body.subtotalPaise,
      });

      const pune = await raise({
        clientId: client.id,
        month: MONTH,
        site: 'Pune',
      });
      expect(pune.status, JSON.stringify(pune.body)).toBe(201);
      expect(pune.body).toMatchObject({
        taxTreatment: 'EXEMPT',
        gstRatePercent: 0,
        cgstPaise: 0,
        sgstPaise: 0,
        igstPaise: 0,
      });
      expect(pune.body.totalPaise).toBe(pune.body.subtotalPaise);
      expect(pune.body.taxStatement).toContain('no GST is charged');

      const pdf = await get(cookies.accounts, `/invoices/${pune.body.id}/pdf`)
        .buffer(true)
        .parse((res, cb) => {
          const chunks: Buffer[] = [];
          res.on('data', (c: Buffer) => chunks.push(c));
          res.on('end', () => cb(null, Buffer.concat(chunks)));
        });
      expect(pdf.status).toBe(200);
      const text = (pdf.body as Buffer).toString('latin1');
      expect(text).toContain('(No GST)');
      expect(text).toContain('Exempt supply: no GST is charged');

      // The other site stays taxed at the Owner's rate.
      const nashik = await raise({
        clientId: client.id,
        month: MONTH,
        site: 'Nashik',
      });
      expect(nashik.status, JSON.stringify(nashik.body)).toBe(201);
      expect(nashik.body.taxTreatment).toBe('STANDARD');
      expect(nashik.body.gstRatePercent).toBeGreaterThan(0);

      // A credit note against the exempt invoice carries no tax either.
      const note = await post(cookies.accounts, '/invoice-notes', {
        invoiceId: pune.body.id,
        kind: 'CREDIT',
        reason: 'CORRECTION',
        amountPaise: 10_000,
        description: 'Deepa',
      });
      expect(note.status, JSON.stringify(note.body)).toBe(201);
      expect(note.body).toMatchObject({
        gstRatePercent: 0,
        cgstPaise: 0,
        sgstPaise: 0,
        igstPaise: 0,
        totalPaise: 10_000,
      });

      // The accounting export names the treatment.
      const around = (d: number) =>
        new Date(Date.now() + d * 86_400_000).toISOString().slice(0, 10);
      const sales = await get(
        cookies.accounts,
        `/invoices/accounting-export?kind=SALES&target=TALLY&from=${around(-3)}&to=${around(3)}`,
      );
      expect(sales.status).toBe(200);
      expect(
        sales.text
          .split('\r\n')
          .some(
            (r) =>
              r.includes(pune.body.number) && r.endsWith(',Exempt supply,0.00'),
          ),
      ).toBe(true);

      // The site-billing history records the treatment.
      const log = await get(
        cookies.boss,
        `/clients/${client.id}/site-billing/changes`,
      );
      expect(
        log.body.items.some(
          (c: { toTaxTreatment: string | null }) =>
            c.toTaxTreatment === 'EXEMPT',
        ),
      ).toBe(true);

      // An unknown treatment is a 400.
      const bad = await setSites(client.id, 'PER_SITE', [
        { site: 'Pune', taxTreatment: 'FREE' },
      ]);
      expect(bad.status).toBe(400);
    });

    it('raises each site once, copies the cost centre and tax place, and the sites add up to the one invoice', async () => {
      const client = await threeSites();
      const whole = await preview({ clientId: client.id, month: MONTH });
      expect(whole.status, JSON.stringify(whole.body)).toBe(200);
      // Two spellings of Pune are one site: 2 people at Pune, 1 at Nashik.
      expect(
        whole.body.lines.map((l: { site: string; headcount: number }) => [
          l.site,
          l.headcount,
        ]),
      ).toEqual([
        ['Nashik', 1],
        ['Pune', 2],
      ]);
      expect(whole.body.siteBilling).toBeNull();

      await setSites(client.id, 'PER_SITE', [
        {
          site: 'pune',
          costCentre: 'CC-PUNE',
          gstin: KARNATAKA_GSTIN,
          address: 'Plant 2, Bengaluru, Karnataka 560001',
        },
        { site: 'Nashik', costCentre: 'CC-NSK' },
      ]);

      // Without a site, or for a site with nobody billable, the raise is refused.
      expect((await raise({ clientId: client.id, month: MONTH })).status).toBe(
        400,
      );
      const nowhere = await raise({
        clientId: client.id,
        month: MONTH,
        site: 'Mumbai',
      });
      expect(nowhere.status).toBe(400);
      expect(nowhere.body.message).toContain('Mumbai');

      const seen = await preview({
        clientId: client.id,
        month: MONTH,
        site: ' PUNE',
      });
      expect(seen.status, JSON.stringify(seen.body)).toBe(200);
      expect(seen.body.siteBilling).toMatchObject({
        site: 'Pune',
        costCentre: 'CC-PUNE',
        gstin: KARNATAKA_GSTIN,
        sitesLeft: 1,
      });
      // No minimum is set for this client, so nothing waits on another site.
      expect(seen.body.warning).toBeNull();
      expect(seen.body.interState).toBe(true);
      expect(seen.body.basis.excludedHeadcount).toBe(1);

      const pune = await raise({
        clientId: client.id,
        month: MONTH,
        site: ' PUNE',
      });
      expect(pune.status, JSON.stringify(pune.body)).toBe(201);
      expect(pune.body).toMatchObject({
        site: 'Pune',
        costCentre: 'CC-PUNE',
        clientGstin: KARNATAKA_GSTIN,
        interState: true,
        subtotalPaise: 400_000,
        lineCount: 1,
        billingMonth: '2026-08-01',
      });
      expect(pune.body.statutory.placeOfSupply).toContain('Karnataka');
      expect(pune.body.statutory.clientAddress).toContain('Bengaluru');

      // The same site again, in another spelling, is the same site.
      const twice = await raise({
        clientId: client.id,
        month: MONTH,
        site: 'PUNE',
      });
      expect(twice.status).toBe(409);
      expect(twice.body.message).toContain(pune.body.number);

      // The one invoice for every site is refused once a site is billed.
      await setSites(client.id, 'CONSOLIDATED');
      const all = await raise({ clientId: client.id, month: MONTH });
      expect(all.status).toBe(409);
      expect(all.body.message).toContain(pune.body.number);
      await setSites(client.id, 'PER_SITE', [
        { site: 'pune', costCentre: 'CC-PUNE-NEW' },
        { site: 'Nashik', costCentre: 'CC-NSK' },
      ]);

      const nashik = await raise({
        clientId: client.id,
        month: MONTH,
        site: 'Nashik',
      });
      expect(nashik.status, JSON.stringify(nashik.body)).toBe(201);
      expect(nashik.body).toMatchObject({
        site: 'Nashik',
        costCentre: 'CC-NSK',
        clientGstin: GSTIN,
        interState: false,
        subtotalPaise: 200_000,
      });
      // Same month, same fee: the sites add up to the one invoice's subtotal.
      expect(pune.body.subtotalPaise + nashik.body.subtotalPaise).toBe(
        whole.body.subtotalPaise,
      );

      // What each invoice stored never moves with the setting.
      const readBack = await get(cookies.accounts, `/invoices/${pune.body.id}`);
      expect(readBack.body).toMatchObject({
        site: 'Pune',
        costCentre: 'CC-PUNE',
        clientGstin: KARNATAKA_GSTIN,
      });

      const list = await get(
        cookies.accounts,
        `/invoices?clientId=${client.id}&kind=STAFFING`,
      );
      expect(list.body.total).toBe(2);
      expect(
        list.body.items.map((i: { site: string | null }) => i.site).sort(),
      ).toEqual(['Nashik', 'Pune']);

      const sites = await get(
        cookies.accounts,
        `/invoices/staffing/sites?clientId=${client.id}&month=${MONTH}`,
      );
      expect(sites.status).toBe(200);
      expect(sites.body.mode).toBe('PER_SITE');
      expect(sites.body.consolidatedInvoice).toBeNull();
      expect(
        sites.body.sites.map(
          (s: {
            site: string;
            headcount: number;
            excludedHeadcount: number;
            invoice: { number: string } | null;
          }) => [s.site, s.headcount, s.excludedHeadcount, s.invoice?.number],
        ),
      ).toEqual([
        ['Nashik', 1, 0, nashik.body.number],
        ['Pune', 2, 1, pune.body.number],
      ]);

      // Filter and search by site and cost centre (T-1272, D-630), inside the caller's scope.
      const byClient = `/invoices?clientId=${client.id}`;
      const numbers = (res: request.Response) =>
        res.body.items.map((i: { number: string }) => i.number);
      const cc = await get(cookies.accounts, `${byClient}&costCentre=cc-nsk`);
      expect(cc.status, JSON.stringify(cc.body)).toBe(200);
      expect(numbers(cc)).toEqual([nashik.body.number]);
      expect(cc.body.invoicedPaise).toBe(nashik.body.totalPaise);
      // The cost centre is matched whole: a part of it finds nothing.
      expect(
        (await get(cookies.accounts, `${byClient}&costCentre=CC`)).body.total,
      ).toBe(0);
      // Two spellings of one site are one site.
      const site = await get(cookies.accounts, `${byClient}&site=%20PUNE%20`);
      expect(numbers(site)).toEqual([pune.body.number]);
      expect(
        (await get(cookies.accounts, `${byClient}&site=Pune&costCentre=CC-NSK`))
          .body.total,
      ).toBe(0);
      // The search box also finds a site or a cost centre.
      expect(
        numbers(await get(cookies.accounts, `${byClient}&q=nashik`)),
      ).toEqual([nashik.body.number]);
      expect(
        numbers(await get(cookies.accounts, `${byClient}&q=CC-PUNE`)),
      ).toEqual([pune.body.number]);
      // A manager of another client sees none of it; the owner's manager sees both.
      expect(
        (await get(cookies.otherManager, `${byClient}&costCentre=CC-NSK`)).body
          .total,
      ).toBe(0);
      expect(
        (await get(cookies.manager, `${byClient}&costCentre=CC-NSK`)).body
          .total,
      ).toBe(1);
      expect(
        (
          await get(
            cookies.accounts,
            `${byClient}&costCentre=${'x'.repeat(121)}`,
          )
        ).status,
      ).toBe(400);

      // Both the Tally and the Zoho export end with the cost centre column (T-1486).
      const around = (days: number) =>
        new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);
      const [exportFrom, exportTo] = [around(-3), around(3)];
      const exportOf = (target: string) =>
        get(
          cookies.accounts,
          `/invoices/accounting-export?kind=SALES&target=${target}&from=${exportFrom}&to=${exportTo}`,
        );
      const tally = await exportOf('TALLY');
      expect(tally.status, JSON.stringify(tally.body)).toBe(200);
      const [head, ...rows] = tally.text.split('\r\n');
      expect(
        head.endsWith(
          ',Voucher Status,Cost Centre,Tax Treatment,Non-GST Value',
        ),
      ).toBe(true);
      expect(
        rows.filter(
          (r) =>
            r.includes(nashik.body.number) &&
            r.endsWith(',Active,CC-NSK,Taxable at the standard rate,0.00'),
        ),
      ).toHaveLength(1);
      expect(
        rows.filter(
          (r) =>
            r.includes(pune.body.number) &&
            r.endsWith(',Active,CC-PUNE,Taxable at the standard rate,0.00'),
        ),
      ).toHaveLength(1);
      const zoho = await exportOf('ZOHO');
      expect(
        zoho.text
          .split('\r\n')[0]
          .endsWith(',Cost Centre,Tax Treatment,Non-GST Item Price'),
      ).toBe(true);
    });

    it('frees a site when its invoice is voided and refuses the site on a client billed as one', async () => {
      const client = await threeSites();
      const plain = await raise({
        clientId: client.id,
        month: MONTH,
        site: 'Pune',
      });
      expect(plain.status).toBe(400);
      expect(plain.body.message).toContain('every site');

      await setSites(client.id, 'PER_SITE');
      const first = await raise({
        clientId: client.id,
        month: MONTH,
        site: 'Nashik',
      });
      expect(first.status, JSON.stringify(first.body)).toBe(201);
      expect(first.body.costCentre).toBeNull();
      await post(cookies.boss, `/invoices/${first.body.id}/void`, {
        reason: 'Wrong site',
      });
      const again = await raise({
        clientId: client.id,
        month: MONTH,
        site: 'Nashik',
      });
      expect(again.status, JSON.stringify(again.body)).toBe(201);
      expect(again.body.number).not.toBe(first.body.number);
    });

    it('bills the minimum once, on the invoice that completes the month', async () => {
      const client = await threeSites();
      await prisma.clientBillingMinimum.create({
        data: {
          clientId: client.id,
          minMonthlyPaise: 1_000_000,
          updatedById: boss.id,
        },
      });
      const whole = await preview({ clientId: client.id, month: MONTH });
      // Three people at 200,000 = 600,000; the minimum tops up 400,000.
      expect(whole.body.subtotalPaise).toBe(1_000_000);

      await setSites(client.id, 'PER_SITE');
      const nashikPreview = await preview({
        clientId: client.id,
        month: MONTH,
        site: 'Nashik',
      });
      expect(nashikPreview.body.warning).toContain('completes the month');
      expect(nashikPreview.body.lines).toHaveLength(1);
      const nashik = await raise({
        clientId: client.id,
        month: MONTH,
        site: 'Nashik',
      });
      expect(nashik.status, JSON.stringify(nashik.body)).toBe(201);
      expect(nashik.body.subtotalPaise).toBe(200_000);
      expect(nashik.body.staffingBasis.minimum).toBeNull();

      const pune = await raise({
        clientId: client.id,
        month: MONTH,
        site: 'Pune',
      });
      expect(pune.status, JSON.stringify(pune.body)).toBe(201);
      expect(
        pune.body.lines.map((l: { lineKind: string; feePaise: number }) => [
          l.lineKind,
          l.feePaise,
        ]),
      ).toEqual([
        ['STAFFING_FEE', 400_000],
        ['STAFFING_MINIMUM', 400_000],
      ]);
      expect(pune.body.staffingBasis.minimum).toMatchObject({
        minMonthlyPaise: 1_000_000,
        topUpPaise: 400_000,
      });
      expect(nashik.body.subtotalPaise + pune.body.subtotalPaise).toBe(
        whole.body.subtotalPaise,
      );

      // Voiding the completing invoice and raising it again bills the minimum again, never twice.
      await post(cookies.boss, `/invoices/${pune.body.id}/void`, {
        reason: 'Redo',
      });
      const redo = await raise({
        clientId: client.id,
        month: MONTH,
        site: 'Pune',
      });
      expect(redo.body.subtotalPaise).toBe(800_000);
      // Voiding the first site's invoice instead: the other already billed the minimum, so this one adds nothing to it.
      await post(cookies.boss, `/invoices/${nashik.body.id}/void`, {
        reason: 'Redo',
      });
      const redoNashik = await raise({
        clientId: client.id,
        month: MONTH,
        site: 'Nashik',
      });
      expect(redoNashik.body.subtotalPaise).toBe(200_000);
    });

    it('stops a second raise of one site racing the first', async () => {
      const client = await threeSites();
      await setSites(client.id, 'PER_SITE');
      const results = await Promise.all([
        raise({ clientId: client.id, month: MONTH, site: 'Nashik' }),
        raise({ clientId: client.id, month: MONTH, site: 'nashik' }),
      ]);
      expect(results.map((r) => r.status).sort()).toEqual([201, 409]);
      expect(
        await prisma.invoice.count({
          where: { clientId: client.id, status: 'ISSUED' },
        }),
      ).toBe(1);
    });

    it('lists the sites only for Owner and Accounts, inside their scope', async () => {
      const client = await threeSites();
      const path = `/invoices/staffing/sites?clientId=${client.id}&month=${MONTH}`;
      const res = await get(cookies.accounts, path);
      expect(res.status).toBe(200);
      expect(res.body.mode).toBe('CONSOLIDATED');
      expect(res.body.sites.map((s: { site: string }) => s.site)).toEqual([
        'Nashik',
        'Pune',
      ]);
      expect((await get(cookies.manager, path)).status).toBe(403);
      expect((await get(cookies.tl, path)).status).toBe(403);
      const unknown = await get(
        cookies.accounts,
        `/invoices/staffing/sites?clientId=${randomUUID()}&month=${MONTH}`,
      );
      expect(unknown.status).toBe(404);
    });
  });
  describe('site rates (T-2074, D-2231)', () => {
    type Line = { site: string | null; feePaise: number };

    it('bills a site with its own rate at it and the others at the contract price, and never re-prices the invoice', async () => {
      const client = await threeSites();
      const set = await setSites(client.id, 'CONSOLIDATED', [
        { site: 'pune', ratePaise: 300_000 },
      ]);
      expect(set.status, JSON.stringify(set.body)).toBe(200);
      expect(set.body.sites).toMatchObject([
        { site: 'pune', ratePaise: 300_000, rateBasisPoints: null },
      ]);
      expect(set.body.warning).toBeNull();

      const seen = await preview({ clientId: client.id, month: MONTH });
      expect(seen.status, JSON.stringify(seen.body)).toBe(200);
      // Pune: 2 people at its own ₹3,000; Nashik: 1 at the contract's ₹2,000.
      expect(
        seen.body.lines.map((l: { site: string; amountPaise: number }) => [
          l.site,
          l.amountPaise,
        ]),
      ).toEqual([
        ['Nashik', 200_000],
        ['Pune', 600_000],
      ]);
      expect(seen.body.basis.siteRates).toEqual([
        { site: 'Pune', ratePaise: 300_000, rateBasisPoints: null },
      ]);

      const raised = await raise({ clientId: client.id, month: MONTH });
      expect(raised.status, JSON.stringify(raised.body)).toBe(201);
      expect(raised.body.subtotalPaise).toBe(800_000);

      // A later rate change moves nothing on the raised invoice, and is logged.
      await setSites(client.id, 'CONSOLIDATED', [
        { site: 'pune', ratePaise: 500_000 },
      ]);
      const again = await get(cookies.accounts, `/invoices/${raised.body.id}`);
      expect(again.body.subtotalPaise).toBe(800_000);
      expect(
        (again.body.lines as Line[]).map((l) => [l.site, l.feePaise]),
      ).toEqual([
        ['Nashik', 200_000],
        ['Pune', 600_000],
      ]);
      expect(again.body.staffingBasis.siteRates).toEqual([
        { site: 'Pune', ratePaise: 300_000, rateBasisPoints: null },
      ]);
      const log = await get(
        cookies.boss,
        `/clients/${client.id}/site-billing/changes`,
      );
      expect(log.body.items[0]).toMatchObject({
        action: 'SITE_SET',
        fromRatePaise: 300_000,
        toRatePaise: 500_000,
      });
    });

    it("prices a site's own invoice at its rate when billed per site", async () => {
      const client = await threeSites();
      await setSites(client.id, 'PER_SITE', [
        { site: 'Nashik', ratePaise: 260_000 },
      ]);
      const nashik = await raise({
        clientId: client.id,
        month: MONTH,
        site: 'Nashik',
      });
      expect(nashik.status, JSON.stringify(nashik.body)).toBe(201);
      expect(nashik.body.subtotalPaise).toBe(260_000);
      const pune = await raise({
        clientId: client.id,
        month: MONTH,
        site: 'Pune',
      });
      expect(pune.body.subtotalPaise).toBe(400_000);
    });

    it('refuses a rate that does not fit the fee model, or both kinds at once, naming the site', async () => {
      const client = await makeClient();
      const percent = await setSites(client.id, 'CONSOLIDATED', [
        { site: 'Pune', rateBasisPoints: 500 },
      ]);
      expect(percent.status).toBe(400);
      expect(percent.body.message).toBe(
        'Pune: this client is billed per head, so set the site rate as an amount per head.',
      );
      const both = await setSites(client.id, 'CONSOLIDATED', [
        { site: 'Pune', ratePaise: 1, rateBasisPoints: 1 },
      ]);
      expect(both.status).toBe(400);
      expect(both.body.message).toContain('not both');
      expect(
        (
          await setSites(client.id, 'CONSOLIDATED', [
            { site: 'Pune', ratePaise: 0 },
          ])
        ).status,
      ).toBe(400);
      expect(
        (
          await put(cookies.manager, `/clients/${client.id}/site-billing`, {
            mode: 'CONSOLIDATED',
            sites: [{ site: 'Pune', ratePaise: 300_000 }],
          })
        ).status,
      ).toBe(403);
    });
  });

  describe('dated site rates (T-2111, D-2381)', () => {
    const puneFee = async (clientId: string) => {
      const seen = await preview({ clientId, month: MONTH });
      expect(seen.status, JSON.stringify(seen.body)).toBe(200);
      return (seen.body.lines as { site: string; amountPaise: number }[]).find(
        (l) => l.site === 'Pune',
      )?.amountPaise;
    };

    it('keeps the old rate for the months before a dated change, and bills the month at the rate in force', async () => {
      const client = await threeSites();
      await setSites(client.id, 'CONSOLIDATED', [
        { site: 'Pune', ratePaise: 300_000 },
      ]);
      // From September Pune costs ₹5,000 a head; August, not yet invoiced, keeps ₹3,000.
      const dated = await setSites(client.id, 'CONSOLIDATED', [
        { site: 'Pune', ratePaise: 500_000, rateFrom: '2026-09' },
      ]);
      expect(dated.status, JSON.stringify(dated.body)).toBe(200);
      expect(dated.body.sites[0]).toMatchObject({
        ratePaise: 500_000,
        rateFrom: '2026-09',
        earlierRates: [
          { fromMonth: null, ratePaise: 300_000, rateBasisPoints: null },
        ],
      });
      expect(await puneFee(client.id)).toBe(600_000);
      const log = await get(
        cookies.boss,
        `/clients/${client.id}/site-billing/changes`,
      );
      expect(log.body.items[0]).toMatchObject({
        fromRatePaise: 300_000,
        toRatePaise: 500_000,
        fromRateFrom: null,
        toRateFrom: '2026-09',
      });

      // A change from August replaces the dated rate in place: August is now ₹4,000, the start rate kept.
      const back = await setSites(client.id, 'CONSOLIDATED', [
        { site: 'Pune', ratePaise: 400_000, rateFrom: '2026-08' },
      ]);
      expect(back.body.sites[0]).toMatchObject({
        rateFrom: '2026-08',
        earlierRates: [{ fromMonth: null, ratePaise: 300_000 }],
      });
      expect(await puneFee(client.id)).toBe(800_000);
      const raised = await raise({ clientId: client.id, month: MONTH });
      expect(raised.status, JSON.stringify(raised.body)).toBe(201);
      expect(raised.body.staffingBasis.siteRates).toEqual([
        { site: 'Pune', ratePaise: 400_000, rateBasisPoints: null },
      ]);
    });

    it('bills the contract price before the first dated rate of a site that had none', async () => {
      const client = await threeSites();
      await setSites(client.id, 'CONSOLIDATED', [
        { site: 'Pune', ratePaise: 300_000, rateFrom: '2026-09' },
      ]);
      // Two Pune people at the contract's ₹2,000 in August.
      expect(await puneFee(client.id)).toBe(400_000);
    });

    it('refuses a start not after an earlier rate, and drops the earlier rates with the site', async () => {
      const client = await threeSites();
      await setSites(client.id, 'CONSOLIDATED', [
        { site: 'Pune', ratePaise: 300_000, rateFrom: '2026-07' },
      ]);
      await setSites(client.id, 'CONSOLIDATED', [
        { site: 'Pune', ratePaise: 350_000, rateFrom: '2026-10' },
      ]);
      expect(await puneFee(client.id)).toBe(600_000);
      const early = await setSites(client.id, 'CONSOLIDATED', [
        { site: 'Pune', ratePaise: 450_000, rateFrom: '2026-07' },
      ]);
      expect(early.status).toBe(400);
      expect(early.body.message).toBe(
        'Pune: an earlier rate began in July 2026, so the rate must start in a later month.',
      );
      const badMonth = await setSites(client.id, 'CONSOLIDATED', [
        { site: 'Pune', ratePaise: 450_000, rateFrom: '2026-13' },
      ]);
      expect(badMonth.status).toBe(400);
      expect(
        await prisma.clientSiteRate.count({ where: { clientId: client.id } }),
      ).toBe(1);
      expect((await setSites(client.id, 'CONSOLIDATED', [])).status).toBe(200);
      expect(
        await prisma.clientSiteRate.count({ where: { clientId: client.id } }),
      ).toBe(0);
    });
  });

  describe('the staffing quote reads site rates like the invoice (T-2111, D-2382)', () => {
    const quote = (clientId: string) =>
      get(
        cookies.accounts,
        `/clients/${clientId}/commercial-terms/staffing-quote?month=${MONTH}`,
      );

    it('prices a site with its own rate in force for the month at it, and the rest at the contract price', async () => {
      const client = await threeSites();
      // Everyone deployed counts in the quote: three at Pune (one without an approved timesheet), one at Nashik.
      const plain = await quote(client.id);
      expect(plain.status, JSON.stringify(plain.body)).toBe(200);
      expect(plain.body).toMatchObject({ feePaise: 800_000, siteRates: [] });

      await setSites(client.id, 'CONSOLIDATED', [
        { site: 'pune', ratePaise: 300_000 },
      ]);
      const own = await quote(client.id);
      expect(own.body).toMatchObject({
        headcount: 4,
        feePaise: 1_100_000,
        totalPaise: 1_100_000,
        siteRates: [
          { site: 'Pune', ratePaise: 300_000, rateBasisPoints: null },
        ],
      });

      // Moving the rate's start after the month leaves the month at the contract price.
      await setSites(client.id, 'CONSOLIDATED', [
        { site: 'pune', ratePaise: 300_000, rateFrom: '2026-09' },
      ]);
      expect((await quote(client.id)).body).toMatchObject({
        feePaise: 800_000,
        siteRates: [],
      });
    });
  });

  describe('review fixes (D-406)', () => {
    const minimum = (clientId: string, figures: object) =>
      prisma.clientBillingMinimum.create({
        data: { clientId, updatedById: boss.id, ...figures },
      });
    const site = (clientId: string, name: string, over: object = {}) => ({
      clientId,
      month: MONTH,
      site: name,
      ...over,
    });

    it('offers and accepts only the amounts of the people at the site, and client-level ones on the invoice that completes the month', async () => {
      const client = await makeClient();
      const pune = await person(client.id, 'Pune');
      const nashik = await person(client.id, 'Nashik');
      const ePune = await approvedExtra(
        client.id,
        pune.id,
        50_000,
        'Pune overtime',
      );
      const eNashik = await approvedExtra(
        client.id,
        nashik.id,
        70_000,
        'Nashik overtime',
      );
      const eAll = await approvedExtra(
        client.id,
        null,
        30_000,
        'Client-wide bonus',
      );
      await setSites(client.id, 'PER_SITE', [
        { site: 'Pune', costCentre: 'CC-P', gstin: KARNATAKA_GSTIN },
        { site: 'Nashik', costCentre: 'CC-N' },
      ]);

      const seen = await preview(site(client.id, 'Pune'));
      expect(seen.status, JSON.stringify(seen.body)).toBe(200);
      expect(
        seen.body.availableExtras.map((e: { id: string }) => e.id),
      ).toEqual([ePune.id]);

      // Another site's amount, and a client-level one before the month is complete, are refused with a sentence.
      for (const wrong of [eNashik.id, eAll.id]) {
        const refused = await raise(
          site(client.id, 'Pune', { extraIds: [ePune.id, wrong] }),
        );
        expect(refused.status).toBe(400);
        expect(refused.body.message).toContain('Take it off this invoice');
      }
      const punes = await raise(
        site(client.id, 'Pune', { extraIds: [ePune.id] }),
      );
      expect(punes.status, JSON.stringify(punes.body)).toBe(201);
      expect(punes.body.subtotalPaise).toBe(200_000 + 50_000);

      const last = await preview(site(client.id, 'Nashik'));
      expect(
        last.body.availableExtras.map((e: { id: string }) => e.id).sort(),
      ).toEqual([eNashik.id, eAll.id].sort());
      const nashiks = await raise(
        site(client.id, 'Nashik', { extraIds: [eNashik.id, eAll.id] }),
      );
      expect(nashiks.status, JSON.stringify(nashiks.body)).toBe(201);
      expect(nashiks.body.subtotalPaise).toBe(200_000 + 70_000 + 30_000);
      const billed = await prisma.staffingExtra.findMany({
        where: { clientId: client.id },
        select: { id: true, invoiceId: true },
      });
      expect(new Map(billed.map((b) => [b.id, b.invoiceId]))).toEqual(
        new Map([
          [ePune.id, punes.body.id],
          [eNashik.id, nashiks.body.id],
          [eAll.id, nashiks.body.id],
        ]),
      );
    });

    it('takes an approval for a split month until every site is invoiced, and bills it on the next site', async () => {
      const client = await makeClient();
      const pune = await person(client.id, 'Pune');
      const nashik = await person(client.id, 'Nashik');
      await setSites(client.id, 'PER_SITE', [
        { site: 'Pune', costCentre: 'CC-P' },
        { site: 'Nashik', costCentre: 'CC-N' },
      ]);
      const record = async (userId: string) => {
        const made = await post(
          cookies.accounts,
          `/clients/${client.id}/staffing-extras`,
          {
            month: MONTH,
            kind: 'OVERTIME',
            description: 'Late shift',
            employeeId: userId,
            costPaise: 40_000,
            treatment: 'PASS_THROUGH',
          },
        );
        expect(made.status, JSON.stringify(made.body)).toBe(201);
        return made.body.id as string;
      };
      const approve = (id: string) =>
        post(
          cookies.accounts,
          `/clients/${client.id}/staffing-extras/${id}/approve`,
          {
            approverName: 'Deepa client',
            approvedOn: '2026-08-31',
            note: 'Email from the client',
          },
        );
      const forNashik = await record(nashik.id);
      const forPune = await record(pune.id);
      const punes = await raise(site(client.id, 'Pune', { extraIds: [] }));
      expect(punes.status, JSON.stringify(punes.body)).toBe(201);
      // One site is invoiced, the month is still open: the approval is taken.
      const ok = await approve(forNashik);
      expect(ok.status, JSON.stringify(ok.body)).toBe(200);
      const nashiks = await raise(
        site(client.id, 'Nashik', { extraIds: [forNashik] }),
      );
      expect(nashiks.status, JSON.stringify(nashiks.body)).toBe(201);
      expect(nashiks.body.subtotalPaise).toBe(200_000 + 40_000);
      // Every site is invoiced: the approval is still taken, and a supplementary invoice bills it (T-1203).
      const closed = await approve(forPune);
      expect(closed.status, JSON.stringify(closed.body)).toBe(200);
    });

    it("takes a person's amount after their own site is invoiced, no other site picks it up, a supplementary invoice bills it", async () => {
      const client = await makeClient();
      const pune = await person(client.id, 'Pune');
      await person(client.id, 'Nashik');
      await setSites(client.id, 'PER_SITE', [
        { site: 'Pune', costCentre: 'CC-P' },
        { site: 'Nashik', costCentre: 'CC-N' },
      ]);
      const made = await post(
        cookies.accounts,
        `/clients/${client.id}/staffing-extras`,
        {
          month: MONTH,
          kind: 'OVERTIME',
          description: 'Late shift',
          employeeId: pune.id,
          costPaise: 40_000,
          treatment: 'PASS_THROUGH',
        },
      );
      expect(made.status, JSON.stringify(made.body)).toBe(201);
      const punes = await raise(site(client.id, 'Pune', { extraIds: [] }));
      expect(punes.status, JSON.stringify(punes.body)).toBe(201);
      const late = await post(
        cookies.accounts,
        `/clients/${client.id}/staffing-extras/${made.body.id}/approve`,
        {
          approverName: 'Deepa client',
          approvedOn: '2026-08-31',
          note: 'Email from the client',
        },
      );
      expect(late.status, JSON.stringify(late.body)).toBe(200);
      const nashiks = await raise(site(client.id, 'Nashik', { extraIds: [] }));
      expect(nashiks.status, JSON.stringify(nashiks.body)).toBe(201);
      expect(nashiks.body.subtotalPaise).toBe(200_000);
      const supp = await raise({
        clientId: client.id,
        month: MONTH,
        supplementary: true,
        extraIds: [made.body.id],
      });
      expect(supp.status, JSON.stringify(supp.body)).toBe(201);
      expect(supp.body.subtotalPaise).toBe(40_000);
      expect(supp.body.supplementary).toBe(true);
    });

    it('keeps the commitment open while a site has people nobody approved yet, then bills it once, for the whole month', async () => {
      const client = await makeClient();
      await minimum(client.id, { minHeadcount: 10 });
      for (let i = 0; i < 3; i++) await person(client.id, 'Pune');
      const late: { deploymentId: string }[] = [];
      for (let i = 0; i < 5; i++)
        late.push(await person(client.id, 'Nashik', false));
      await setSites(client.id, 'PER_SITE');

      const first = await raise(site(client.id, 'Pune'));
      expect(first.status, JSON.stringify(first.body)).toBe(201);
      expect(first.body.subtotalPaise).toBe(600_000);
      expect(first.body.staffingBasis.minimum).toBeNull();
      // Nobody can bill the people left out yet.
      expect((await raise(site(client.id, 'Nashik'))).status).toBe(400);

      for (const l of late) await approveLater(l.deploymentId);
      const second = await raise(site(client.id, 'Nashik'));
      expect(second.status, JSON.stringify(second.body)).toBe(201);
      // 8 people at 200,000 and 2 short of the committed 10, as one invoice would bill them.
      expect(second.body.subtotalPaise).toBe(1_000_000 + 400_000);
      expect(second.body.staffingBasis.minimum).toMatchObject({
        commitmentHeads: 2,
        commitmentPaise: 400_000,
      });
      expect(first.body.subtotalPaise + second.body.subtotalPaise).toBe(
        2_000_000,
      );
    });

    it('does the same for a monthly top-up', async () => {
      const client = await makeClient();
      await minimum(client.id, { minMonthlyPaise: 3_000_000 });
      for (let i = 0; i < 3; i++) await person(client.id, 'Pune');
      const late: { deploymentId: string }[] = [];
      for (let i = 0; i < 5; i++)
        late.push(await person(client.id, 'Nashik', false));
      await setSites(client.id, 'PER_SITE');
      const first = await raise(site(client.id, 'Pune'));
      expect(first.body.subtotalPaise).toBe(600_000);
      for (const l of late) await approveLater(l.deploymentId);
      const second = await raise(site(client.id, 'Nashik'));
      expect(second.status, JSON.stringify(second.body)).toBe(201);
      expect(first.body.subtotalPaise + second.body.subtotalPaise).toBe(
        3_000_000,
      );
      expect(
        second.body.lines.filter(
          (l: { lineKind: string }) => l.lineKind === 'STAFFING_MINIMUM',
        ),
      ).toHaveLength(1);
    });

    it('says why a site that turned billable after the minimum was billed does not re-open it (T-1273)', async () => {
      const client = await makeClient();
      await minimum(client.id, { minMonthlyPaise: 3_000_000 });
      for (let i = 0; i < 3; i++) await person(client.id, 'Pune');
      await setSites(client.id, 'PER_SITE');
      const first = await raise(site(client.id, 'Pune'));
      expect(first.status, JSON.stringify(first.body)).toBe(201);
      // 600,000 of fee plus a 2,400,000 top-up: the month is complete.
      expect(first.body.subtotalPaise).toBe(3_000_000);
      for (let i = 0; i < 5; i++) await person(client.id, 'Nashik');
      const late = await preview(site(client.id, 'Nashik'));
      expect(late.status, JSON.stringify(late.body)).toBe(200);
      // Only its own fee; the 8 people owe a 1,400,000 top-up, 1,000,000 less than was billed.
      expect(late.body.subtotalPaise).toBe(1_000_000);
      expect(late.body.warning).toContain('already billed');
      expect(late.body.warning).toContain('not re-opened');
    });

    it('bills the minimum once when two different sites are raised at the same moment', async () => {
      const client = await makeClient();
      await minimum(client.id, { minMonthlyPaise: 1_500_000 });
      await person(client.id, 'Pune');
      await person(client.id, 'Pune');
      await person(client.id, 'Nashik');
      await person(client.id, 'Nashik');
      const whole = await preview({ clientId: client.id, month: MONTH });
      expect(whole.body.subtotalPaise).toBe(1_500_000);
      await setSites(client.id, 'PER_SITE');
      const results = await Promise.all([
        raise(site(client.id, 'Pune')),
        raise(site(client.id, 'Nashik')),
      ]);
      // The one that lost the race is told to refresh; its retry completes the month.
      const done = results.filter((r) => r.status === 201).map((r) => r.body);
      const refused = results.filter((r) => r.status !== 201);
      expect(refused.every((r) => r.status === 409)).toBe(true);
      for (const r of refused) {
        const name = r === results[0] ? 'Pune' : 'Nashik';
        const retry = await raise(site(client.id, name));
        expect(retry.status, JSON.stringify(retry.body)).toBe(201);
        done.push(retry.body);
      }
      expect(done).toHaveLength(2);
      const lines = done.flatMap((d) => d.lines as { lineKind: string }[]);
      expect(
        lines.filter((l) => l.lineKind === 'STAFFING_MINIMUM'),
      ).toHaveLength(1);
      expect(done.reduce((n, d) => n + d.subtotalPaise, 0)).toBe(
        whole.body.subtotalPaise,
      );
    });

    it('never bills a person on two site invoices when the site text changes or the person moves after invoicing', async () => {
      const client = await makeClient();
      const a = await person(client.id, 'Pune');
      await person(client.id, 'Pune');
      await person(client.id, 'Nashik');
      await setSites(client.id, 'PER_SITE');
      const pune = await raise(site(client.id, 'Pune'));
      expect(pune.status, JSON.stringify(pune.body)).toBe(201);
      // The invoice keeps who it billed, but the response does not show the ids.
      expect(pune.body.staffingBasis.billedUserIds).toBeUndefined();
      const stored = await prisma.invoice.findUniqueOrThrow({
        where: { id: pune.body.id },
        select: { staffingBasis: true },
      });
      expect(
        (stored.staffingBasis as { billedUserIds: string[] }).billedUserIds,
      ).toHaveLength(2);

      // One of the billed people is moved to Nashik: Nashik would bill them again.
      await prisma.employeeDeployment.updateMany({
        where: { userId: a.id },
        data: { site: 'Nashik' },
      });
      const moved = await raise(site(client.id, 'Nashik'));
      expect(moved.status).toBe(409);
      expect(moved.body.message).toContain(pune.body.number);

      // A rename of the site after invoicing is the same: the new name has the same people.
      await prisma.employeeDeployment.updateMany({
        where: {
          clientId: client.id,
          site: { in: ['Pune', 'Nashik'] },
          user: { id: a.id },
        },
        data: { site: 'Pune' },
      });
      await prisma.employeeDeployment.updateMany({
        where: { clientId: client.id, site: 'Pune' },
        data: { site: 'Pune HQ' },
      });
      await prisma.clientBillingSite.deleteMany({
        where: { clientId: client.id },
      });
      const renamed = await raise(site(client.id, 'Pune HQ'));
      expect(renamed.status).toBe(409);
      expect(renamed.body.message).toContain(pune.body.number);
    });

    it('refuses the other kind of invoice after a mode flip, both ways, and still voids a site invoice of an archived client', async () => {
      const client = await makeClient();
      await person(client.id, 'Pune');
      await person(client.id, 'Nashik');
      // One invoice for every site is live: switching to per site changes the setting, not the live invoice.
      const all = await raise({ clientId: client.id, month: MONTH });
      expect(all.status, JSON.stringify(all.body)).toBe(201);
      expect((await setSites(client.id, 'PER_SITE')).status).toBe(200);
      const refusedSite = await raise(site(client.id, 'Pune'));
      expect(refusedSite.status).toBe(409);
      expect(refusedSite.body.message).toContain(all.body.number);
      await post(cookies.boss, `/invoices/${all.body.id}/void`, {
        reason: 'Switch',
      });

      // A site invoice is live: switching back to one invoice is refused the same way.
      const pune = await raise(site(client.id, 'Pune'));
      expect(pune.status, JSON.stringify(pune.body)).toBe(201);
      expect((await setSites(client.id, 'CONSOLIDATED')).status).toBe(200);
      const refusedAll = await raise({ clientId: client.id, month: MONTH });
      expect(refusedAll.status).toBe(409);
      expect(refusedAll.body.message).toContain(pune.body.number);

      await prisma.client.update({
        where: { id: client.id },
        data: { archivedAt: new Date() },
      });
      const voided = await post(
        cookies.boss,
        `/invoices/${pune.body.id}/void`,
        { reason: 'Client closed' },
      );
      expect(voided.status, JSON.stringify(voided.body)).toBe(200);
    });
  });
});
