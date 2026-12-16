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
import { ReceiptsController } from './receipts.controller.js';
import type { ReceiptsService } from './receipts.service.js';
import { AllocateReceiptDto } from './dto/allocate-receipt.dto.js';
import { CreateReceiptDto } from './dto/create-receipt.dto.js';
import { ListReceiptsQuery } from './dto/list-receipts.query.js';
import { VoidReceiptDto } from './dto/void-receipt.dto.js';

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
const ID = '6f1c1c52-6f0f-4a53-9d5f-2f1f3a1f0002';
const C = ReceiptsController;
const READ = ['BOSS', 'MANAGER', 'ACCOUNTS'];

describe('ReceiptsController routes', () => {
  it.each([
    ['list', RequestMethod.GET, 'receipts', undefined],
    ['findOne', RequestMethod.GET, 'receipts/:id', undefined],
  ] as const)('%s is open to the read roles', (name, method, path, status) => {
    const r = route(C, name);
    expect(r.method).toBe(method);
    expect(r.path).toBe(path);
    expect(r.status).toBe(status);
    expect(r.roles).toEqual(READ);
    expect(r.permission).toBeUndefined();
  });

  it.each([
    ['create', RequestMethod.POST, 'receipts', undefined],
    ['allocate', RequestMethod.POST, 'receipts/:id/allocate', 200],
    ['void', RequestMethod.POST, 'receipts/:id/void', 200],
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

  it('checks the receipt id as a UUID on every route that takes one', () => {
    for (const name of ['findOne', 'allocate', 'void']) {
      expect(pipesOf(C, name, RouteParamtypes.PARAM, 'id')).toContain(
        ParseUUIDPipe,
      );
    }
  });

  it('validates the query and bodies with their classes', () => {
    expect(argType(C, 'list', 1)).toBe(ListReceiptsQuery);
    expect(argType(C, 'create', 1)).toBe(CreateReceiptDto);
    expect(argType(C, 'allocate', 2)).toBe(AllocateReceiptDto);
    expect(argType(C, 'void', 2)).toBe(VoidReceiptDto);
  });
});

describe('ReceiptsController handlers', () => {
  function build() {
    const service = {
      list: vi.fn().mockResolvedValue('page'),
      findOne: vi.fn().mockResolvedValue('one'),
      create: vi.fn().mockResolvedValue('created'),
      allocate: vi.fn().mockResolvedValue('allocated'),
      void: vi.fn().mockResolvedValue('voided'),
    };
    const controller = new ReceiptsController(
      service as unknown as ReceiptsService,
    );
    return { service, controller };
  }

  it('passes the caller and input to the service and returns its result', async () => {
    const { service, controller } = build();
    const query = { page: 1, pageSize: 20 } as ListReceiptsQuery;
    const create = { clientId: ID } as CreateReceiptDto;
    const allocate = { allocations: [] } as unknown as AllocateReceiptDto;
    expect(await controller.list(USER, query)).toBe('page');
    expect(await controller.findOne(USER, ID)).toBe('one');
    expect(await controller.create(USER, create)).toBe('created');
    expect(await controller.allocate(USER, ID, allocate)).toBe('allocated');
    expect(await controller.void(USER, ID, { reason: 'Entered twice.' })).toBe(
      'voided',
    );
    expect(service.list).toHaveBeenCalledWith(USER, query);
    expect(service.findOne).toHaveBeenCalledWith(USER, ID);
    expect(service.create).toHaveBeenCalledWith(USER, create);
    expect(service.allocate).toHaveBeenCalledWith(USER, ID, allocate);
    expect(service.void).toHaveBeenCalledWith(USER, ID, 'Entered twice.');
  });

  it('lets a service error through unchanged', async () => {
    const { service, controller } = build();
    service.void.mockRejectedValue(new Error('already voided'));
    await expect(controller.void(USER, ID, { reason: 'x' })).rejects.toThrow(
      'already voided',
    );
  });
});
