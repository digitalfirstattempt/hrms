import { RequestMethod, ParseUUIDPipe } from '@nestjs/common';
import {
  HTTP_CODE_METADATA,
  METHOD_METADATA,
  PATH_METADATA,
  ROUTE_ARGS_METADATA,
} from '@nestjs/common/constants';
import { RouteParamtypes } from '@nestjs/common/enums/route-paramtypes.enum';
import { describe, expect, it, vi } from 'vitest';
import { ROLES_KEY } from '../auth/roles.decorator.js';
import { PERMISSION_KEY } from '../permissions/require-permission.decorator.js';
import type { SessionUser } from '../auth/dto/session-user.response.js';
import { StreamableFile } from '@nestjs/common';
import { attachmentDisposition } from '../common/content-disposition.js';
import { invoicePdf } from './invoice-pdf.js';
import { InvoicesController } from './invoices.controller.js';
import type { InvoicesService } from './invoices.service.js';
import type { WebhookDeliveryService } from '../integrations/webhook-delivery.service.js';
import type { AgencyBrandingService } from '../agency-branding/agency-branding.service.js';
import { AccountingExportQuery } from './dto/accounting-export.query.js';
import { CheckEligibilityDto } from './dto/check-eligibility.dto.js';
import { CreateInvoiceDto } from './dto/create-invoice.dto.js';
import { ListBillableJoiningsQuery } from './dto/list-billable-joinings.query.js';
import { ListBillingDueQuery } from './dto/list-billing-due.query.js';
import { ListInvoicesQuery } from './dto/list-invoices.query.js';
import { ListReceivablesAgingQuery } from './dto/list-receivables-aging.query.js';
import { ServiceTypeReportQuery } from './dto/service-type-report.query.js';
import { VoidInvoiceDto } from './dto/void-invoice.dto.js';

vi.mock('./invoice-pdf.js', () => ({
  invoicePdf: vi.fn(() => new Uint8Array([37, 80, 68, 70, 0xe2])),
  invoiceFileName: vi.fn(() => 'Invoice INV-1.pdf'),
}));

type Handler = (...args: never[]) => unknown;
type Ctor = { prototype: object } & (abstract new (...args: never[]) => object);

/** What a route declares: verb, full path, HTTP code, and the roles or permission that guard it. */
function route(controller: Ctor, name: string) {
  const handler = (controller.prototype as Record<string, Handler>)[name];
  const roles =
    Reflect.getMetadata(ROLES_KEY, handler) ??
    Reflect.getMetadata(ROLES_KEY, controller);
  return {
    method: Reflect.getMetadata(METHOD_METADATA, handler) as RequestMethod,
    path: [
      Reflect.getMetadata(PATH_METADATA, controller),
      Reflect.getMetadata(PATH_METADATA, handler),
    ]
      .filter((part) => part && part !== '/')
      .join('/'),
    status: Reflect.getMetadata(HTTP_CODE_METADATA, handler) as
      number | undefined,
    roles: roles as readonly string[] | undefined,
    permission: Reflect.getMetadata(PERMISSION_KEY, handler) as
      { module: string; action: string; also: unknown[] } | undefined,
  };
}

/** The pipes wired on a handler argument of one kind (`param`, `body`, `query`) and name. */
function pipesOf(
  controller: Ctor,
  name: string,
  type: RouteParamtypes,
  data?: string,
): unknown[] | undefined {
  const args = Reflect.getMetadata(ROUTE_ARGS_METADATA, controller, name) as
    Record<string, { data?: string; pipes: unknown[] }> | undefined;
  return Object.entries(args ?? {}).find(
    ([key, arg]) => key.startsWith(`${type}:`) && arg.data === data,
  )?.[1].pipes;
}

/** The declared class of the handler argument at `index` (the DTO or query class). */
function argType(controller: Ctor, name: string, index: number): unknown {
  return (
    Reflect.getMetadata('design:paramtypes', controller.prototype, name) as
      unknown[] | undefined
  )?.[index];
}

const USER = { id: 'u-1', agencyId: 'a-1', role: 'ACCOUNTS' } as SessionUser;
const ID = '6f1c1c52-6f0f-4a53-9d5f-2f1f3a1f0007';
const C = InvoicesController;

