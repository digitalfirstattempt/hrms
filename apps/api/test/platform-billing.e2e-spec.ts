import { INestApplication } from '@nestjs/common';
import { ROLES, gstinCheckChar } from '@fa/shared';
import request from 'supertest';
import { addDays, indiaDay } from './../src/common/date-only.js';
import { PrismaService } from './../src/prisma/prisma.service.js';
import { PlatformBillingService } from './../src/platform-billing/platform-billing.service.js';
import { SubscriptionsService } from './../src/subscriptions/subscriptions.service.js';
import {
  COMPANY_GSTIN,
  ensureCompanySettings,
} from './company-settings-fixture.js';
import {
  type TestUser,
  bootApp,
  createDeepa,
  sessionFor,
  userIds,
  deleteAgencySubscriptions,
} from './helpers.js';

interface Invoice {
  id: string;
  number: string;
  agencyId: string;
  status: string;
  standing: string;
  subtotalPaise: number;
  cgstPaise: number;
  sgstPaise: number;
  igstPaise: number;
  totalPaise: number;
  paidPaise: number;
  outstandingPaise: number;
  interState: boolean;
  placeOfSupply: string;
  buyerName: string;
  buyerGstin: string | null;
  periodStart: string;
  periodEnd: string;
  issuedByName: string | null;
}
interface Issued {
  invoice: Invoice;
  created: boolean;
}
interface Pay {
  id: string;
  amountPaise: number;
  reversedAt: string | null;
}
interface Tx {
  kind: string;
  amountPaise: number;
  actorName: string | null;
  agencyId: string;
}

/** A GSTIN in Karnataka (29) with a valid check character. */
function karnatakaGstin(): string {
  const first14 = '29AABCU9603R1Z';
  return `${first14}${gstinCheckChar(first14)}`;
}

const SELLER_GSTIN = (() => {
  const first14 = '27AABCD1234E1Z';
  return `${first14}${gstinCheckChar(first14)}`;
})();
/** The platform's own seller details: not the client-billing company row (T-1584, D-816). */
const SELLER = {
  legalName: 'Deepa Platform Private Limited',
  gstin: SELLER_GSTIN,
  address: '7 Platform Lane, Mumbai, Maharashtra 400001',
  sacCode: '998313',
};

