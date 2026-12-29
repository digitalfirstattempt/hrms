import { ParseUUIDPipe, type PipeTransform, type Type } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import { rolesWithNoOverride } from '../permissions/route-roles.helper-spec.js';
import { PERMISSION_KEY } from '../permissions/require-permission.decorator.js';
import type { RequiredPermission } from '../permissions/require-permission.decorator.js';
import { ROLES_KEY } from '../auth/roles.decorator.js';

const METHODS = ['GET', 'POST', 'PUT', 'DELETE', 'PATCH'] as const;
/** Nest's `RouteParamtypes` numbers for the built-in param decorators. */
const KINDS: Record<number, string> = { 3: 'body', 4: 'query', 5: 'param' };

export type RouteArg = {
  kind: 'body' | 'query' | 'param' | 'custom';
  data: unknown;
  pipes: readonly (Type<PipeTransform> | PipeTransform)[];
  type: unknown;
};

export type RouteInfo = {
  method: (typeof METHODS)[number];
  path: string;
  httpCode: number | undefined;
  roles: readonly string[] | undefined;
  permission: RequiredPermission | undefined;
  args: RouteArg[];
};

type Handler = (...args: never[]) => unknown;

/** What a handler declares: verb, path, status, roles (own, else the controller's), permission and its argument wiring. */
export function routeOf(controller: Type, name: string): RouteInfo {
  const handler = (controller.prototype as Record<string, Handler>)[name];
  if (!handler) throw new Error(`no handler ${name}`);
  const raw = Reflect.getMetadata('method', handler) as number;
  const types = (Reflect.getMetadata(
    'design:paramtypes',
    controller.prototype,
    name,
  ) ?? []) as unknown[];
  const meta = (Reflect.getMetadata('__routeArguments__', controller, name) ??
    {}) as Record<
    string,
    { index: number; data: unknown; pipes: RouteArg['pipes'] }
  >;
  const args: RouteArg[] = [];
  for (const [key, value] of Object.entries(meta)) {
    const code = Number(key.split(':')[0]);
    const kind = (KINDS[code] ?? 'custom') as RouteArg['kind'];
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
    method: METHODS[raw] ?? ('?' as never),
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
  'user' | { param: string } | { body: Type } | { query: Type };

export type RouteSpec = {
  handler: string;
  method: RouteInfo['method'];
  path: string;
  /** The status the route sets itself; omitted = Nest's default for the verb. */
  code?: number;
  roles?: readonly string[];
  permission?: RequiredPermission;
  args: ArgSpec[];
  service: string;
  /** Service arguments from the handler's, when they are not the same list. */
  serviceArgs?: (handlerArgs: unknown[]) => unknown[];
};

/** Asserts every route of the controller: it is in the table, decorators match, args are wired, the service gets the caller. */
export function describeRoutes(controller: Type, table: RouteSpec[]): void {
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

        it('wires the caller, ParseUUIDPipe on ids and the DTO classes', () => {
          expect(info.args).toHaveLength(row.args.length);
          row.args.forEach((spec, i) => {
            const arg = info.args[i];
            if (spec === 'user') {
              expect(arg?.kind).toBe('custom');
            } else if ('param' in spec) {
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

        it('calls the service with the caller and returns its result', async () => {
          const result = { sentinel: row.handler };
          const service = { [row.service]: vi.fn().mockResolvedValue(result) };
          const ctrl = new (
            controller as new (s: unknown) => Record<string, Handler>
          )(service);
          const values = row.args.map((spec, i) =>
            spec === 'user'
              ? { id: 'caller' }
              : 'param' in spec
                ? `id-${i}`
                : { v: i },
          );
          const out = await (ctrl[row.handler] as (...a: unknown[]) => unknown)(
            ...values,
          );
          expect(out).toBe(result);
          expect(service[row.service]).toHaveBeenCalledTimes(1);
          expect(service[row.service]).toHaveBeenCalledWith(
            ...(row.serviceArgs ? row.serviceArgs(values) : values),
          );
        });
      });
    }
  });
}
