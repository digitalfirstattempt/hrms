import { describe, expect, it, vi } from 'vitest';
import type { SessionUser } from '../auth/dto/session-user.response.js';
import { handlersOf, routeOf, type RouteSpec } from '../clients/route-metadata.helper-spec.js';
import { ParseUUIDPipe } from '@nestjs/common';
import { PaginationQuery } from '../common/pagination.query.js';
import {
  IssuePlatformInvoiceDto,
  ListPlatformBillingByAgencyQuery,
  ListPlatformInvoicesForPlatformQuery,
  ListPlatformInvoicesQuery,
  RecordPlatformPaymentDto,
  ReversePlatformPaymentDto,
  UpdateBillingDetailsDto,
  UpdateSellerProfileDto,
  VoidPlatformInvoiceDto,
} from './dto/platform-billing.dto.js';
import type { PlatformBillingService } from './platform-billing.service.js';
import {
  PlatformBillingController,
  SubscriptionBillingController,
} from './platform-billing.controller.js';

const UNSCOPED = { agencyId: undefined };

const SUBSCRIPTION: RouteSpec[] = [
  {
    handler: 'summary',
    method: 'GET',
    path: 'subscription-billing/summary',
    roles: ['BOSS'],
    args: ['user'],
    service: 'summary',
    serviceArgs: () => [undefined],
  },
  {
    handler: 'details',
    method: 'GET',
    path: 'subscription-billing/details',
    roles: ['BOSS'],
    args: ['user'],
    service: 'details',
    serviceArgs: () => [undefined],
  },
  {
    handler: 'updateDetails',
    method: 'PUT',
    path: 'subscription-billing/details',
    roles: ['BOSS'],
    args: ['user', { body: UpdateBillingDetailsDto }],
    service: 'updateDetails',
    serviceArgs: (a) => [undefined, 'caller', a[1]],
  },
  {
    handler: 'invoices',
    method: 'GET',
    path: 'subscription-billing/invoices',
    roles: ['BOSS'],
    args: ['user', { query: ListPlatformInvoicesQuery }],
    service: 'listInvoices',
    serviceArgs: (a) => [UNSCOPED, a[1]],
  },
  {
    handler: 'invoice',
    method: 'GET',
    path: 'subscription-billing/invoices/:id',
    roles: ['BOSS'],
    args: ['user', { param: 'id' }],
    service: 'getInvoice',
    serviceArgs: (a) => [UNSCOPED, a[1]],
  },
  {
    handler: 'pdf',
    method: 'GET',
    path: 'subscription-billing/invoices/:id/pdf',
    roles: ['BOSS'],
    args: ['user', { param: 'id' }],
    service: 'getInvoice',
  },
  {
    handler: 'payments',
    method: 'GET',
    path: 'subscription-billing/payments',
    roles: ['BOSS'],
    args: ['user', { query: PaginationQuery }],
    service: 'listPayments',
    serviceArgs: (a) => [UNSCOPED, a[1]],
  },
  {
    handler: 'transactions',
    method: 'GET',
    path: 'subscription-billing/transactions',
    roles: ['BOSS'],
    args: ['user', { query: PaginationQuery }],
    service: 'listTransactions',
    serviceArgs: (a) => [UNSCOPED, a[1]],
  },
  {
    handler: 'creditNotes',
    method: 'GET',
    path: 'subscription-billing/credit-notes',
    roles: ['BOSS'],
    args: ['user', { query: PaginationQuery }],
    service: 'listCreditNotes',
    serviceArgs: (a) => [UNSCOPED, a[1]],
  },
];