// T-825 (F-092, D-740): SaaS subscription billing. Platform invoices to agencies, tax, manual payments, history.
describe('Platform billing (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let subscriptions: SubscriptionsService;
  const agencyIds: string[] = [];
  const cookies = new Map<string, string>();
  let operator: TestUser;

  const http = () => request(app.getHttpServer());
  const get = (user: TestUser, path: string) =>
    http()
      .get(`/api/v1${path}`)
      .set('Cookie', cookies.get(user.id) ?? '');
  const send = (
    method: 'post' | 'put',
    user: TestUser,
    path: string,
    body: object = {},
  ) =>
    http()
      [method](`/api/v1${path}`)
      .set('Cookie', cookies.get(user.id) ?? '')
      .set('X-Requested-With', 'fetch')
      .send(body);
  const post = (user: TestUser, path: string, body: object = {}) =>
    send('post', user, path, body);

  async function newAgency(label: string, subscribe = true) {
    const agency = await prisma.agency.create({ data: { name: label } });
    agencyIds.push(agency.id);
    const boss = await createDeepa('BOSS', null, { agencyId: agency.id });
    cookies.set(boss.id, await sessionFor(boss));
    if (subscribe) {
      await post(boss, '/subscription/subscribe', {
        planCode: 'STARTER',
        interval: 'MONTHLY',
      }).expect(200);
    }
    return { agency, boss };
  }

  const issue = async (agencyId: string) =>
    (
      await post(operator, '/platform/billing/invoices', { agencyId }).expect(
        200,
      )
    ).body as Issued;

  const today = indiaDay(new Date());

  beforeAll(async () => {
    ({ app, prisma } = await bootApp());
    subscriptions = app.get(SubscriptionsService);
    // The client-billing company row stays in place: the platform invoices read the seller profile instead (T-1584).
    await ensureCompanySettings(prisma);
    operator = await createDeepa('BOSS', null, { platformAdmin: true });
    cookies.set(operator.id, await sessionFor(operator));
    await send('put', operator, '/platform/billing/seller', SELLER).expect(200);
  });

  afterAll(async () => {
    // Another file's `processDue` renews every due subscription in the shared database, and a renewal now invoices
    // (T-825): end ours first so no invoice is written while we clean up.
    await prisma.agencySubscription.updateMany({
      where: { agencyId: { in: agencyIds } },
      data: { status: 'CANCELLED' },
    });
    await deleteAgencySubscriptions(prisma, agencyIds);
    await prisma.agencyBillingChange.deleteMany({
      where: { agencyId: { in: agencyIds } },
    });
    await prisma.platformTransaction.deleteMany({
      where: { agencyId: { in: agencyIds } },
    });
    await prisma.platformPayment.deleteMany({
      where: { agencyId: { in: agencyIds } },
    });
    await prisma.platformCreditNote.deleteMany({
      where: { agencyId: { in: agencyIds } },
    });
    await prisma.platformInvoice.deleteMany({
      where: { agencyId: { in: agencyIds } },
    });
    const subs = await prisma.agencySubscription.findMany({
      where: { agencyId: { in: agencyIds } },
      select: { id: true },
    });
    await prisma.subscriptionChange.deleteMany({
      where: { subscriptionId: { in: subs.map((s) => s.id) } },
    });
    await prisma.agencySubscription.deleteMany({
      where: { agencyId: { in: agencyIds } },
    });
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await prisma.agency.deleteMany({ where: { id: { in: agencyIds } } });
    await app.close();
  });

  it('only the agency Owner reads agency billing; an agency Owner is 403 on every platform route', async () => {
    const { agency, boss } = await newAgency('Roles Agency');
    for (const role of ROLES.filter((r) => r !== 'BOSS')) {
      const person = await createDeepa(
        role,
        role === 'MANAGER' ? boss.id : null,
        { agencyId: agency.id },
      );
      cookies.set(person.id, await sessionFor(person));
      await get(person, '/subscription-billing/invoices').expect(403);
      await get(person, '/subscription-billing/summary').expect(403);
      await get(person, '/subscription-billing/payments').expect(403);
      await get(person, '/subscription-billing/transactions').expect(403);
      await get(person, '/subscription-billing/details').expect(403);
      await post(person, '/platform/billing/invoices', {
        agencyId: agency.id,
      }).expect(403);
    }
    await get(boss, '/subscription-billing/invoices').expect(200);
    await get(boss, '/platform/billing/invoices').expect(403);
    await get(boss, '/platform/billing/agencies').expect(403);
    await get(boss, '/platform/billing/payments').expect(403);
    await get(boss, '/platform/billing/transactions').expect(403);
    await post(boss, '/platform/billing/invoices', {
      agencyId: agency.id,
    }).expect(403);
    await post(
      boss,
      `/platform/billing/invoices/${'00000000-0000-4000-8000-0000000000aa'}/payments`,
      { amountPaise: 100, receivedOn: today, method: 'UPI' },
    ).expect(403);
    expect(
      await prisma.platformInvoice.count({ where: { agencyId: agency.id } }),
    ).toBe(0);
  });

  it('keeps the platform seller profile apart from the client-billing company row', async () => {
    expect(SELLER_GSTIN).not.toBe(COMPANY_GSTIN);
    const read = await get(operator, '/platform/billing/seller').expect(200);
    expect(read.body).toMatchObject({
      legalName: SELLER.legalName,
      gstin: SELLER_GSTIN,
      placeOfSupply: 'Maharashtra (27)',
    });
    const { agency, boss } = await newAgency('Seller Agency');
    // Agency Owner and a bad GSTIN are refused.
    await get(boss, '/platform/billing/seller').expect(403);
    await send('put', boss, '/platform/billing/seller', SELLER).expect(403);
    const bad = await send('put', operator, '/platform/billing/seller', {
      ...SELLER,
      gstin: '27AABCD1234E1Z1',
    }).expect(400);
    expect(JSON.stringify(bad.body)).toContain('GSTIN');
    await send('put', operator, '/platform/billing/seller', {
      ...SELLER,
      address: '',
    }).expect(400);
    const company = await prisma.companySettings.findUniqueOrThrow({
      where: {
        agencyId_singleton: {
          agencyId: '00000000-0000-4000-8000-000000000001',
          singleton: true,
        },
      },
      select: { gstin: true, legalName: true },
    });
    const { invoice } = await issue(agency.id);
    const row = await prisma.platformInvoice.findUniqueOrThrow({
      where: { id: invoice.id },
      select: { sellerGstin: true, sellerName: true, sellerPan: true },
    });
    expect(row.sellerGstin).toBe(SELLER_GSTIN);
    expect(row.sellerName).toBe(SELLER.legalName);
    expect(row.sellerPan).toBe('AABCD1234E');
    expect(row.sellerGstin).not.toBe(company.gstin);
    expect(row.sellerName).not.toBe(company.legalName);
    // Editing the seller later never rewrites a raised invoice.
    await send('put', operator, '/platform/billing/seller', {
      ...SELLER,
      sacCode: null,
    }).expect(200);
    await send('put', operator, '/platform/billing/seller', SELLER).expect(200);
    const kept = await prisma.platformInvoice.findUniqueOrThrow({
      where: { id: invoice.id },
      select: { sellerGstin: true, sacCode: true },
    });
    expect(kept).toEqual({ sellerGstin: SELLER_GSTIN, sacCode: '998313' });
  });

  it('refuses to bill a trial, and issues nothing', async () => {
    const { agency, boss } = await newAgency('Trial Billing', false);
    await get(boss, '/subscription').expect(200); // starts the trial
    const res = await post(operator, '/platform/billing/invoices', {
      agencyId: agency.id,
    }).expect(409);
    expect(JSON.stringify(res.body)).toContain('free trial');
    expect(
      await prisma.platformInvoice.count({ where: { agencyId: agency.id } }),
    ).toBe(0);
  });

  it('issues one invoice per period with GST in paise, idempotently, and the agency reads it', async () => {
    const { agency, boss } = await newAgency('Billing Alpha');
    const plan = await prisma.subscriptionPlan.findFirstOrThrow({
      where: { code: 'STARTER' },
    });
    const first = await issue(agency.id);
    expect(first.created).toBe(true);
    const inv = first.invoice;
    expect(inv.number).toMatch(/^SUB\/\d\d-\d\d\/\d{4,}$/);
    expect(inv.number.length).toBeLessThanOrEqual(16);
    expect(inv.subtotalPaise).toBe(plan.monthlyPaise);
    // No agency GSTIN: billed within the platform's state, CGST + SGST.
    expect(inv.interState).toBe(false);
    expect(inv.igstPaise).toBe(0);
    expect(inv.cgstPaise).toBe(inv.sgstPaise);
    expect(inv.totalPaise).toBe(
      inv.subtotalPaise + inv.cgstPaise + inv.sgstPaise,
    );
    expect(inv.cgstPaise).toBe(
      Math.floor((plan.monthlyPaise * 18 + 100) / 200),
    );
    expect(inv.status).toBe('ISSUED');
    expect(inv.standing).toBe('OPEN');
    expect(inv.outstandingPaise).toBe(inv.totalPaise);
    expect(inv.issuedByName).not.toBeNull();

    const again = await issue(agency.id);
    expect(again.created).toBe(false);
    expect(again.invoice.id).toBe(inv.id);

    // Two operators at once still make one invoice.
    const { agency: second } = await newAgency('Billing Race');
    const both = await Promise.all([issue(second.id), issue(second.id)]);
    expect(both.filter((b) => b.created)).toHaveLength(1);
    expect(
      await prisma.platformInvoice.count({ where: { agencyId: second.id } }),
    ).toBe(1);

    const own = await get(boss, '/subscription-billing/invoices').expect(200);
    expect((own.body as { items: Invoice[] }).items.map((i) => i.id)).toEqual([
      inv.id,
    ]);
    const detail = await get(
      boss,
      `/subscription-billing/invoices/${inv.id}`,
    ).expect(200);
    expect((detail.body as Invoice).number).toBe(inv.number);
    const pdf = await get(boss, `/subscription-billing/invoices/${inv.id}/pdf`)
      .buffer(true)
      .parse((res, cb) => {
        const chunks: Buffer[] = [];
        res.on('data', (c: Buffer) => chunks.push(c));
        res.on('end', () => cb(null, Buffer.concat(chunks)));
      })
      .expect(200);
    expect((pdf.body as Buffer).subarray(0, 5).toString()).toBe('%PDF-');
    expect(pdf.headers['content-disposition']).toContain('platform-invoice-');
  });

  it('an agency never sees or names another agency’s invoice (404)', async () => {
    const a = await newAgency('Isolation A');
    const b = await newAgency('Isolation B');
    const inv = (await issue(a.agency.id)).invoice;
    await get(b.boss, `/subscription-billing/invoices/${inv.id}`).expect(404);
    await get(b.boss, `/subscription-billing/invoices/${inv.id}/pdf`).expect(
      404,
    );
    const list = await get(b.boss, '/subscription-billing/invoices').expect(
      200,
    );
    expect((list.body as { total: number }).total).toBe(0);
    // The agency filter is not honoured on the agency's own endpoints.
    const filtered = await get(
      b.boss,
      `/subscription-billing/invoices?agencyId=${a.agency.id}`,
    );
    expect(filtered.status).toBe(400);
  });

  it('bills IGST across states from the agency GSTIN, copies it, and frees a voided period', async () => {
    const { agency, boss } = await newAgency('Billing Karnataka');
    await send('put', boss, '/subscription-billing/details', {
      name: 'Deepa Talent Pvt Ltd',
      gstin: karnatakaGstin(),
      address: '1 Test Lane, Bengaluru',
    }).expect(200);
    const first = (await issue(agency.id)).invoice;
    expect(first.interState).toBe(true);
    expect(first.cgstPaise).toBe(0);
    expect(first.sgstPaise).toBe(0);
    expect(first.igstPaise).toBe(
      2 * Math.floor((first.subtotalPaise * 18 + 100) / 200),
    );
    expect(first.placeOfSupply).toContain('Karnataka');
    expect(first.buyerName).toBe('Deepa Talent Pvt Ltd');
    // Changing the details later never rewrites an issued invoice.
    await send('put', boss, '/subscription-billing/details', {
      name: 'Renamed Pvt Ltd',
    }).expect(200);
    const kept = await get(
      boss,
      `/subscription-billing/invoices/${first.id}`,
    ).expect(200);
    expect((kept.body as Invoice).buyerName).toBe('Deepa Talent Pvt Ltd');

    const voided = await post(
      operator,
      `/platform/billing/invoices/${first.id}/void`,
      { reason: 'Wrong GSTIN' },
    ).expect(200);
    expect((voided.body as Invoice).status).toBe('VOID');
    expect((voided.body as Invoice).standing).toBe('VOID');
    expect((voided.body as Invoice).outstandingPaise).toBe(0);
    await post(operator, `/platform/billing/invoices/${first.id}/void`, {
      reason: 'again',
    }).expect(409);
    const redo = await issue(agency.id);
    expect(redo.created).toBe(true);
    expect(redo.invoice.id).not.toBe(first.id);
    expect(redo.invoice.number).not.toBe(first.number);
  });

  it('shows issue, void, pay and reverse, and a details change, in the Audit Center (T-1582)', async () => {
    const { agency, boss } = await newAgency('Audit Agency');
    const inv = (await issue(agency.id)).invoice;
    const pay = await post(
      operator,
      `/platform/billing/invoices/${inv.id}/payments`,
      { amountPaise: 100, receivedOn: today, method: 'CASH' },
    ).expect(201);
    await post(
      operator,
      `/platform/billing/payments/${(pay.body as Pay).id}/reverse`,
      { reason: 'Bounced' },
    ).expect(200);
    await post(operator, `/platform/billing/invoices/${inv.id}/void`, {
      reason: 'Redo',
    }).expect(200);
    const events = async (user: TestUser, q: string) =>
      (await get(user, `/audit-events?area=FINANCE&q=${q}`).expect(200))
        .body as { items: { action: string; subject: string | null }[] };
    const actions = (await events(operator, inv.number)).items.map(
      (i) => i.action,
    );
    expect(actions).toEqual(
      expect.arrayContaining([
        'Platform billing: invoice issued',
        'Platform billing: payment recorded',
        'Platform billing: payment reversed',
        'Platform billing: invoice voided',
      ]),
    );

    // The customer agency's Owner never sees the operator's rows.
    expect((await events(boss, inv.number)).items).toEqual([]);

    await send('put', boss, '/subscription-billing/details', {
      name: 'Deepa Audit Pvt Ltd',
      gstin: karnatakaGstin(),
    }).expect(200);
    // Same values again change nothing, so no second row.
    await send('put', boss, '/subscription-billing/details', {
      name: 'Deepa Audit Pvt Ltd',
    }).expect(200);
    const changes = await prisma.agencyBillingChange.findMany({
      where: { agencyId: agency.id },
    });
    expect(changes.map((c) => c.fields)).toEqual(['name, gstin']);
    const seen = (
      await get(boss, '/audit-events?area=SETTINGS&q=Billing details').expect(
        200,
      )
    ).body as { items: { action: string; detail: string | null }[] };
    expect(seen.items).toHaveLength(1);
    expect(seen.items[0].detail).toBe('name, gstin');
  });

  it('validates the billing details (GSTIN check, state code)', async () => {
    const { boss } = await newAgency('Details Agency', false);
    await send('put', boss, '/subscription-billing/details', {
      gstin: '29AABCU9603R1ZA',
    }).expect(400);
    await send('put', boss, '/subscription-billing/details', {
      gstin: 'nonsense',
    }).expect(400);
    const cleared = await send('put', boss, '/subscription-billing/details', {
      gstin: null,
    }).expect(200);
    expect((cleared.body as { gstin: string | null }).gstin).toBeNull();
  });

  it('records payments by hand, tracks standing, and keeps the transaction history', async () => {
    const { agency, boss } = await newAgency('Payments Agency');
    const inv = (await issue(agency.id)).invoice;
    const pay = (body: object) =>
      post(operator, `/platform/billing/invoices/${inv.id}/payments`, body);
    const part = Math.floor(inv.totalPaise / 3);

    await pay({ amountPaise: 0, receivedOn: today, method: 'UPI' }).expect(400);
    await pay({
      amountPaise: part,
      receivedOn: addDays(today, 2),
      method: 'UPI',
    }).expect(400);
    await pay({
      amountPaise: inv.totalPaise + 1,
      receivedOn: today,
      method: 'UPI',
    }).expect(400);
    const first = (
      await pay({
        amountPaise: part,
        receivedOn: today,
        method: 'BANK_TRANSFER',
        reference: 'UTR123',
      }).expect(201)
    ).body as Pay;
    expect(first.amountPaise).toBe(part);

    let state = (
      await get(boss, `/subscription-billing/invoices/${inv.id}`).expect(200)
    ).body as Invoice;
    expect(state.standing).toBe('PART_PAID');
    expect(state.paidPaise).toBe(part);
    expect(state.outstandingPaise).toBe(inv.totalPaise - part);
    let summary = (await get(boss, '/subscription-billing/summary').expect(200))
      .body as {
      outstandingPaise: number;
      paidPaise: number;
      openInvoices: number;
    };
    expect(summary).toMatchObject({
      outstandingPaise: inv.totalPaise - part,
      paidPaise: part,
      openInvoices: 1,
    });

    // A paid invoice cannot be voided; reverse first.
    await post(operator, `/platform/billing/invoices/${inv.id}/void`, {
      reason: 'x',
    }).expect(409);

    await pay({
      amountPaise: inv.totalPaise - part,
      receivedOn: today,
      method: 'CASH',
    }).expect(201);
    state = (
      await get(boss, `/subscription-billing/invoices/${inv.id}`).expect(200)
    ).body as Invoice;
    expect(state.standing).toBe('PAID');
    expect(state.outstandingPaise).toBe(0);
    await pay({ amountPaise: 1, receivedOn: today, method: 'CASH' }).expect(
      400,
    );

    const reversed = await post(
      operator,
      `/platform/billing/payments/${first.id}/reverse`,
      { reason: 'Cheque bounced' },
    ).expect(200);
    expect((reversed.body as Pay).reversedAt).not.toBeNull();
    await post(operator, `/platform/billing/payments/${first.id}/reverse`, {
      reason: 'again',
    }).expect(409);
    state = (
      await get(boss, `/subscription-billing/invoices/${inv.id}`).expect(200)
    ).body as Invoice;
    expect(state.outstandingPaise).toBe(part);
    summary = (await get(boss, '/subscription-billing/summary').expect(200))
      .body as typeof summary;
    expect(summary.outstandingPaise).toBe(part);

    const payments = (
      await get(boss, '/subscription-billing/payments').expect(200)
    ).body as { items: Pay[]; total: number };
    expect(payments.total).toBe(2);
    const history = (
      await get(boss, '/subscription-billing/transactions').expect(200)
    ).body as { items: Tx[]; total: number };
    expect(history.items.map((t) => t.kind).sort()).toEqual(
      [
        'INVOICE_ISSUED',
        'PAYMENT_RECORDED',
        'PAYMENT_RECORDED',
        'PAYMENT_REVERSED',
      ].sort(),
    );
    expect(history.items.every((t) => t.agencyId === agency.id)).toBe(true);

    // The platform reads one agency's history by filter.
    const platform = (
      await get(
        operator,
        `/platform/billing/transactions?agencyId=${agency.id}`,
      ).expect(200)
    ).body as { total: number };
    expect(platform.total).toBe(4);
    const rows = (
      await get(
        operator,
        `/platform/billing/agencies?q=Payments Agency`,
      ).expect(200)
    ).body as {
      items: {
        id: string;
        outstandingPaise: number;
        currentPeriodInvoiced: boolean;
      }[];
    };
    const row = rows.items.find((r) => r.id === agency.id);
    expect(row?.outstandingPaise).toBe(part);
    expect(row?.currentPeriodInvoiced).toBe(true);
  });

  it('a renewal issues the new period’s invoice through the seam, once', async () => {
    const { agency, boss } = await newAgency('Renewal Billing');
    const first = (await issue(agency.id)).invoice;
    const row = await prisma.agencySubscription.findFirstOrThrow({
      where: { agencyId: agency.id },
    });
    const expiredEnd = new Date(Date.now() - 3_600_000);
    await prisma.agencySubscription.update({
      where: { id: row.id },
      data: {
        currentPeriodStart: new Date(expiredEnd.getTime() - 30 * 86_400_000),
        currentPeriodEnd: expiredEnd,
      },
    });
    await subscriptions.processDue(new Date());
    await subscriptions.processDue(new Date());
    const invoices = await prisma.platformInvoice.findMany({
      where: { agencyId: agency.id },
      orderBy: { createdAt: 'asc' },
    });
    expect(invoices).toHaveLength(2);
    const renewed = invoices[1];
    expect(renewed?.periodStart.getTime()).toBe(expiredEnd.getTime());
    expect(renewed?.issuedById).toBeNull();
    expect(renewed?.id).not.toBe(first.id);
    const list = (
      await get(boss, '/subscription-billing/transactions').expect(200)
    ).body as { items: Tx[] };
    expect(
      list.items.some(
        (t) => t.kind === 'INVOICE_ISSUED' && t.actorName === null,
      ),
    ).toBe(true);
    // Issuing again for the same period returns the renewal's invoice.
    const again = await issue(agency.id);
    expect(again.created).toBe(false);
    expect(again.invoice.id).toBe(renewed?.id);
  });

  // T-1580 (D-862): an upgrade credits the unused days of the billed period with a credit note.
  it('an upgrade mid-period credits the unused days once; a downgrade and an unbilled period credit nothing', async () => {
    const { agency, boss } = await newAgency('Proration Agency');
    const caller = { id: boss.id, role: boss.role, agencyId: agency.id };
    const invoice = (await issue(agency.id)).invoice;
    const row = await prisma.agencySubscription.findFirstOrThrow({
      where: { agencyId: agency.id },
    });
    const total = Math.round(
      (row.currentPeriodEnd.getTime() - row.currentPeriodStart.getTime()) /
        86_400_000,
    );
    const at = new Date(row.currentPeriodStart.getTime() + 10 * 86_400_000);
    const count = () =>
      prisma.platformCreditNote.count({ where: { agencyId: agency.id } });
    // Asking for the plan already held is refused and credits nothing.
    await expect(
      subscriptions.change(
        caller,
        { planCode: 'STARTER', interval: 'MONTHLY' },
        at,
      ),
    ).rejects.toThrow();
    expect(await count()).toBe(0);
    await subscriptions.change(
      caller,
      { planCode: 'GROWTH', interval: 'MONTHLY' },
      at,
    );
    const notes = (
      await get(boss, '/subscription-billing/credit-notes').expect(200)
    ).body as {
      items: {
        number: string;
        invoiceNumber: string;
        unusedDays: number;
        totalDays: number;
        subtotalPaise: number;
        cgstPaise: number;
        sgstPaise: number;
        igstPaise: number;
        totalPaise: number;
      }[];
      total: number;
    };
    expect(notes.total).toBe(1);
    const note = notes.items[0];
    expect(note?.invoiceNumber).toBe(invoice.number);
    expect(note?.number).toMatch(/^SCN\/\d\d-\d\d\/\d{4,}$/);
    expect(note?.totalDays).toBe(total);
    expect(note?.unusedDays).toBe(total - 10);
    expect(note?.subtotalPaise).toBe(
      Math.floor((invoice.subtotalPaise * (total - 10)) / total),
    );
    expect(
      (note?.cgstPaise ?? 0) +
        (note?.sgstPaise ?? 0) +
        (note?.igstPaise ?? 0) +
        (note?.subtotalPaise ?? 0),
    ).toBe(note?.totalPaise);
    // The upgrade started a new period with no invoice yet, so a second upgrade has nothing to credit.
    await subscriptions.change(
      caller,
      { planCode: 'SCALE', interval: 'MONTHLY' },
      new Date(at.getTime() + 86_400_000),
    );
    expect(await count()).toBe(1);
    const all = (
      await get(
        operator,
        `/platform/billing/credit-notes?agencyId=${agency.id}`,
      ).expect(200)
    ).body as { total: number };
    expect(all.total).toBe(1);
    const other = await newAgency('Proration Other', false);
    const none = (
      await get(other.boss, '/subscription-billing/credit-notes').expect(200)
    ).body as { total: number };
    expect(none.total).toBe(0);
    await get(other.boss, '/platform/billing/credit-notes').expect(403);
  });

  it('credits IGST on an inter-state agency, and an invoice already credited is not credited again', async () => {
    const { agency, boss } = await newAgency('Proration Karnataka');
    await send('put', boss, '/subscription-billing/details', {
      name: 'Deepa Talent Pvt Ltd',
      gstin: karnatakaGstin(),
      address: '1 Test Lane, Bengaluru',
    }).expect(200);
    const caller = { id: boss.id, role: boss.role, agencyId: agency.id };
    const invoice = (await issue(agency.id)).invoice;
    expect(invoice.interState).toBe(true);
    const row = await prisma.agencySubscription.findFirstOrThrow({
      where: { agencyId: agency.id },
    });
    const at = new Date(row.currentPeriodStart.getTime() + 10 * 86_400_000);
    await subscriptions.change(
      caller,
      { planCode: 'GROWTH', interval: 'MONTHLY' },
      at,
    );
    const note = await prisma.platformCreditNote.findFirstOrThrow({
      where: { agencyId: agency.id },
    });
    expect(note.cgstPaise).toBe(0);
    expect(note.sgstPaise).toBe(0);
    expect(note.igstPaise).toBe(
      2 * Math.floor((note.subtotalPaise * 18 + 100) / 200),
    );
    expect(note.subtotalPaise + note.igstPaise).toBe(note.totalPaise);
    // The same period's invoice already carries a note: crediting it again gives nothing.
    const billing = app.get(PlatformBillingService);
    const again = await prisma.$transaction((tx) =>
      billing.creditUnusedIn(
        tx,
        {
          id: row.id,
          agencyId: agency.id,
          periodStart: row.currentPeriodStart,
          periodEnd: row.currentPeriodEnd,
        },
        boss.id,
        new Date(at.getTime() + 86_400_000),
      ),
    );
    expect(again).toBe(0);
    expect(
      await prisma.platformCreditNote.count({ where: { agencyId: agency.id } }),
    ).toBe(1);
  });
});
