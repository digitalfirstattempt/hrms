import { RequestMethod } from '@nestjs/common';
import {
  HTTP_CODE_METADATA,
  METHOD_METADATA,
  PATH_METADATA,
} from '@nestjs/common/constants';
import { RETENTION_ROLES } from '@fa/shared';
import { SessionUser } from '../auth/dto/session-user.response.js';
import { ROLES_KEY } from '../auth/roles.decorator.js';
import { PaginationQuery } from '../common/pagination.query.js';
import { UpdateRetentionPolicyDto } from './dto/update-retention-policy.dto.js';
import { RetentionController } from './retention.controller.js';
import type { RetentionService } from './retention.service.js';

const USER = { id: 'u-1', role: 'BOSS' } as unknown as SessionUser;
const proto = RetentionController.prototype;

function route(name: keyof typeof proto) {
  const handler = proto[name] as unknown as object;
  return {
    method: Reflect.getMetadata(METHOD_METADATA, handler) as RequestMethod,
    path: Reflect.getMetadata(PATH_METADATA, handler) as string,
    status: Reflect.getMetadata(HTTP_CODE_METADATA, handler) as
      | number
      | undefined,
    roles: Reflect.getMetadata(ROLES_KEY, handler) as unknown,
    types: Reflect.getMetadata('design:paramtypes', proto, name) as unknown[],
  };
}

describe('RetentionController access (D-780)', () => {
  it('is Owner only at the class, with no route widening it', () => {
    expect(RETENTION_ROLES).toEqual(['BOSS']);
    expect(Reflect.getMetadata(ROLES_KEY, RetentionController)).toEqual([
      'BOSS',
    ]);
    for (const name of ['policies', 'setPolicy', 'runs', 'purge'] as const) {
      expect(route(name).roles, name).toBeUndefined();
    }
  });

  it('mounts under /retention and has exactly four routes', () => {
    expect(Reflect.getMetadata(PATH_METADATA, RetentionController)).toBe(
      'retention',
    );
    expect(
      Object.getOwnPropertyNames(proto)
        .filter((n) => n !== 'constructor')
        .sort(),
    ).toEqual(['policies', 'purge', 'runs', 'setPolicy']);
  });

  it('has the right method, path and status per route', () => {
    expect(route('policies')).toMatchObject({
      method: RequestMethod.GET,
      path: 'policies',
    });
    expect(route('setPolicy')).toMatchObject({
      method: RequestMethod.PUT,
      path: 'policies/:dataClass',
    });
    expect(route('runs')).toMatchObject({
      method: RequestMethod.GET,
      path: 'runs',
    });
    expect(route('purge')).toMatchObject({
      method: RequestMethod.POST,
      path: 'purge',
      status: 200,
    });
  });

  it('validates the body and query with DTO classes', () => {
    expect(route('setPolicy').types).toEqual([
      SessionUser,
      String,
      UpdateRetentionPolicyDto,
    ]);
    expect(route('runs').types).toEqual([SessionUser, PaginationQuery]);
  });
});

describe('RetentionController handlers', () => {
  function build() {
    const service = {
      list: vi.fn().mockResolvedValue('list'),
      setPolicy: vi.fn().mockResolvedValue('policy'),
      runs: vi.fn().mockResolvedValue('runs'),
      purge: vi.fn().mockResolvedValue('purged'),
    };
    return {
      service,
      controller: new RetentionController(
        service as unknown as RetentionService,
      ),
    };
  }

  it('lists policies for the caller', async () => {
    const { controller, service } = build();
    await expect(controller.policies(USER)).resolves.toBe('list');
    expect(service.list).toHaveBeenCalledWith(USER);
  });

  it('sets a policy with the class from the path and the days from the body', async () => {
    const { controller, service } = build();
    await expect(
      controller.setPolicy(USER, 'AUDIT_LOG', { days: 90 }),
    ).resolves.toBe('policy');
    expect(service.setPolicy).toHaveBeenCalledWith(USER, 'AUDIT_LOG', 90);
  });

  it('reads the run history with the query', async () => {
    const { controller, service } = build();
    const query = new PaginationQuery();
    await expect(controller.runs(USER, query)).resolves.toBe('runs');
    expect(service.runs).toHaveBeenCalledWith(USER, query);
  });

  it('purges as MANUAL for the caller', async () => {
    const { controller, service } = build();
    await expect(controller.purge(USER)).resolves.toBe('purged');
    expect(service.purge).toHaveBeenCalledWith('MANUAL', USER);
  });
});