const PLATFORM: RouteSpec[] = [
  {
    handler: 'seller',
    method: 'GET',
    path: 'platform/billing/seller',
    roles: ['BOSS'],
    args: ['user'],
    service: 'sellerProfile',
  },
  {
    handler: 'updateSeller',
    method: 'PUT',
    path: 'platform/billing/seller',
    roles: ['BOSS'],
    args: ['user', { body: UpdateSellerProfileDto }],
    service: 'updateSellerProfile',
  },
  {
    handler: 'agencies',
    method: 'GET',
    path: 'platform/billing/agencies',
    roles: ['BOSS'],
    args: ['user', { query: PaginationQuery }],
    service: 'agencies',
  },
  {
    handler: 'invoices',
    method: 'GET',
    path: 'platform/billing/invoices',
    roles: ['BOSS'],
    args: ['user', { query: ListPlatformInvoicesForPlatformQuery }],
    service: 'listAllInvoices',
  },
  {
    handler: 'issue',
    method: 'POST',
    path: 'platform/billing/invoices',
    code: 200,
    roles: ['BOSS'],
    args: ['user', { body: IssuePlatformInvoiceDto }],
    service: 'issue',
    serviceArgs: (a) => [a[0], undefined],
  },
  {
    handler: 'invoice',
    method: 'GET',
    path: 'platform/billing/invoices/:id',
    roles: ['BOSS'],
    args: ['user', { param: 'id' }],
    service: 'getAnyInvoice',
  },
  {
    handler: 'pdf',
    method: 'GET',
    path: 'platform/billing/invoices/:id/pdf',
    roles: ['BOSS'],
    args: ['user', { param: 'id' }],
    service: 'getAnyInvoice',
  },
  {
    handler: 'voidInvoice',
    method: 'POST',
    path: 'platform/billing/invoices/:id/void',
    code: 200,
    roles: ['BOSS'],
    args: ['user', { param: 'id' }, { body: VoidPlatformInvoiceDto }],
    service: 'voidInvoice',
    serviceArgs: (a) => [a[0], a[1], undefined],
  },
  {
    handler: 'recordPayment',
    method: 'POST',
    path: 'platform/billing/invoices/:id/payments',
    roles: ['BOSS'],
    args: ['user', { param: 'id' }, { body: RecordPlatformPaymentDto }],
    service: 'recordPayment',
  },
  {
    handler: 'payments',
    method: 'GET',
    path: 'platform/billing/payments',
    roles: ['BOSS'],
    args: ['user', { query: ListPlatformBillingByAgencyQuery }],
    service: 'listAllPayments',
  },
  {
    handler: 'reversePayment',
    method: 'POST',
    path: 'platform/billing/payments/:id/reverse',
    code: 200,
    roles: ['BOSS'],
    args: ['user', { param: 'id' }, { body: ReversePlatformPaymentDto }],
    service: 'reversePayment',
    serviceArgs: (a) => [a[0], a[1], undefined],
  },
  {
    handler: 'transactions',
    method: 'GET',
    path: 'platform/billing/transactions',
    roles: ['BOSS'],
    args: ['user', { query: ListPlatformBillingByAgencyQuery }],
    service: 'listAllTransactions',
  },
  {
    handler: 'creditNotes',
    method: 'GET',
    path: 'platform/billing/credit-notes',
    roles: ['BOSS'],
    args: ['user', { query: ListPlatformBillingByAgencyQuery }],
    service: 'listAllCreditNotes',
  },
];

/** Static wiring of every route; the service call is asserted below (the pdf routes return a file, not the service result). */
function checkWiring(controller: Parameters<typeof routeOf>[0], table: RouteSpec[]): void {
  describe(`${controller.name} wiring`, () => {
    it('lists every handler, so a new route needs a row here', () => {
      expect(handlersOf(controller).sort()).toEqual(table.map((r) => r.handler).sort());
    });
    for (const row of table) {
      it(`${row.method} /${row.path} (${row.handler}) has its verb, path, status, roles and args`, () => {
        const info = routeOf(controller, row.handler);
        expect(info.method).toBe(row.method);
        expect(info.path).toBe(row.path);
        expect(info.httpCode).toBe(row.code);
        expect(info.roles).toEqual([...(row.roles ?? [])]);
        expect(info.permission).toBeUndefined();
        expect(info.args).toHaveLength(row.args.length);
        row.args.forEach((spec, i) => {
          const arg = info.args[i];
          if (spec === 'user') expect(arg?.kind).toBe('custom');
          else if ('param' in spec) {
            expect(arg?.kind).toBe('param');
            expect(arg?.data).toBe(spec.param);
            expect(arg?.pipes).toContain(ParseUUIDPipe);
          } else if ('body' in spec) {
            expect(arg?.kind).toBe('body');
            expect(arg?.type).toBe(spec.body);
          } else {
            expect(arg?.kind).toBe('query');
            expect(arg?.type).toBe(spec.query);
          }
        });
      });
    }
  });
}

checkWiring(SubscriptionBillingController, SUBSCRIPTION);
checkWiring(PlatformBillingController, PLATFORM);

