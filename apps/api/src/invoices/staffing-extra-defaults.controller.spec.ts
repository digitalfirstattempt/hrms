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
import { ParseEnumPipe } from '@nestjs/common';
import { INVOICE_WRITE_ROLES, STAFFING_EXTRA_KINDS } from '@fa/shared';
import { StaffingExtraDefaultsController } from './staffing-extra-defaults.controller.js';
import type { StaffingExtrasService } from './staffing-extras.service.js';
import { SetExtraDefaultDto } from './dto/staffing-extra.dto.js';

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
const CLIENT = '6f1c1c52-6f0f-4a53-9d5f-2f1f3a1f0006';
const C = StaffingExtraDefaultsController;
const BASE = 'clients/:clientId/staffing-extra-defaults';

describe('StaffingExtraDefaultsController routes', () => {
  it('the list is open to Owner, Manager and Accounts', () => {
    const r = route(C, 'list');
    expect(r.method).toBe(RequestMethod.GET);
    expect(r.path).toBe(BASE);
    expect(r.roles).toEqual(['BOSS', 'MANAGER', 'ACCOUNTS']);
    expect(r.permission).toBeUndefined();
  });

  it.each([
    ['set', RequestMethod.PUT, BASE, undefined],
    ['clear', RequestMethod.DELETE, `${BASE}/:kind`, 204],
  ] as const)(
    '%s needs the invoice write roles',
    (name, method, path, status) => {
      const r = route(C, name);
      expect(r.method).toBe(method);
      expect(r.path).toBe(path);
      expect(r.status).toBe(status);
      expect(r.roles).toEqual([...INVOICE_WRITE_ROLES]);
      expect(r.roles).not.toContain('MANAGER');
    },
  );

  it('checks the client id as a UUID, the kind against the shared list, and the body class', () => {
    for (const name of ['list', 'set', 'clear']) {
      expect(pipesOf(C, name, RouteParamtypes.PARAM, 'clientId')).toContain(
        ParseUUIDPipe,
      );
    }
    const kindPipes = pipesOf(C, 'clear', RouteParamtypes.PARAM, 'kind') ?? [];
    expect(kindPipes).toHaveLength(1);
    expect(kindPipes[0]).toBeInstanceOf(ParseEnumPipe);
    expect(argType(C, 'set', 2)).toBe(SetExtraDefaultDto);
  });
});

describe('StaffingExtraDefaultsController handlers', () => {
  function build() {
    const service = {
      defaults: vi.fn().mockResolvedValue('defaults'),
      setDefault: vi.fn().mockResolvedValue('set'),
      clearDefault: vi.fn().mockResolvedValue('ignored'),
    };
    const controller = new StaffingExtraDefaultsController(
      service as unknown as StaffingExtrasService,
    );
    return { service, controller };
  }

  it('passes the caller, client and input to the service and returns its result', async () => {
    const { service, controller } = build();
    const body = { kind: 'OVERTIME' } as unknown as SetExtraDefaultDto;
    expect(await controller.list(USER, CLIENT)).toBe('defaults');
    expect(await controller.set(USER, CLIENT, body)).toBe('set');
    expect(service.defaults).toHaveBeenCalledWith(USER, CLIENT);
    expect(service.setDefault).toHaveBeenCalledWith(USER, CLIENT, body);
  });

  it('clear answers nothing, whatever the service returns', async () => {
    const { service, controller } = build();
    const kind = STAFFING_EXTRA_KINDS[0];
    expect(await controller.clear(USER, CLIENT, kind)).toBeUndefined();
    expect(service.clearDefault).toHaveBeenCalledWith(USER, CLIENT, kind);
  });

  it('lets a service error through unchanged', async () => {
    const { service, controller } = build();
    service.clearDefault.mockRejectedValue(new Error('not found'));
    await expect(controller.clear(USER, CLIENT, 'OVERTIME')).rejects.toThrow(
      'not found',
    );
  });
});
