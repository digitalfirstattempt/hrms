import { RequestMethod, ParseUUIDPipe } from '@nestjs/common';
import {
  HTTP_CODE_METADATA,
  METHOD_METADATA,
  PATH_METADATA,
  ROUTE_ARGS_METADATA,
} from '@nestjs/common/constants';
import {
  INCENTIVE_APPROVE_ROLES,
  INCENTIVE_PAY_ROLES,
  INCENTIVE_READ_ROLES,
  RECRUITING_ROLES,
} from '@fa/shared';
import { PaginationQuery } from '../common/pagination.query.js';
import type { SessionUser } from '../auth/dto/session-user.response.js';
import { ROLES_KEY } from '../auth/roles.decorator.js';
import { rolesWithNoOverride } from '../permissions/route-roles.helper-spec.js';
import { IncentiveReasonDto } from './dto/incentive-reason.dto.js';
import { ListIncentivesQuery } from './dto/list-incentives.query.js';
import { PayIncentiveDto } from './dto/pay-incentive.dto.js';
import { IncentivesController } from './incentives.controller.js';
import type { IncentivesService } from './incentives.service.js';

const USER = { id: 'u-1', role: 'MANAGER' } as unknown as SessionUser;
const ID = '0b0f5c52-1d2e-4f3a-9b1c-1a2b3c4d5e6f';

function handler(name: string): object {
  return Reflect.get(IncentivesController.prototype, name) as object;
}

/** Route args of a handler as { kind-key: { data, pipes } }. */
function argsOf(name: string) {
  return Object.values(
    Reflect.getMetadata(
      ROUTE_ARGS_METADATA,
      IncentivesController,
      name,
    ) as Record<string, { data?: string; pipes: unknown[] }>,
  );
}

function paramType(name: string, index: number): unknown {
  const types = Reflect.getMetadata(
    'design:paramtypes',
    IncentivesController.prototype,
    name,
  ) as unknown[];
  return types[index];
}

const ROUTES: {
  name: string;
  method: RequestMethod;
  path: string;
  roles: readonly string[] | undefined;
  code?: number;
}[] = [
  { name: 'list', method: RequestMethod.GET, path: '/', roles: undefined },
  {
    name: 'earnings',
    method: RequestMethod.GET,
    path: 'earnings',
    roles: undefined,
  },
  // Accounts reads raised incentives only.
  {
    name: 'expected',
    method: RequestMethod.GET,
    path: 'expected',
    roles: RECRUITING_ROLES,
  },
  {
    name: 'refresh',
    method: RequestMethod.POST,
    path: 'refresh',
    roles: INCENTIVE_APPROVE_ROLES,
    code: 200,
  },
  {
    name: 'approve',
    method: RequestMethod.POST,
    path: ':id/approve',
    roles: INCENTIVE_APPROVE_ROLES,
    code: 200,
  },
  {
    name: 'reject',
    method: RequestMethod.POST,
    path: ':id/reject',
    roles: INCENTIVE_APPROVE_ROLES,
    code: 200,
  },
  {
    name: 'cancel',
    method: RequestMethod.POST,
    path: ':id/cancel',
    roles: INCENTIVE_APPROVE_ROLES,
    code: 200,
  },
  {
    name: 'pay',
    method: RequestMethod.POST,
    path: ':id/pay',
    roles: INCENTIVE_PAY_ROLES,
    code: 200,
  },
  {
    name: 'reverse',
    method: RequestMethod.POST,
    path: ':id/reverse',
    roles: INCENTIVE_PAY_ROLES,
    code: 200,
  },
];

