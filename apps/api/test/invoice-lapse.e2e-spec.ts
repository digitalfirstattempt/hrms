import { randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { addDays, indiaDay, toDbDate } from './../src/common/date-only.js';
import { PrismaService } from './../src/prisma/prisma.service.js';
import {
  ensureCompanySettings,
  ensurePlatformSellerProfile,
} from './company-settings-fixture.js';
import {
  type TestUser,
  bootApp,
  createDeepa,
  sessionFor,
  userIds,
  deleteAgencySubscriptions,
} from './helpers.js';

// T-1594 (T-825, T-826, D-802): an overdue platform invoice counts as a lapse in the access rules.
describe('Unpaid platform invoice moves access (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let operator: TestUser;
  let operatorCookie: string;
  const run = randomUUID().slice(0, 8);
  const agencyIds: string[] = [];
  const today = indiaDay(new Date());

  const send = (
    method: 'get' | 'post',
    cookie: string,
    path: string,
    body: object = {},
  ) =>
    request(app.getHttpServer())
      [method](`/api/v1${path}`)
      .set('Cookie', cookie)
      .set('X-Requested-With', 'fetch')
      .send(body);

  async function billedAgency(label: string) {
    const agency = await prisma.agency.create({
      data: { name: `${label} ${run}` },
    });
    agencyIds.push(agency.id);
    const boss = await createDeepa('BOSS', null, { agencyId: agency.id });
    const cookie = await sessionFor(boss);
    await send('post', cookie, '/subscription/subscribe', {
      planCode: 'STARTER',
      interval: 'MONTHLY',
    }).expect(200);
    const issued = await send(
      'post',
      operatorCookie,
      '/platform/billing/invoices',
      { agencyId: agency.id },
    ).expect(200);
    const invoice = (
      issued.body as { invoice: { id: string; totalPaise: number } }
    ).invoice;
    return { id: agency.id, cookie, invoice };
  }

  const dueOn = (invoiceId: string, day: string) =>
    prisma.platformInvoice.update({
      where: { id: invoiceId },
      data: { dueDate: toDbDate(day) },
    });

  const state = async (cookie: string) =>
    (
      (await send('get', cookie, '/subscription/access').expect(200)).body as {
        state: string;
      }
    ).state;

  beforeAll(async () => {
    ({ app, prisma } = await bootApp());
    await ensureCompanySettings(prisma);
    await ensurePlatformSellerProfile(prisma);
    operator = await createDeepa('BOSS', null, { platformAdmin: true });
    operatorCookie = await sessionFor(operator);
  });

  afterAll(async () => {
    await prisma.agencySubscription.updateMany({
      where: { agencyId: { in: agencyIds } },
      data: { status: 'CANCELLED' },
    });
    await prisma.platformTransaction.deleteMany({
      where: { agencyId: { in: agencyIds } },
    });
    await prisma.platformPayment.deleteMany({
      where: { agencyId: { in: agencyIds } },
    });
    await deleteAgencySubscriptions(prisma, agencyIds);
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await prisma.agency.deleteMany({ where: { id: { in: agencyIds } } });
    await app.close();
  });

  it('an invoice unpaid past its due date puts the agency in grace, then read only; payment clears it', async () => {
    const a = await billedAgency('Overdue');
    expect(await state(a.cookie)).toBe('FULL');

    // Due today is not overdue yet.
    await dueOn(a.invoice.id, today);
    expect(await state(a.cookie)).toBe('FULL');

    await dueOn(a.invoice.id, addDays(today, -1));
    const access = (
      await send('get', a.cookie, '/subscription/access').expect(200)
    ).body as { state: string; notice: string | null };
    expect(access).toMatchObject({ state: 'GRACE', notice: 'LAPSED' });
    const list = await send(
      'get',
      operatorCookie,
      `/platform/subscriptions?q=${encodeURIComponent(`Overdue ${run}`)}`,
    ).expect(200);
    expect(
      (list.body as { items: { access: string }[] }).items[0]?.access,
    ).toBe('GRACE');

    await dueOn(a.invoice.id, addDays(today, -10));
    expect(await state(a.cookie)).toBe('RESTRICTED');

    await send(
      'post',
      operatorCookie,
      `/platform/billing/invoices/${a.invoice.id}/payments`,
      { amountPaise: a.invoice.totalPaise, receivedOn: today, method: 'UPI' },
    ).expect(201);
    expect(await state(a.cookie)).toBe('FULL');
  });

  it('a part payment still lapses', async () => {
    const a = await billedAgency('Partial');
    await dueOn(a.invoice.id, addDays(today, -3));
    await send(
      'post',
      operatorCookie,
      `/platform/billing/invoices/${a.invoice.id}/payments`,
      { amountPaise: 100, receivedOn: today, method: 'UPI' },
    ).expect(201);
    expect(await state(a.cookie)).toBe('GRACE');
  });

  it('a void invoice no longer counts', async () => {
    const a = await billedAgency('Voided');
    await dueOn(a.invoice.id, addDays(today, -3));
    expect(await state(a.cookie)).toBe('GRACE');
    await send(
      'post',
      operatorCookie,
      `/platform/billing/invoices/${a.invoice.id}/void`,
      { reason: 'Issued in error' },
    ).expect(200);
    expect(await state(a.cookie)).toBe('FULL');
  });

  it('another agency is not affected by an overdue invoice', async () => {
    const late = await billedAgency('Late');
    const fine = await billedAgency('Fine');
    await dueOn(late.invoice.id, addDays(today, -2));
    expect(await state(late.cookie)).toBe('GRACE');
    expect(await state(fine.cookie)).toBe('FULL');
  });

  it('a reversed payment no longer counts as paid', async () => {
    const a = await billedAgency('Reversed');
    await dueOn(a.invoice.id, addDays(today, -3));
    const paid = await send(
      'post',
      operatorCookie,
      `/platform/billing/invoices/${a.invoice.id}/payments`,
      { amountPaise: a.invoice.totalPaise, receivedOn: today, method: 'UPI' },
    ).expect(201);
    expect(await state(a.cookie)).toBe('FULL');
    await send(
      'post',
      operatorCookie,
      `/platform/billing/payments/${(paid.body as { id: string }).id}/reverse`,
      { reason: 'Cheque bounced' },
    ).expect(200);
    expect(await state(a.cookie)).toBe('GRACE');
  });

  it('the oldest unpaid invoice sets the lapse start, even when a newer one is paid', async () => {
    const a = await billedAgency('Two invoices');
    const older = a.invoice;
    const second = await prisma.platformInvoice.findUniqueOrThrow({
      where: { id: older.id },
    });
    const { id: _id, code: _code, ...copy } = second;
    const extra = 9000 + Math.floor(Math.random() * 900);
    const newer = await prisma.platformInvoice.create({
      data: {
        ...copy,
        seq: extra,
        number: `SUB/26-27/${extra}`,
        periodStart: second.periodEnd,
        periodEnd: new Date(second.periodEnd.getTime() + 30 * 86_400_000),
        dueDate: toDbDate(addDays(today, -2)),
      },
    });
    await dueOn(older.id, addDays(today, -10));
    await prisma.platformPayment.create({
      data: {
        agencyId: a.id,
        invoiceId: newer.id,
        amountPaise: newer.totalPaise,
        receivedOn: toDbDate(today),
        method: 'UPI',
        recordedById: operator.id,
      },
    });
    // The newer invoice is paid; the older one, due 10 days ago, still lapses the agency past grace.
    expect(await state(a.cookie)).toBe('RESTRICTED');
  });

  it('platform reactivation of an overdue-invoice agency: restricted gets a fresh grace, grace is refused', async () => {
    const a = await billedAgency('Reactivate');
    await dueOn(a.invoice.id, addDays(today, -2));
    expect(await state(a.cookie)).toBe('GRACE');
    await send(
      'post',
      operatorCookie,
      `/platform/subscriptions/${a.id}/reactivate`,
    ).expect(409);

    await dueOn(a.invoice.id, addDays(today, -10));
    expect(await state(a.cookie)).toBe('RESTRICTED');
    await send(
      'post',
      operatorCookie,
      `/platform/subscriptions/${a.id}/reactivate`,
    ).expect(204);
    const sub = await prisma.agencySubscription.findUniqueOrThrow({
      where: { agencyId: a.id },
    });
    expect(sub.graceUntil).not.toBeNull();
    expect(sub.graceUntil!.getTime()).toBeGreaterThan(Date.now());
    expect(await state(a.cookie)).toBe('GRACE');
  });
});
