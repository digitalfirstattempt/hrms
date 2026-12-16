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
import { INVOICE_WRITE_ROLES } from '@fa/shared';
import { InvoiceEmailsController } from './invoice-emails.controller.js';
import type { InvoiceEmailsService } from './invoice-emails.service.js';
import { ListInvoiceEmailsQuery } from './dto/list-invoice-emails.query.js';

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
const ID = '6f1c1c52-6f0f-4a53-9d5f-2f1f3a1f0003';
const C = InvoiceEmailsController;

describe('InvoiceEmailsController routes', () => {
  it.each([
    ['list', RequestMethod.GET, 'invoices/:id/emails', undefined],
    ['send', RequestMethod.POST, 'invoices/:id/email', 200],
    ['remind', RequestMethod.POST, 'invoices/:id/remind', 200],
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

  it('checks the invoice id as a UUID and the list query with its class', () => {
    for (const name of ['list', 'send', 'remind']) {
      expect(pipesOf(C, name, RouteParamtypes.PARAM, 'id')).toContain(
        ParseUUIDPipe,
      );
    }
    expect(argType(C, 'list', 2)).toBe(ListInvoiceEmailsQuery);
  });
});

describe('InvoiceEmailsController handlers', () => {
  function build() {
    const service = {
      list: vi.fn().mockResolvedValue('page'),
      send: vi.fn().mockResolvedValue('sent'),
      remind: vi.fn().mockResolvedValue('reminded'),
    };
    const controller = new InvoiceEmailsController(
      service as unknown as InvoiceEmailsService,
    );
    return { service, controller };
  }

  it('passes the caller and invoice id to the service and returns its result', async () => {
    const { service, controller } = build();
    const query = { page: 1, pageSize: 20 } as ListInvoiceEmailsQuery;
    expect(await controller.list(USER, ID, query)).toBe('page');
    expect(await controller.send(USER, ID)).toBe('sent');
    expect(await controller.remind(USER, ID)).toBe('reminded');
    expect(service.list).toHaveBeenCalledWith(USER, ID, query);
    expect(service.send).toHaveBeenCalledWith(USER, ID);
    expect(service.remind).toHaveBeenCalledWith(USER, ID);
  });

  it('lets a service error through unchanged', async () => {
    const { service, controller } = build();
    service.send.mockRejectedValue(new Error('no contact'));
    await expect(controller.send(USER, ID)).rejects.toThrow('no contact');
  });
});