describe('InvoicesController routes', () => {
  it.each([
    ['list', RequestMethod.GET, 'invoices', undefined, 'invoices', 'view'],
    [
      'billable',
      RequestMethod.GET,
      'invoices/billable-joinings',
      undefined,
      'invoices',
      'view',
    ],
    [
      'billingDue',
      RequestMethod.GET,
      'invoices/billing-due',
      undefined,
      'invoices',
      'view',
    ],
    [
      'byServiceType',
      RequestMethod.GET,
      'invoices/by-service-type',
      undefined,
      'invoices',
      'view',
    ],
    [
      'receivablesAging',
      RequestMethod.GET,
      'invoices/receivables-aging',
      undefined,
      'invoices',
      'view',
    ],
    [
      'accountingExport',
      RequestMethod.GET,
      'invoices/accounting-export',
      undefined,
      'accounting',
      'export',
    ],
    [
      'findOne',
      RequestMethod.GET,
      'invoices/:id',
      undefined,
      'invoices',
      'view',
    ],
    [
      'pdf',
      RequestMethod.GET,
      'invoices/:id/pdf',
      undefined,
      'invoices',
      'view',
    ],
    [
      'eligibility',
      RequestMethod.POST,
      'invoices/eligibility',
      200,
      'invoices',
      'create',
    ],
    ['raise', RequestMethod.POST, 'invoices', undefined, 'invoices', 'create'],
    [
      'void',
      RequestMethod.POST,
      'invoices/:id/void',
      200,
      'invoices',
      'delete',
    ],
  ] as const)(
    '%s: verb, path, status and permission',
    (name, method, path, status, module, action) => {
      const r = route(C, name);
      expect(r.method).toBe(method);
      expect(r.path).toBe(path);
      expect(r.status).toBe(status);
      expect(r.permission).toEqual({ module, action, also: [] });
      expect(r.roles).toBeUndefined();
    },
  );

  it('declares every fixed path before :id so none is read as an id', () => {
    const names = Object.getOwnPropertyNames(C.prototype);
    for (const fixed of [
      'billable',
      'billingDue',
      'byServiceType',
      'receivablesAging',
      'accountingExport',
    ]) {
      expect(names.indexOf(fixed)).toBeLessThan(names.indexOf('findOne'));
    }
  });

  it('checks the invoice id as a UUID on findOne, pdf and void', () => {
    for (const name of ['findOne', 'pdf', 'void']) {
      expect(pipesOf(C, name, RouteParamtypes.PARAM, 'id')).toContain(
        ParseUUIDPipe,
      );
    }
  });

  it('validates the queries and bodies with their classes', () => {
    expect(argType(C, 'list', 1)).toBe(ListInvoicesQuery);
    expect(argType(C, 'billable', 1)).toBe(ListBillableJoiningsQuery);
    expect(argType(C, 'billingDue', 1)).toBe(ListBillingDueQuery);
    expect(argType(C, 'byServiceType', 1)).toBe(ServiceTypeReportQuery);
    expect(argType(C, 'receivablesAging', 1)).toBe(ListReceivablesAgingQuery);
    expect(argType(C, 'accountingExport', 1)).toBe(AccountingExportQuery);
    expect(argType(C, 'eligibility', 1)).toBe(CheckEligibilityDto);
    expect(argType(C, 'raise', 1)).toBe(CreateInvoiceDto);
    expect(argType(C, 'void', 2)).toBe(VoidInvoiceDto);
  });
});

