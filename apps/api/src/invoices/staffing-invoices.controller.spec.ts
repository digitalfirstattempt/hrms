import { RequestMethod } from '@nestjs/common';
import {
  HTTP_CODE_METADATA,
  METHOD_METADATA,
  PATH_METADATA,
} from '@nestjs/common/constants';
import { describe, expect, it, vi } from 'vitest';
import { ROLES_KEY } from '../auth/roles.decorator.js';
import { PERMISSION_KEY } from '../permissions/require-permission.decorator.js';
import type { SessionUser } from '../auth/dto/session-user.response.js';
import { INVOICE_WRITE_ROLES } from '@fa/shared';
import { StaffingInvoicesController } from './staffing-invoices.controller.js';
import type { StaffingInvoicesService } from './staffing-invoices.service.js';
import type { StaffingBulkService } from './staffing-bulk.service.js';
import type { WebhookDeliveryService } from '../integrations/webhook-delivery.service.js';
import {
  StaffingInvoiceDto,
  StaffingSitesQuery,
} from './dto/staffing-invoice.dto.js';
import {
  StaffingBulkQuery,
  StaffingBulkRaiseDto,
} from './dto/staffing-bulk.dto.js';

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

/** The declared class of the handler argument at `index` (the DTO or query class). */
function argType(controller: Ctor, name: string, index: number): unknown {
  return (
    Reflect.getMetadata('design:paramtypes', controller.prototype, name) as
      unknown[] | undefined
  )?.[index];
}

const USER = { id: 'u-1', agencyId: 'a-1', role: 'ACCOUNTS' } as SessionUser;
const C = StaffingInvoicesController;

describe('StaffingInvoicesController routes', () => {
  it.each([
    ['sites', RequestMethod.GET, 'invoices/staffing/sites', undefined],
    ['bulkPreview', RequestMethod.GET, 'invoices/staffing/bulk', undefined],
    ['bulkRaise', RequestMethod.POST, 'invoices/staffing/bulk', 200],
    ['preview', RequestMethod.POST, 'invoices/staffing/preview', 200],
    ['raise', RequestMethod.POST, 'invoices/staffing', undefined],
  ] as const)(
    '%s: verb, path, status and roles',
    (name, method, path, status) => {
      const r = route(C, name);
      expect(r.method).toBe(method);
      expect(r.path).toBe(path);
      expect(r.status).toBe(status);
      expect(r.roles).toEqual([...INVOICE_WRITE_ROLES]);
      expect(r.permission).toBeUndefined();
    },
  );

  it('validates the queries and bodies with their classes', () => {
    expect(argType(C, 'sites', 1)).toBe(StaffingSitesQuery);
    expect(argType(C, 'bulkPreview', 1)).toBe(StaffingBulkQuery);
    expect(argType(C, 'bulkRaise', 1)).toBe(StaffingBulkRaiseDto);
    expect(argType(C, 'preview', 1)).toBe(StaffingInvoiceDto);
    expect(argType(C, 'raise', 1)).toBe(StaffingInvoiceDto);
  });
});

describe('StaffingInvoicesController handlers', () => {
  function build() {
    const staffing = {
      sites: vi.fn().mockResolvedValue('sites'),
      preview: vi.fn().mockResolvedValue('preview'),
      raise: vi.fn(),
    };
    const bulk = {
      preview: vi.fn().mockResolvedValue('bulkPage'),
      raise: vi.fn().mockResolvedValue('bulkRaised'),
    };
    const webhooks = { emit: vi.fn().mockResolvedValue(undefined) };
    const controller = new StaffingInvoicesController(
      staffing as unknown as StaffingInvoicesService,
      bulk as unknown as StaffingBulkService,
      webhooks as unknown as WebhookDeliveryService,
    );
    return { staffing, bulk, webhooks, controller };
  }

  it('passes the caller and input to the services and returns their result', async () => {
    const { staffing, bulk, controller } = build();
    const sitesQuery = {
      clientId: 'c-1',
      month: '2026-11',
    } as StaffingSitesQuery;
    const bulkQuery = { month: '2026-11' } as StaffingBulkQuery;
    const body = { clientId: 'c-1', month: '2026-11' } as StaffingInvoiceDto;
    expect(await controller.sites(USER, sitesQuery)).toBe('sites');
    expect(await controller.bulkPreview(USER, bulkQuery)).toBe('bulkPage');
    expect(await controller.preview(USER, body)).toBe('preview');
    expect(staffing.sites).toHaveBeenCalledWith(USER, sitesQuery);
    expect(bulk.preview).toHaveBeenCalledWith(USER, bulkQuery);
    expect(staffing.preview).toHaveBeenCalledWith(USER, body);
  });

  it('raises one invoice, then emits invoice.issued for the caller agency', async () => {
    const { staffing, webhooks, controller } = build();
    staffing.raise.mockResolvedValue({ id: 'inv-1', client: { id: 'c-1' } });
    const body = { clientId: 'c-1', month: '2026-11' } as StaffingInvoiceDto;
    const raised = await controller.raise(USER, body);
    expect(raised).toEqual({ id: 'inv-1', client: { id: 'c-1' } });
    expect(staffing.raise).toHaveBeenCalledWith(USER, body);
    expect(webhooks.emit).toHaveBeenCalledWith(
      'invoice.issued',
      { invoiceId: 'inv-1', clientId: 'c-1' },
      'a-1',
    );
  });

  it('emits no webhook when the raise fails', async () => {
    const { staffing, webhooks, controller } = build();
    staffing.raise.mockRejectedValue(new Error('already invoiced'));
    await expect(
      controller.raise(USER, {} as StaffingInvoiceDto),
    ).rejects.toThrow('already invoiced');
    expect(webhooks.emit).not.toHaveBeenCalled();
  });

  it('bulk raise hands the service a callback that emits invoice.issued per invoice', async () => {
    const { bulk, webhooks, controller } = build();
    const body = { month: '2026-11' } as StaffingBulkRaiseDto;
    expect(await controller.bulkRaise(USER, body)).toBe('bulkRaised');
    expect(bulk.raise).toHaveBeenCalledWith(USER, body, expect.any(Function));
    const onRaised = bulk.raise.mock.calls[0][2] as (r: {
      invoiceId: string;
      clientId: string;
    }) => unknown;
    await onRaised({ invoiceId: 'inv-2', clientId: 'c-2' });
    expect(webhooks.emit).toHaveBeenCalledWith(
      'invoice.issued',
      { invoiceId: 'inv-2', clientId: 'c-2' },
      'a-1',
    );
  });
});
