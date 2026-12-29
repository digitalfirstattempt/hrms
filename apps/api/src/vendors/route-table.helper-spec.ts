import {
  ParseEnumPipe,
  ParseUUIDPipe,
  type PipeTransform,
  type Type,
} from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import { ROLES_KEY } from '../auth/roles.decorator.js';
import { rolesWithNoOverride } from '../permissions/route-roles.helper-spec.js';
import { PERMISSION_KEY } from '../permissions/require-permission.decorator.js';
import type { RequiredPermission } from '../permissions/require-permission.decorator.js';

const VERBS = ['GET', 'POST', 'PUT', 'DELETE', 'PATCH'] as const;
/** Nest's `RouteParamtypes` numbers for the built-in param decorators. */
const KINDS: Record<number, string> = {
  3: 'body',
  4: 'query',
  5: 'param',
  8: 'file',
};

type Handler = (...args: never[]) => unknown;
type Pipes = readonly (Type<PipeTransform> | PipeTransform)[];

export type RouteArg = {
  kind: 'body' | 'query' | 'param' | 'file' | 'custom';
  data: unknown;
  pipes: Pipes;
  type: unknown;
};

export type RouteInfo = {
  method: (typeof VERBS)[number];
  path: string;
  httpCode: number | undefined;
  roles: readonly string[] | undefined;
  permission: RequiredPermission | undefined;
  args: RouteArg[];
};

/** What a handler declares: verb, full path, status, roles (own, else the controller's), permission and argument wiring. */
export function routeOf(controller: Type, name: string): RouteInfo {
  const handler = (controller.prototype as Record<string, Handler>)[name];
  if (!handler) throw new Error(`no handler ${name}`);
  const types = (Reflect.getMetadata(
    'design:paramtypes',
    controller.prototype,
    name,
  ) ?? []) as unknown[];
  const meta = (Reflect.getMetadata('__routeArguments__', controller, name) ??
    {}) as Record<string, { index: number; data: unknown; pipes: Pipes }>;
  const args: RouteArg[] = [];
  for (const [key, value] of Object.entries(meta)) {
    const kind = (KINDS[Number(key.split(':')[0])] ??
      'custom') as RouteArg['kind'];
    args[value.index] = {
      kind,
      data: value.data,
      pipes: value.pipes,
      type: types[value.index],
    };
  }
  const base = (Reflect.getMetadata('path', controller) as string) ?? '';
  const sub = (Reflect.getMetadata('path', handler) as string) ?? '/';
  return {
    method: VERBS[Reflect.getMetadata('method', handler) as number] as never,
    path: [base, sub === '/' ? '' : sub].filter(Boolean).join('/'),
    httpCode: Reflect.getMetadata('__httpCode__', handler) as
      number | undefined,
    roles:
      (Reflect.getMetadata(ROLES_KEY, handler) as
        readonly string[] | undefined) ??
      (Reflect.getMetadata(ROLES_KEY, controller) as
        readonly string[] | undefined),
    permission: Reflect.getMetadata(PERMISSION_KEY, handler) as
      RequiredPermission | undefined,
    args,
  };
}

/** Every handler name on the controller (own methods that carry a verb). */
export function handlersOf(controller: Type): string[] {
  return Object.getOwnPropertyNames(controller.prototype).filter(
    (n) =>
      n !== 'constructor' &&
      Reflect.getMetadata(
        'method',
        (controller.prototype as Record<string, object>)[n],
      ) !== undefined,
  );
}

export type ArgSpec =
  | 'caller'
  | 'file'
  | { uuid: string }
  | { enum: string }
  | { body: Type; sample?: object }
  | { query: Type };

export type RouteSpec = {
  handler: string;
  method: RouteInfo['method'];
  path: string;
  /** The status the route sets itself; omitted = Nest's default for the verb. */
  code?: number;
  roles?: readonly string[];
  permission?: RequiredPermission;
  args: ArgSpec[];
  /** `[dependency, method]`: the service the handler calls. */
  call: [string, string];
  /** Service arguments from the handler's, when they are not the same list. */
  callArgs?: (handlerArgs: unknown[]) => unknown[];
  /** The handler is checked by its own test (a download, a void result, two calls). */
  own?: true;
};