describe('IncentivesController access and wiring', () => {
  it('mounts at /incentives with no controller-wide roles (each route has its permission)', () => {
    expect(Reflect.getMetadata(PATH_METADATA, IncentivesController)).toBe(
      'incentives',
    );
    expect(
      Reflect.getMetadata(ROLES_KEY, IncentivesController),
    ).toBeUndefined();
    expect(INCENTIVE_READ_ROLES).toEqual([
      'BOSS',
      'MANAGER',
      'TL',
      'RECRUITER',
      'ACCOUNTS',
    ]);
  });

  it('has exactly the expected routes', () => {
    const names = Object.getOwnPropertyNames(
      IncentivesController.prototype,
    ).filter((n) => n !== 'constructor');
    expect(names.sort()).toEqual(ROUTES.map((r) => r.name).sort());
  });

  it('pins the approve roles to Owner and Manager and the pay roles to Owner and Accounts', () => {
    expect([...INCENTIVE_APPROVE_ROLES]).toEqual(['BOSS', 'MANAGER']);
    expect([...INCENTIVE_PAY_ROLES]).toEqual(['BOSS', 'ACCOUNTS']);
  });

  it.each(ROUTES)(
    '$name: $method $path, own roles, status code',
    ({ name, method, path, roles, code }) => {
      expect(Reflect.getMetadata(METHOD_METADATA, handler(name))).toBe(method);
      expect(Reflect.getMetadata(PATH_METADATA, handler(name))).toBe(path);
      expect(rolesWithNoOverride(IncentivesController, handler(name))).toEqual([
        ...(roles ?? INCENTIVE_READ_ROLES),
      ]);
      expect(
        Reflect.getMetadata(HTTP_CODE_METADATA, handler(name)) as unknown,
      ).toBe(code);
    },
  );

  it.each(['approve', 'reject', 'cancel', 'pay', 'reverse'])(
    '%s checks the id as a UUID',
    (name) => {
      const idArg = argsOf(name).find((arg) => arg.data === 'id');
      expect(idArg?.pipes).toContain(ParseUUIDPipe);
    },
  );

  it('types the query and bodies with their DTO classes', () => {
    expect(paramType('list', 1)).toBe(ListIncentivesQuery);
    expect(paramType('expected', 1)).toBe(PaginationQuery);
    expect(paramType('reject', 2)).toBe(IncentiveReasonDto);
    expect(paramType('cancel', 2)).toBe(IncentiveReasonDto);
    expect(paramType('reverse', 2)).toBe(IncentiveReasonDto);
    expect(paramType('pay', 2)).toBe(PayIncentiveDto);
  });
});

describe('IncentivesController handlers', () => {
  function build() {
    const service = {
      list: vi.fn().mockResolvedValue('page'),
      expected: vi.fn().mockResolvedValue('expected'),
      earnings: vi.fn().mockResolvedValue('earn'),
      refresh: vi.fn().mockResolvedValue('refreshed'),
      approve: vi.fn().mockResolvedValue('approved'),
      reject: vi.fn().mockResolvedValue('rejected'),
      cancel: vi.fn().mockResolvedValue('cancelled'),
      pay: vi.fn().mockResolvedValue('paid'),
      reverse: vi.fn().mockResolvedValue('reversed'),
    };
    const controller = new IncentivesController(
      service as unknown as IncentivesService,
    );
    return { service, controller };
  }

  it('passes the caller and query to list and returns the page', async () => {
    const { service, controller } = build();
    const query = new ListIncentivesQuery();
    expect(await controller.list(USER, query)).toBe('page');
    expect(service.list).toHaveBeenCalledWith(USER, query);
  });

  it('passes the caller and query to expected (T-2514)', async () => {
    const { service, controller } = build();
    const query = new PaginationQuery();
    expect(await controller.expected(USER, query)).toBe('expected');
    expect(service.expected).toHaveBeenCalledWith(USER, query);
  });

  it('passes the caller to earnings and refresh', async () => {
    const { service, controller } = build();
    expect(await controller.earnings(USER)).toBe('earn');
    expect(await controller.refresh(USER)).toBe('refreshed');
    expect(service.earnings).toHaveBeenCalledWith(USER);
    expect(service.refresh).toHaveBeenCalledWith(USER);
  });

  it('passes the caller and id to approve', async () => {
    const { service, controller } = build();
    expect(await controller.approve(USER, ID)).toBe('approved');
    expect(service.approve).toHaveBeenCalledWith(USER, ID);
  });

  it('passes only the reason text of the body to reject, cancel and reverse', async () => {
    const { service, controller } = build();
    const body = Object.assign(new IncentiveReasonDto(), { reason: 'why' });
    expect(await controller.reject(USER, ID, body)).toBe('rejected');
    expect(await controller.cancel(USER, ID, body)).toBe('cancelled');
    expect(await controller.reverse(USER, ID, body)).toBe('reversed');
    expect(service.reject).toHaveBeenCalledWith(USER, ID, 'why');
    expect(service.cancel).toHaveBeenCalledWith(USER, ID, 'why');
    expect(service.reverse).toHaveBeenCalledWith(USER, ID, 'why');
  });

  it('passes the whole pay body to pay', async () => {
    const { service, controller } = build();
    const body = Object.assign(new PayIncentiveDto(), {
      paidOn: '2026-11-01',
    });
    expect(await controller.pay(USER, ID, body)).toBe('paid');
    expect(service.pay).toHaveBeenCalledWith(USER, ID, body);
  });
});
