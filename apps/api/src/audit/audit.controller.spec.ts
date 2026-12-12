import { RequestMethod, StreamableFile } from '@nestjs/common';
import { METHOD_METADATA, PATH_METADATA } from '@nestjs/common/constants';
import { AUDIT_ROLES } from '@fa/shared';
import { SessionUser } from '../auth/dto/session-user.response.js';
import { ROLES_KEY } from '../auth/roles.decorator.js';
import { AuditController } from './audit.controller.js';
import type { AuditService } from './audit.service.js';
import { ExportAuditQuery } from './dto/export-audit.query.js';
import { ListAuditQuery } from './dto/list-audit.query.js';

const USER = { id: 'u-1', role: 'BOSS' } as unknown as SessionUser;
const proto = AuditController.prototype;

function route(name: keyof typeof proto) {
  const handler = proto[name] as unknown as object;
  return {
    method: Reflect.getMetadata(METHOD_METADATA, handler) as RequestMethod,
    path: Reflect.getMetadata(PATH_METADATA, handler) as string,
    roles: Reflect.getMetadata(ROLES_KEY, handler) as unknown,
    types: Reflect.getMetadata('design:paramtypes', proto, name) as unknown[],
  };
}

describe('AuditController access (D-189)', () => {
  it('is Owner only at the class, with no route widening it', () => {
    expect(AUDIT_ROLES).toEqual(['BOSS']);
    expect(Reflect.getMetadata(ROLES_KEY, AuditController)).toEqual(['BOSS']);
    expect(route('list').roles).toBeUndefined();
    expect(route('export').roles).toBeUndefined();
  });

  it('is read only: two GET routes, no write and no id route', () => {
    expect(Reflect.getMetadata(PATH_METADATA, AuditController)).toBe(
      'audit-events',
    );
    expect(
      Object.getOwnPropertyNames(proto)
        .filter((n) => n !== 'constructor')
        .sort(),
    ).toEqual(['export', 'list']);
    expect(route('list')).toMatchObject({
      method: RequestMethod.GET,
      path: '/',
    });
    expect(route('export')).toMatchObject({
      method: RequestMethod.GET,
      path: 'export',
    });
  });

  it('validates the queries with their DTO classes', () => {
    expect(route('list').types).toEqual([SessionUser, ListAuditQuery]);
    expect(route('export').types).toEqual([SessionUser, ExportAuditQuery]);
  });
});

describe('AuditController handlers', () => {
  function build() {
    const service = {
      list: vi.fn().mockResolvedValue('page'),
      export: vi
        .fn()
        .mockResolvedValue({ csv: 'a,b\n1,2\n', fileName: 'audit.csv' }),
    };
    return {
      service,
      controller: new AuditController(service as unknown as AuditService),
    };
  }

  it('lists for the caller with the query', async () => {
    const { controller, service } = build();
    const query = new ListAuditQuery();
    await expect(controller.list(USER, query)).resolves.toBe('page');
    expect(service.list).toHaveBeenCalledWith(USER, query);
  });

  it('exports the CSV as a UTF-8 attachment with its byte length', async () => {
    const { controller, service } = build();
    const query = new ExportAuditQuery();
    const file = await controller.export(USER, query);
    expect(service.export).toHaveBeenCalledWith(USER, query);
    expect(file).toBeInstanceOf(StreamableFile);
    expect(file.getHeaders()).toMatchObject({
      type: 'text/csv; charset=utf-8',
      length: Buffer.byteLength('a,b\n1,2\n'),
    });
    expect(file.getHeaders().disposition).toContain('audit.csv');
  });

  it('counts bytes, not characters, for a non-ASCII export', async () => {
    const { controller, service } = build();
    service.export.mockResolvedValue({ csv: 'नाम\n', fileName: 'a.csv' });
    const file = await controller.export(USER, new ExportAuditQuery());
    expect(file.getHeaders().length).toBe(Buffer.byteLength('नाम\n'));
  });
});
