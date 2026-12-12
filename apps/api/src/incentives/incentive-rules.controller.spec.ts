import { ParseUUIDPipe, RequestMethod } from '@nestjs/common';
import {
  HTTP_CODE_METADATA,
  METHOD_METADATA,
  PATH_METADATA,
  ROUTE_ARGS_METADATA,
} from '@nestjs/common/constants';
import { INCENTIVE_RULE_ROLES } from '@fa/shared';
import type { SessionUser } from '../auth/dto/session-user.response.js';
import { ROLES_KEY } from '../auth/roles.decorator.js';
import { PaginationQuery } from '../common/pagination.query.js';
import { CreateIncentiveRuleDto } from './dto/create-incentive-rule.dto.js';
import { UpdateIncentiveRuleDto } from './dto/update-incentive-rule.dto.js';
import { IncentiveRulesController } from './incentive-rules.controller.js';
import type { IncentiveRulesService } from './incentive-rules.service.js';

const USER = { id: 'u-1', role: 'MANAGER' } as unknown as SessionUser;
const ID = '0b0f5c52-1d2e-4f3a-9b1c-1a2b3c4d5e6f';

function handler(name: string): object {
  return Reflect.get(IncentiveRulesController.prototype, name) as object;
}
function paramType(name: string, index: number): unknown {
  return (
    Reflect.getMetadata(
      'design:paramtypes',
      IncentiveRulesController.prototype,
      name,
    ) as unknown[]
  )[index];
}

describe('IncentiveRulesController access and wiring', () => {
  it('mounts at /incentive-rules for the Owner and Managers only, with no per-route override', () => {
    expect(Reflect.getMetadata(PATH_METADATA, IncentiveRulesController)).toBe(
      'incentive-rules',
    );
    expect(Reflect.getMetadata(ROLES_KEY, IncentiveRulesController)).toEqual([
      ...INCENTIVE_RULE_ROLES,
    ]);
    expect([...INCENTIVE_RULE_ROLES]).toEqual(['BOSS', 'MANAGER']);
    for (const name of ['list', 'create', 'update', 'archive']) {
      expect(
        Reflect.getMetadata(ROLES_KEY, handler(name)),
        name,
      ).toBeUndefined();
    }
  });

  it('has exactly list, create, update and archive', () => {
    const names = Object.getOwnPropertyNames(
      IncentiveRulesController.prototype,
    ).filter((n) => n !== 'constructor');
    expect(names.sort()).toEqual(['archive', 'create', 'list', 'update']);
  });

  it.each([
    ['list', RequestMethod.GET, '/', undefined],
    ['create', RequestMethod.POST, '/', undefined],
    ['update', RequestMethod.PATCH, ':id', undefined],
    ['archive', RequestMethod.POST, ':id/archive', 200],
  ] as const)(
    '%s: method, path and status code',
    (name, method, path, code) => {
      expect(Reflect.getMetadata(METHOD_METADATA, handler(name))).toBe(method);
      expect(Reflect.getMetadata(PATH_METADATA, handler(name))).toBe(path);
      expect(
        Reflect.getMetadata(HTTP_CODE_METADATA, handler(name)) as unknown,
      ).toBe(code);
    },
  );

  it.each(['update', 'archive'])('%s checks the id as a UUID', (name) => {
    const args = Object.values(
      Reflect.getMetadata(
        ROUTE_ARGS_METADATA,
        IncentiveRulesController,
        name,
      ) as Record<string, { data?: string; pipes: unknown[] }>,
    );
    expect(args.find((a) => a.data === 'id')?.pipes).toContain(ParseUUIDPipe);
  });

  it('types the query and bodies with their DTO classes', () => {
    expect(paramType('list', 1)).toBe(PaginationQuery);
    expect(paramType('create', 1)).toBe(CreateIncentiveRuleDto);
    expect(paramType('update', 2)).toBe(UpdateIncentiveRuleDto);
  });
});

describe('IncentiveRulesController handlers', () => {
  function build() {
    const service = {
      list: vi.fn().mockResolvedValue('page'),
      create: vi.fn().mockResolvedValue('created'),
      update: vi.fn().mockResolvedValue('updated'),
      archive: vi.fn().mockResolvedValue('archived'),
    };
    const controller = new IncentiveRulesController(
      service as unknown as IncentiveRulesService,
    );
    return { service, controller };
  }

  it('hands the caller and input to the service and returns its result', async () => {
    const { service, controller } = build();
    const query = new PaginationQuery();
    const create = new CreateIncentiveRuleDto();
    const update = new UpdateIncentiveRuleDto();
    expect(await controller.list(USER, query)).toBe('page');
    expect(await controller.create(USER, create)).toBe('created');
    expect(await controller.update(USER, ID, update)).toBe('updated');
    expect(await controller.archive(USER, ID)).toBe('archived');
    expect(service.list).toHaveBeenCalledWith(USER, query);
    expect(service.create).toHaveBeenCalledWith(USER, create);
    expect(service.update).toHaveBeenCalledWith(USER, ID, update);
    expect(service.archive).toHaveBeenCalledWith(USER, ID);
  });
});
