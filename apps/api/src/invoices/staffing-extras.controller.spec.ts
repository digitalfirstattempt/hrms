import { RequestMethod, ParseUUIDPipe } from '@nestjs/common';
import {
  HTTP_CODE_METADATA,
  METHOD_METADATA,
  PATH_METADATA,
  ROUTE_ARGS_METADATA,
} from '@nestjs/common/constants';
import { RouteParamtypes } from '@nestjs/common/enums/route-paramtypes.enum';
import { describe, expect, it, vi } from 'vitest';
import { rolesWithNoOverride } from '../permissions/route-roles.helper-spec.js';
import { PERMISSION_KEY } from '../permissions/require-permission.decorator.js';
import type { SessionUser } from '../auth/dto/session-user.response.js';
import { INVOICE_WRITE_ROLES } from '@fa/shared';
import { StaffingExtrasController } from './staffing-extras.controller.js';
import type { StaffingExtrasService } from './staffing-extras.service.js';
import { PaginationQuery } from '../common/pagination.query.js';
import {
  ApproveStaffingExtraDto,
  CancelStaffingExtraDto,
  ListStaffingExtrasQuery,
  RecordStaffingExtraDto,
} from './dto/staffing-extra.dto.js';

type Handler = (...args: never[]) => unknown;
type Ctor = { prototype: object } & (abstract new (...args: never[]) => object);

/** What a route declares: verb, full path, HTTP code, and the roles or permission that guard it. */
function route(controller: Ctor, name: string) {
  const handler = (controller.prototype as Record<string, Handler>)[name];
  const roles = rolesWithNoOverride(controller, handler);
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
    roles,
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
const CLIENT = '6f1c1c52-6f0f-4a53-9d5f-2f1f3a1f0004';
const ID = '6f1c1c52-6f0f-4a53-9d5f-2f1f3a1f0005';
const C = StaffingExtrasController;
const BASE = 'clients/:clientId/staffing-extras';

describe('StaffingExtrasController routes', () => {
  it.each([
    ['list', RequestMethod.GET, BASE],
    ['changes', RequestMethod.GET, `${BASE}/changes`],
  ] as const)(
    '%s is open to Owner, Manager and Accounts',
    (name, method, path) => {
      const r = route(C, name);
      expect(r.method).toBe(method);
      expect(r.path).toBe(path);
      expect(r.status).toBeUndefined();
      expect(r.roles).toEqual(['BOSS', 'MANAGER', 'ACCOUNTS']);
      expect(r.permission).toMatchObject({
        module: 'staffing_extras',
        action: 'view',
      });
    },
  );

  it.each([
    ['record', BASE, undefined],
    ['approve', `${BASE}/:id/approve`, 200],
    ['cancel', `${BASE}/:id/cancel`, 200],
  ] as const)('%s needs the invoice write roles', (name, path, status) => {
    const r = route(C, name);
    expect(r.method).toBe(RequestMethod.POST);
    expect(r.path).toBe(path);
    expect(r.status).toBe(status);
    expect(r.roles).toEqual([...INVOICE_WRITE_ROLES]);
    expect(r.roles).not.toContain('MANAGER');
  });

  it('checks the client id on every route and the extra id on approve and cancel as UUIDs', () => {
    for (const name of ['list', 'changes', 'record', 'approve', 'cancel']) {
      expect(pipesOf(C, name, RouteParamtypes.PARAM, 'clientId')).toContain(
        ParseUUIDPipe,
      );
    }
    for (const name of ['approve', 'cancel']) {
      expect(pipesOf(C, name, RouteParamtypes.PARAM, 'id')).toContain(
        ParseUUIDPipe,
      );
    }
  });

  it('validates the queries and bodies with their classes', () => {
    expect(argType(C, 'list', 2)).toBe(ListStaffingExtrasQuery);
    expect(argType(C, 'changes', 2)).toBe(PaginationQuery);
    expect(argType(C, 'record', 2)).toBe(RecordStaffingExtraDto);
    expect(argType(C, 'approve', 3)).toBe(ApproveStaffingExtraDto);
    expect(argType(C, 'cancel', 3)).toBe(CancelStaffingExtraDto);
  });
});

describe('StaffingExtrasController handlers', () => {
  function build() {
    const service = {
      list: vi.fn().mockResolvedValue('page'),
      changes: vi.fn().mockResolvedValue('changes'),
      record: vi.fn().mockResolvedValue('recorded'),
      approve: vi.fn().mockResolvedValue('approved'),
      cancel: vi.fn().mockResolvedValue('cancelled'),
    };
    const controller = new StaffingExtrasController(
      service as unknown as StaffingExtrasService,
    );
    return { service, controller };
  }

  it('passes the caller, client and input to the service and returns its result', async () => {
    const { service, controller } = build();
    const query = { page: 1, pageSize: 20 } as ListStaffingExtrasQuery;
    const paging = { page: 1, pageSize: 20 } as PaginationQuery;
    const record = { kind: 'OVERTIME' } as unknown as RecordStaffingExtraDto;
    const approve = {} as ApproveStaffingExtraDto;
    expect(await controller.list(USER, CLIENT, query)).toBe('page');
    expect(await controller.changes(USER, CLIENT, paging)).toBe('changes');
    expect(await controller.record(USER, CLIENT, record)).toBe('recorded');
    expect(await controller.approve(USER, CLIENT, ID, approve)).toBe(
      'approved',
    );
    expect(
      await controller.cancel(USER, CLIENT, ID, { reason: 'Wrong month.' }),
    ).toBe('cancelled');
    expect(service.list).toHaveBeenCalledWith(USER, CLIENT, query);
    expect(service.changes).toHaveBeenCalledWith(USER, CLIENT, paging);
    expect(service.record).toHaveBeenCalledWith(USER, CLIENT, record);
    expect(service.approve).toHaveBeenCalledWith(USER, CLIENT, ID, approve);
    expect(service.cancel).toHaveBeenCalledWith(
      USER,
      CLIENT,
      ID,
      'Wrong month.',
    );
  });

  it('lets a service error through unchanged', async () => {
    const { service, controller } = build();
    service.approve.mockRejectedValue(new Error('already billed'));
    await expect(
      controller.approve(USER, CLIENT, ID, {} as ApproveStaffingExtraDto),
    ).rejects.toThrow('already billed');
  });
});