describe('billing handlers call the service and return its result', () => {
  const values = (row: RouteSpec) =>
    row.args.map((spec, i) =>
      spec === 'user' ? { id: 'caller' } : 'param' in spec ? `id-${i}` : { v: i },
    );
  for (const [controller, table] of [
    [SubscriptionBillingController, SUBSCRIPTION],
    [PlatformBillingController, PLATFORM],
  ] as const) {
    for (const row of table.filter((r) => r.handler !== 'pdf')) {
      it(`${controller.name}.${row.handler}`, async () => {
        const result = { sentinel: row.handler };
        const service = { [row.service]: vi.fn().mockResolvedValue(result) };
        const ctrl = new (controller as unknown as new (s: unknown) => Record<string, (...a: unknown[]) => unknown>)(service);
        const args = values(row);
        const out = await (ctrl[row.handler] as (...a: unknown[]) => unknown)(...args);
        expect(out).toBe(result);
        expect(service[row.service]).toHaveBeenCalledTimes(1);
        expect(service[row.service]).toHaveBeenCalledWith(
          ...(row.serviceArgs ? row.serviceArgs(args) : args),
        );
      });
    }
  }
});

function build(service: Record<string, unknown>) {
  return {
    sub: new SubscriptionBillingController(service as unknown as PlatformBillingService),
    platform: new PlatformBillingController(service as unknown as PlatformBillingService),
  };
}

const USER = { id: 'u-1', agencyId: 'agency-1' } as SessionUser;
const ID = '0b0f5c52-1d2e-4f3a-9b1c-1a2b3c4d5e6f';

describe('SubscriptionBillingController agency scope', () => {
  it('always uses the session agency, for reads and the details write', async () => {
    const svc = {
      summary: vi.fn().mockResolvedValue('s'),
      details: vi.fn().mockResolvedValue('d'),
      updateDetails: vi.fn().mockResolvedValue('u'),
      listInvoices: vi.fn().mockResolvedValue('i'),
      getInvoice: vi.fn().mockResolvedValue('g'),
    };
    const { sub } = build(svc);
    const body = { gstin: 'x' } as unknown as UpdateBillingDetailsDto;
    const query = {} as ListPlatformInvoicesQuery;
    await sub.summary(USER);
    await sub.details(USER);
    await sub.updateDetails(USER, body);
    await sub.invoices(USER, query);
    await sub.invoice(USER, ID);
    expect(svc.summary).toHaveBeenCalledWith('agency-1');
    expect(svc.details).toHaveBeenCalledWith('agency-1');
    expect(svc.updateDetails).toHaveBeenCalledWith('agency-1', 'u-1', body);
    expect(svc.listInvoices).toHaveBeenCalledWith({ agencyId: 'agency-1' }, query);
    expect(svc.getInvoice).toHaveBeenCalledWith({ agencyId: 'agency-1' }, ID);
  });

  it('the pdf is an attachment built from the agency-scoped invoice', async () => {
    const getInvoice = vi.fn().mockRejectedValue(new Error('not yours'));
    const { sub } = build({ getInvoice });
    await expect(sub.pdf(USER, ID)).rejects.toThrow('not yours');
    expect(getInvoice).toHaveBeenCalledWith({ agencyId: 'agency-1' }, ID);
  });
});

describe('PlatformBillingController bodies', () => {
  it('passes the agency id, the void reason and the reverse reason from the body', async () => {
    const svc = {
      issue: vi.fn().mockResolvedValue('i'),
      voidInvoice: vi.fn().mockResolvedValue('v'),
      reversePayment: vi.fn().mockResolvedValue('r'),
    };
    const { platform } = build(svc);
    await platform.issue(USER, { agencyId: 'a-9' } as IssuePlatformInvoiceDto);
    await platform.voidInvoice(USER, ID, { reason: 'dup' } as VoidPlatformInvoiceDto);
    await platform.reversePayment(USER, ID, {
      reason: 'bounced',
    } as ReversePlatformPaymentDto);
    expect(svc.issue).toHaveBeenCalledWith(USER, 'a-9');
    expect(svc.voidInvoice).toHaveBeenCalledWith(USER, ID, 'dup');
    expect(svc.reversePayment).toHaveBeenCalledWith(USER, ID, 'bounced');
  });

  it('the pdf route fetches any invoice as the caller and propagates a refusal', async () => {
    const getAnyInvoice = vi.fn().mockRejectedValue(new Error('not operator'));
    const { platform } = build({ getAnyInvoice });
    await expect(platform.pdf(USER, ID)).rejects.toThrow('not operator');
    expect(getAnyInvoice).toHaveBeenCalledWith(USER, ID);
  });
});