describe('InvoicesController handlers', () => {
  function build() {
    const invoices = {
      list: vi.fn().mockResolvedValue('page'),
      billable: vi.fn().mockResolvedValue('billable'),
      billingDue: vi.fn().mockResolvedValue('due'),
      serviceTypeReport: vi.fn().mockResolvedValue('report'),
      receivablesAging: vi.fn().mockResolvedValue('aging'),
      accountingExport: vi.fn(),
      findOne: vi.fn(),
      checkEligibility: vi.fn().mockResolvedValue('eligibility'),
      raise: vi.fn(),
      void: vi.fn().mockResolvedValue('voided'),
    };
    const webhooks = { emit: vi.fn().mockResolvedValue(undefined) };
    const branding = {
      invoiceBranding: vi.fn().mockResolvedValue({ logo: null }),
      agencyName: vi.fn().mockResolvedValue('Deepa Staffing'),
    };
    const controller = new InvoicesController(
      invoices as unknown as InvoicesService,
      webhooks as unknown as WebhookDeliveryService,
      branding as unknown as AgencyBrandingService,
    );
    return { invoices, webhooks, branding, controller };
  }

  it('passes the caller and input to the service and returns its result', async () => {
    const { invoices, controller } = build();
    const q = { page: 1, pageSize: 20 };
    expect(await controller.list(USER, q as ListInvoicesQuery)).toBe('page');
    expect(
      await controller.billable(USER, q as ListBillableJoiningsQuery),
    ).toBe('billable');
    expect(await controller.billingDue(USER, q as ListBillingDueQuery)).toBe(
      'due',
    );
    expect(
      await controller.byServiceType(USER, q as ServiceTypeReportQuery),
    ).toBe('report');
    expect(
      await controller.receivablesAging(USER, q as ListReceivablesAgingQuery),
    ).toBe('aging');
    const check = { clientId: 'c-1' } as CheckEligibilityDto;
    expect(await controller.eligibility(USER, check)).toBe('eligibility');
    expect(await controller.void(USER, ID, { reason: 'Wrong client.' })).toBe(
      'voided',
    );
    expect(invoices.list).toHaveBeenCalledWith(USER, q);
    expect(invoices.billable).toHaveBeenCalledWith(USER, q);
    expect(invoices.billingDue).toHaveBeenCalledWith(USER, q);
    expect(invoices.serviceTypeReport).toHaveBeenCalledWith(USER, q);
    expect(invoices.receivablesAging).toHaveBeenCalledWith(USER, q);
    expect(invoices.checkEligibility).toHaveBeenCalledWith(USER, check);
    expect(invoices.void).toHaveBeenCalledWith(USER, ID, 'Wrong client.');
  });

  it('findOne returns the service result', async () => {
    const { invoices, controller } = build();
    invoices.findOne.mockResolvedValue({ id: ID });
    expect(await controller.findOne(USER, ID)).toEqual({ id: ID });
    expect(invoices.findOne).toHaveBeenCalledWith(USER, ID);
  });

  it('raises the invoice, then emits invoice.issued for the caller agency', async () => {
    const { invoices, webhooks, controller } = build();
    invoices.raise.mockResolvedValue({ id: ID, client: { id: 'c-1' } });
    const body = { clientId: 'c-1' } as CreateInvoiceDto;
    expect(await controller.raise(USER, body)).toEqual({
      id: ID,
      client: { id: 'c-1' },
    });
    expect(invoices.raise).toHaveBeenCalledWith(USER, body);
    expect(webhooks.emit).toHaveBeenCalledWith(
      'invoice.issued',
      { invoiceId: ID, clientId: 'c-1' },
      'a-1',
    );
  });

  it('emits no webhook when raising fails', async () => {
    const { invoices, webhooks, controller } = build();
    invoices.raise.mockRejectedValue(new Error('not eligible'));
    await expect(
      controller.raise(USER, {} as CreateInvoiceDto),
    ).rejects.toThrow('not eligible');
    expect(webhooks.emit).not.toHaveBeenCalled();
  });

  it('answers the accounting export as a CSV attachment sized in UTF-8 bytes', async () => {
    const { invoices, controller } = build();
    const csv = 'Voucher,Party\r\n1,Dépa ₹\r\n';
    invoices.accountingExport.mockResolvedValue({
      fileName: 'sales-2026-11.csv',
      csv,
    });
    const query = { from: '2026-11-01' } as unknown as AccountingExportQuery;
    const file = await controller.accountingExport(USER, query);
    expect(file).toBeInstanceOf(StreamableFile);
    expect(file.getHeaders()).toEqual({
      type: 'text/csv; charset=utf-8',
      length: Buffer.byteLength(csv, 'utf8'),
      disposition: attachmentDisposition('sales-2026-11.csv'),
    });
    expect(invoices.accountingExport).toHaveBeenCalledWith(USER, query);
  });

  it('answers the invoice PDF as an attachment built from the scoped invoice and agency branding', async () => {
    const { invoices, branding, controller } = build();
    invoices.findOne.mockResolvedValue({ id: ID });
    const file = await controller.pdf(USER, ID);
    expect(file.getHeaders()).toEqual({
      type: 'application/pdf',
      length: 5,
      disposition: attachmentDisposition('Invoice INV-1.pdf'),
    });
    expect(invoices.findOne).toHaveBeenCalledWith(USER, ID);
    expect(branding.invoiceBranding).toHaveBeenCalledWith(USER);
    expect(branding.agencyName).toHaveBeenCalledWith(USER);
    expect(invoicePdf).toHaveBeenCalledWith({ id: ID }, 'Deepa Staffing', {
      logo: null,
    });
  });

  it('builds no PDF for an invoice out of scope', async () => {
    const { invoices, branding, controller } = build();
    invoices.findOne.mockRejectedValue(new Error('not found'));
    await expect(controller.pdf(USER, ID)).rejects.toThrow('not found');
    expect(branding.invoiceBranding).not.toHaveBeenCalled();
  });
});