/**
 * Asserts every route of the controller: each handler has a row, the verb, path, status and
 * roles or permission match, the caller, ids and DTO classes are wired, and the service gets the
 * caller and its result comes back. `deps` names the constructor's services in order.
 */
export function describeRoutes(
  controller: Type,
  deps: string[],
  table: RouteSpec[],
): void {
  describe(`${controller.name} routes`, () => {
    it('lists every handler, so a new route needs a row here', () => {
      expect(handlersOf(controller).sort()).toEqual(
        table.map((r) => r.handler).sort(),
      );
    });

    for (const row of table) {
      describe(`${row.method} /${row.path} (${row.handler})`, () => {
        const info = routeOf(controller, row.handler);

        it('has the verb, path and status', () => {
          expect(info.method).toBe(row.method);
          expect(info.path).toBe(row.path);
          expect(info.httpCode).toBe(row.code);
        });

        it('needs exactly the declared roles or permission', () => {
          if (row.permission) {
            expect(info.permission).toEqual({
              ...row.permission,
              also: row.permission.also ?? [],
            });
            expect(info.roles).toBeUndefined();
          } else {
            // Roles that may call it with no Owner override, through @Roles or a permission's defaults.
            expect(
              rolesWithNoOverride(
                controller,
                (controller.prototype as Record<string, object>)[row.handler],
              ),
            ).toEqual(row.roles && [...row.roles]);
          }
        });

        it('wires the caller, ids and the DTO classes', () => {
          expect(info.args).toHaveLength(row.args.length);
          row.args.forEach((spec, i) => {
            const arg = info.args[i];
            if (spec === 'caller') {
              expect(arg?.kind).toBe('custom');
            } else if (spec === 'file') {
              expect(arg?.kind).toBe('file');
            } else if ('uuid' in spec) {
              expect(arg?.kind).toBe('param');
              expect(arg?.data).toBe(spec.uuid);
              expect(arg?.pipes).toContain(ParseUUIDPipe);
            } else if ('enum' in spec) {
              expect(arg?.kind).toBe('param');
              expect(arg?.data).toBe(spec.enum);
              expect(arg?.pipes.some((p) => p instanceof ParseEnumPipe)).toBe(
                true,
              );
            } else if ('body' in spec) {
              expect(arg?.kind).toBe('body');
              expect(arg?.type).toBe(spec.body);
            } else {
              expect(arg?.kind).toBe('query');
              expect(arg?.type).toBe(spec.query);
            }
          });
        });

        if (row.own) return;

        it('calls the service with the caller and returns its result', async () => {
          const [dep, fn] = row.call;
          const result = { sentinel: row.handler };
          const service = { [fn]: vi.fn().mockResolvedValue(result) };
          const services: Record<string, unknown> = { [dep]: service };
          const ctrl = new (
            controller as new (...a: unknown[]) => Record<string, Handler>
          )(...deps.map((d) => services[d] ?? {}));
          const values = row.args.map((spec, i) =>
            spec === 'caller'
              ? { id: 'caller' }
              : spec === 'file'
                ? { fileName: `file-${i}` }
                : 'uuid' in spec || 'enum' in spec
                  ? 'uuid' in spec
                    ? `id-${i}`
                    : 'BANK'
                  : 'body' in spec
                    ? (spec.sample ?? { v: i })
                    : { v: i },
          );
          const out = await (ctrl[row.handler] as (...a: unknown[]) => unknown)(
            ...values,
          );
          expect(out).toBe(result);
          expect(service[fn]).toHaveBeenCalledTimes(1);
          expect(service[fn]).toHaveBeenCalledWith(
            ...(row.callArgs ? row.callArgs(values) : values),
          );
        });
      });
    }
  });
}

/** A controller built with the services by name (for the routes checked by their own test). */
export function build<C>(
  controller: new (...a: never[]) => C,
  deps: string[],
  services: Record<string, unknown>,
): C {
  return new (controller as unknown as new (...a: unknown[]) => C)(
    ...deps.map((d) => services[d] ?? {}),
  );
}
