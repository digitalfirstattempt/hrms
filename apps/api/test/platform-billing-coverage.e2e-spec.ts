import { randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { PLATFORM_AGENCY_ID, gstinCheckChar } from '@fa/shared';
import { MailService } from './../src/mail/mail.service.js';
import { PlatformInvoiceNoticesService } from './../src/platform-billing/platform-invoice-notices.service.js';
import type { PlatformInvoiceResponse } from './../src/platform-billing/dto/platform-billing.response.js';
import request from 'supertest';
import { indiaDay } from './../src/common/date-only.js';
import { PrismaService } from './../src/prisma/prisma.service.js';
import {
  type TestUser,
  bootApp,
  createDeepa,
  deleteAgencySubscriptions,
  sessionFor,
  userIds,
} from './helpers.js';

const SELLER_GSTIN = (() => {
  const first14 = '27AABCD1234E1Z';
  return `${first14}${gstinCheckChar(first14)}`;
})();
/** The same seller the platform billing spec writes, so the shared profile never changes value. */
const SELLER = {
  legalName: 'Deepa Platform Private Limited',
  gstin: SELLER_GSTIN,
  address: '7 Platform Lane, Mumbai, Maharashtra 400001',
  sacCode: '998313',
};

/** A GSTIN that passes the check character but starts with a code that is no GST state. */
const NO_STATE_GSTIN = (() => {
  const first14 = '00AABCU9603R1Z';
  return `${first14}${gstinCheckChar(first14)}`;
})();

describe('Platform billing: branches (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let operator: TestUser;
  const agencyIds: string[] = [];
  const cookies = new Map<string, string>();
  const today = indiaDay(new Date());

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

  async function newAgency(label: string, subscribe = true) {
    const agency = await prisma.agency.create({ data: { name: label } });
    agencyIds.push(agency.id);
    const boss = await createDeepa('BOSS', null, { agencyId: agency.id });
    cookies.set(boss.id, await sessionFor(boss));
    if (subscribe) {
      await send('post', boss, '/subscription/subscribe', {
        planCode: 'STARTER',
        interval: 'MONTHLY',
      }).expect(200);
    }
    return { agency, boss };
  }
  const issue = async (agencyId: string) =>
    send('post', operator, '/platform/billing/invoices', { agencyId });

  beforeAll(async () => {
    ({ app, prisma } = await bootApp());
    operator = await createDeepa('BOSS', null, { platformAdmin: true });
    cookies.set(operator.id, await sessionFor(operator));
    await send('put', operator, '/platform/billing/seller', SELLER).expect(200);
  });

  afterAll(async () => {
    await prisma.agencySubscription.updateMany({
      where: { agencyId: { in: agencyIds } },
      data: { status: 'CANCELLED' },
    });
    await deleteAgencySubscriptions(prisma, agencyIds);
    await prisma.agencyBillingChange.deleteMany({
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

  it('refuses to issue for an agency with no subscription (404) and rejects a bad id (400)', async () => {
    const { agency } = await newAgency('Coverage No Subscription', false);
    const res = await issue(agency.id);
    expect(res.status).toBe(404);
    expect(res.body.message).toBe('This agency has no subscription.');
    expect((await issue('not-a-uuid')).status).toBe(400);
    expect((await issue(randomUUID())).status).toBe(404);
  });

  it('refuses an inactive subscription, a free period, and a buyer GSTIN with no state (409), writing nothing', async () => {
    const { agency } = await newAgency('Coverage Refusals');
    const sub = await prisma.agencySubscription.findFirstOrThrow({
      where: { agencyId: agency.id },
    });
    const invoices = () =>
      prisma.platformInvoice.count({ where: { agencyId: agency.id } });

    await prisma.agencySubscription.update({
      where: { id: sub.id },
      data: { status: 'CANCELLED' },
    });
    const inactive = await issue(agency.id);
    expect(inactive.status).toBe(409);
    expect(inactive.body.message).toBe(
      'The subscription is not active, so there is nothing to bill.',
    );

    await prisma.agencySubscription.update({
      where: { id: sub.id },
      data: { status: 'ACTIVE', pricePaise: 0 },
    });
    const free = await issue(agency.id);
    expect(free.status).toBe(409);
    expect(free.body.message).toBe(
      'This period costs nothing, so there is nothing to bill.',
    );

    await prisma.agencySubscription.update({
      where: { id: sub.id },
      data: { pricePaise: sub.pricePaise },
    });
    await prisma.agency.update({
      where: { id: agency.id },
      data: { billingGstin: NO_STATE_GSTIN },
    });
    const noState = await issue(agency.id);
    expect(noState.status).toBe(409);
    expect(noState.body.message).toContain('does not start with a GST state');
    expect(await invoices()).toBe(0);
  });

  it('validates billing details and the seller GSTIN state code (400) and reads empty details', async () => {
    const { agency, boss } = await newAgency('Coverage Details', false);
    const empty = await get(boss, '/subscription-billing/details').expect(200);
    expect(empty.body).toMatchObject({ gstin: null, address: null });
    const badState = await send('put', boss, '/subscription-billing/details', {
      gstin: NO_STATE_GSTIN,
    });
    expect(badState.status).toBe(400);
    expect(badState.body.message).toContain('not a GST state code');
    const seller = await send('put', operator, '/platform/billing/seller', {
      ...SELLER,
      gstin: NO_STATE_GSTIN,
    });
    expect(seller.status).toBe(400);
    expect(seller.body.message).toContain('not a GST state code');
    const stored = await get(operator, '/platform/billing/seller').expect(200);
    expect(stored.body.gstin).toBe(SELLER_GSTIN);
    expect(
      await prisma.agencyBillingChange.count({
        where: { agencyId: agency.id },
      }),
    ).toBe(0);
    // A same-value save logs no change; a changed name logs one row with field names only.
    await send('put', boss, '/subscription-billing/details', {
      name: 'Deepa Billing',
    }).expect(200);
    await send('put', boss, '/subscription-billing/details', {
      name: 'Deepa Billing',
    }).expect(200);
    const changes = await prisma.agencyBillingChange.findMany({
      where: { agencyId: agency.id },
    });
    expect(changes).toHaveLength(1);
    expect(changes[0]).toMatchObject({ fields: 'name', changedById: boss.id });
  });

  it('filters the lists by status, number, agency and reference, and answers 404 for unknown rows', async () => {
    const { agency, boss } = await newAgency('Coverage Lists Alpha');
    const { agency: other } = await newAgency('Coverage Lists Beta');
    const a = (await issue(agency.id)).body.invoice as {
      id: string;
      number: string;
      totalPaise: number;
    };
    const b = (await issue(other.id)).body.invoice as {
      id: string;
      number: string;
    };
    const pay = await send(
      'post',
      operator,
      `/platform/billing/invoices/${a.id}/payments`,
      {
        amountPaise: 100,
        receivedOn: today,
        method: 'UPI',
        reference: 'COVREF-1',
      },
    ).expect(201);

    const byAgency = await get(
      operator,
      `/platform/billing/invoices?agencyId=${agency.id}`,
    ).expect(200);
    expect(byAgency.body.items.map((i: { id: string }) => i.id)).toEqual([
      a.id,
    ]);
    const byName = await get(
      operator,
      '/platform/billing/invoices?q=Coverage Lists Beta',
    ).expect(200);
    expect(byName.body.items.map((i: { id: string }) => i.id)).toEqual([b.id]);
    const byNumber = await get(
      operator,
      `/platform/billing/invoices?q=${a.number}`,
    ).expect(200);
    expect(byNumber.body.total).toBe(1);
    const voided = await get(
      operator,
      `/platform/billing/invoices?agencyId=${agency.id}&status=VOID`,
    ).expect(200);
    expect(voided.body.total).toBe(0);
    await get(operator, '/platform/billing/invoices?status=NOPE').expect(400);
    await get(boss, '/subscription-billing/invoices?status=ISSUED').expect(200);
    const mineQ = await get(
      boss,
      `/subscription-billing/invoices?q=${a.number}&status=ISSUED`,
    ).expect(200);
    expect(mineQ.body.total).toBe(1);

    const payments = await get(
      operator,
      `/platform/billing/payments?agencyId=${agency.id}&q=COVREF`,
    ).expect(200);
    expect(payments.body.items.map((p: { id: string }) => p.id)).toEqual([
      pay.body.id,
    ]);
    const byInvoice = await get(
      operator,
      `/platform/billing/payments?q=${a.number}`,
    ).expect(200);
    expect(byInvoice.body.total).toBe(1);
    const none = await get(
      operator,
      `/platform/billing/payments?agencyId=${other.id}`,
    ).expect(200);
    expect(none.body.total).toBe(0);
    const own = await get(
      boss,
      '/subscription-billing/payments?q=COVREF',
    ).expect(200);
    expect(own.body.total).toBe(1);

    expect(
      (await get(operator, `/platform/billing/invoices/${randomUUID()}`))
        .status,
    ).toBe(404);
    expect(
      (await get(operator, `/platform/billing/invoices/${randomUUID()}/pdf`))
        .status,
    ).toBe(404);
    expect(
      (await get(boss, `/subscription-billing/invoices/${b.id}`)).status,
    ).toBe(404);
  });

  it('records against void invoices and unknown payments are refused, a voided invoice prints VOID with no SAC or seller PAN', async () => {
    const { agency } = await newAgency('Coverage Void');
    const inv = (await issue(agency.id)).body.invoice as { id: string };
    const bad = await send(
      'post',
      operator,
      `/platform/billing/invoices/${inv.id}/void`,
      { reason: '   ' },
    );
    expect(bad.status).toBe(400);
    await send('post', operator, `/platform/billing/invoices/${inv.id}/void`, {
      reason: 'Billed twice.',
    }).expect(200);
    const again = await send(
      'post',
      operator,
      `/platform/billing/invoices/${inv.id}/void`,
      { reason: 'Again.' },
    );
    expect(again.status).toBe(409);
    const pay = await send(
      'post',
      operator,
      `/platform/billing/invoices/${inv.id}/payments`,
      { amountPaise: 100, receivedOn: today, method: 'UPI' },
    );
    expect(pay.status).toBe(409);
    expect(pay.body.message).toBe('This invoice is void.');
    expect(
      await prisma.platformPayment.count({ where: { invoiceId: inv.id } }),
    ).toBe(0);

    const reverse = await send(
      'post',
      operator,
      `/platform/billing/payments/${randomUUID()}/reverse`,
      { reason: 'Nothing.' },
    );
    expect(reverse.status).toBe(404);
    expect(reverse.body.message).toBe('This payment was not found.');
    expect(
      (
        await send(
          'post',
          operator,
          `/platform/billing/invoices/${randomUUID()}/void`,
          { reason: 'x' },
        )
      ).status,
    ).toBe(404);

    await prisma.platformInvoice.update({
      where: { id: inv.id },
      data: { sacCode: null, sellerPan: null },
    });
    const pdf = await get(operator, `/platform/billing/invoices/${inv.id}/pdf`)
      .buffer(true)
      .parse((res, cb) => {
        const chunks: Buffer[] = [];
        res.on('data', (c: Buffer) => chunks.push(c));
        res.on('end', () => cb(null, Buffer.concat(chunks)));
      })
      .expect(200);
    const body = (pdf.body as Buffer).toString('latin1');
    expect(body.startsWith('%PDF-')).toBe(true);
    expect(body).toContain('VOID');
    expect(body).toContain('Billed twice');
    expect(body).not.toContain('HSN/SAC');
  });

  it('lists agencies: a search with no match, and one agency with no subscription', async () => {
    const { agency } = await newAgency('Coverage Agencies Zed', false);
    const none = await get(
      operator,
      '/platform/billing/agencies?q=zzz-no-such-agency-zzz',
    ).expect(200);
    expect(none.body).toMatchObject({ items: [], total: 0 });
    const bare = await get(
      operator,
      '/platform/billing/agencies?q=Coverage Agencies Zed',
    ).expect(200);
    expect(bare.body.items).toEqual([
      expect.objectContaining({
        id: agency.id,
        planName: null,
        subscriptionStatus: null,
        pricePaise: null,
        currentPeriodEnd: null,
        currentPeriodInvoiced: false,
        outstandingPaise: 0,
      }),
    ]);
  });

  it('an agency with no invoices has a zero billing summary', async () => {
    const { boss } = await newAgency('Coverage Summary');
    const res = await get(boss, '/subscription-billing/summary').expect(200);
    expect(res.body).toEqual({
      outstandingPaise: 0,
      overduePaise: 0,
      openInvoices: 0,
      paidPaise: 0,
    });
  });

  it('tells the Owners once, never the platform’s own, and never fails when the mail breaks', async () => {
    const { agency, boss } = await newAgency('Coverage Notices');
    const invoice = (await issue(agency.id)).body
      .invoice as PlatformInvoiceResponse;
    const notices = app.get(PlatformInvoiceNoticesService);
    const mail = app.get(MailService);
    const count = () =>
      prisma.notification.count({
        where: { userId: boss.id, kind: 'PLATFORM_INVOICE_ISSUED' },
      });
    // Issuing already told the Owner once: a repeat finds the notice written and sends nothing.
    const spy0 = vi.spyOn(mail, 'send').mockResolvedValue(undefined as never);
    await notices.issued(invoice);
    expect(spy0).not.toHaveBeenCalled();
    spy0.mockRestore();
    await prisma.notification.deleteMany({
      where: { userId: boss.id, kind: 'PLATFORM_INVOICE_ISSUED' },
    });
    const before = await count();
    expect(before).toBe(0);

    // The platform's own agency is never told about its own invoice.
    await notices.issued({ ...invoice, agencyId: PLATFORM_AGENCY_ID });
    expect(await count()).toBe(before);

    // A mail that throws something that is not an Error is logged, and the notice still stands.
    const spy = vi.spyOn(mail, 'send').mockRejectedValue('relay down');
    try {
      await notices.issued(invoice);
      expect(spy).toHaveBeenCalled();
      expect(await count()).toBe(before + 1);
      spy.mockClear();
      // A second call finds the notice already written and sends nothing.
      await notices.issued(invoice);
      expect(spy).not.toHaveBeenCalled();
      expect(await count()).toBe(before + 1);
    } finally {
      spy.mockRestore();
    }

    // An overdue run with nothing overdue for this agency tells nobody of it.
    const told = await notices.overdueDue(new Date());
    expect(told.told).toBeGreaterThanOrEqual(0);
    expect(
      await prisma.notification.count({
        where: { userId: boss.id, kind: 'PLATFORM_INVOICE_OVERDUE' },
      }),
    ).toBe(0);
  });

  it('prints an empty amount in words without a line', async () => {
    const { agency } = await newAgency('Coverage Pdf');
    const inv = (await issue(agency.id)).body.invoice as { id: string };
    await send('post', operator, `/platform/billing/invoices/${inv.id}/void`, {
      reason: 'Entered in error.',
    }).expect(200);
    await prisma.platformInvoice.update({
      where: { id: inv.id },
      data: { totalInWords: '' },
    });
    const pdf = await get(operator, `/platform/billing/invoices/${inv.id}/pdf`)
      .buffer(true)
      .parse((res, cb) => {
        const chunks: Buffer[] = [];
        res.on('data', (c: Buffer) => chunks.push(c));
        res.on('end', () => cb(null, Buffer.concat(chunks)));
      })
      .expect(200);
    const text = (pdf.body as Buffer).toString('latin1');
    expect(text.startsWith('%PDF-')).toBe(true);
    expect(text).toContain('VOID. Voided on');
  });
});
