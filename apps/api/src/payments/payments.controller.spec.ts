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
import { PaymentsController } from './payments.controller.js';
import type { PaymentsService } from './payments.service.js';
import { ListPaymentsQuery } from './dto/list-payments.query.js';
import { RecordPaymentDto } from './dto/record-payment.dto.js';
import { ReversePaymentDto } from './dto/reverse-payment.dto.js';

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
const ID = '6f1c1c52-6f0f-4a53-9d5f-2f1f3a1f0001';
const C = PaymentsController;

describe('PaymentsController routes', () => {
  const table = [
    ['list', RequestMethod.GET, 'payments', undefined, 'view'],
    ['overview', RequestMethod.GET, 'payments/overview', undefined, 'view'],
    ['findOne', RequestMethod.GET, 'payments/:id', undefined, 'view'],
    ['record', RequestMethod.POST, 'payments', undefined, 'create'],
    ['reverse', RequestMethod.POST, 'payments/:id/reverse', 200, 'delete'],
  ] as const;

  it.each(table)(
    '%s: verb, path, status and permission',
    (name, method, path, status, action) => {
      const r = route(C, name);
      expect(r.method).toBe(method);
      expect(r.path).toBe(path);
      expect(r.status).toBe(status);
      expect(r.permission).toEqual({ module: 'payments', action, also: [] });
      expect(r.roles).toBeUndefined();
    },
  );

  it('declares overview before :id so it is never read as an id', () => {
    const names = Object.getOwnPropertyNames(C.prototype);
    expect(names.indexOf('overview')).toBeLessThan(names.indexOf('findOne'));
  });

  it('checks the payment id as a UUID on read and reverse only', () => {
    expect(pipesOf(C, 'findOne', RouteParamtypes.PARAM, 'id')).toContain(
      ParseUUIDPipe,
    );
    expect(pipesOf(C, 'reverse', RouteParamtypes.PARAM, 'id')).toContain(
      ParseUUIDPipe,
    );
  });

  it('validates the query and bodies with their classes', () => {
    expect(argType(C, 'list', 1)).toBe(ListPaymentsQuery);
    expect(argType(C, 'record', 1)).toBe(RecordPaymentDto);
    expect(argType(C, 'reverse', 2)).toBe(ReversePaymentDto);
  });
});

describe('PaymentsController handlers', () => {
  function build() {
    const service = {
      list: vi.fn().mockResolvedValue('page'),
      overview: vi.fn().mockResolvedValue('overview'),
      findOne: vi.fn().mockResolvedValue('one'),
      record: vi.fn().mockResolvedValue('recorded'),
      reverse: vi.fn().mockResolvedValue('reversed'),
    };
    const controller = new PaymentsController(
      service as unknown as PaymentsService,
    );
    return { service, controller };
  }

  it('passes the caller and input to the service and returns its result', async () => {
    const { service, controller } = build();
    const query = { page: 1, pageSize: 20 } as ListPaymentsQuery;
    const body = { invoiceId: ID } as RecordPaymentDto;
    expect(await controller.list(USER, query)).toBe('page');
    expect(await controller.overview(USER)).toBe('overview');
    expect(await controller.findOne(USER, ID)).toBe('one');
    expect(await controller.record(USER, body)).toBe('recorded');
    expect(
      await controller.reverse(USER, ID, { reason: 'Cheque bounced.' }),
    ).toBe('reversed');
    expect(service.list).toHaveBeenCalledWith(USER, query);
    expect(service.overview).toHaveBeenCalledWith(USER);
    expect(service.findOne).toHaveBeenCalledWith(USER, ID);
    expect(service.record).toHaveBeenCalledWith(USER, body);
    expect(service.reverse).toHaveBeenCalledWith(USER, ID, 'Cheque bounced.');
  });

  it('lets a service error through unchanged', async () => {
    const { service, controller } = build();
    service.findOne.mockRejectedValue(new Error('not found'));
    await expect(controller.findOne(USER, ID)).rejects.toThrow('not found');
  });
});
