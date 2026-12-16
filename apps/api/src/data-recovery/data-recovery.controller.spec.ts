import {
  NotFoundException,
  ParseEnumPipe,
  ParseUUIDPipe,
  RequestMethod,
  StreamableFile,
} from '@nestjs/common';
import {
  METHOD_METADATA,
  PATH_METADATA,
  ROUTE_ARGS_METADATA,
} from '@nestjs/common/constants';
import { BUILDER_DATASETS, DATA_RECOVERY_ROLES } from '@fa/shared';
import { SessionUser } from '../auth/dto/session-user.response.js';
import { ROLES_KEY } from '../auth/roles.decorator.js';
import { PaginationQuery } from '../common/pagination.query.js';
import type { DataBackupsService } from './data-backups.service.js';
import type { DataExportsService } from './data-exports.service.js';
import { DataRecoveryController } from './data-recovery.controller.js';
import { ExportQuery } from './dto/export.query.js';

const USER = { id: 'u-1', role: 'BOSS' } as unknown as SessionUser;
const proto = DataRecoveryController.prototype;
type Name = keyof typeof proto;

function route(name: Name) {
  const handler = proto[name] as unknown as object;
  return {
    method: Reflect.getMetadata(METHOD_METADATA, handler) as RequestMethod,
    path: Reflect.getMetadata(PATH_METADATA, handler) as string,
    roles: Reflect.getMetadata(ROLES_KEY, handler) as unknown,
    types: Reflect.getMetadata('design:paramtypes', proto, name) as unknown[],
    args: Reflect.getMetadata(
      ROUTE_ARGS_METADATA,
      DataRecoveryController,
      name,
    ) as Record<string, { data?: string; pipes: unknown[] }>,
  };
}

const ROUTES: Record<Name, [RequestMethod, string]> = {
  exportCsv: [RequestMethod.GET, 'exports/:dataset'],
  exportHistory: [RequestMethod.GET, 'exports'],
  backupList: [RequestMethod.GET, 'backups'],
  runBackup: [RequestMethod.POST, 'backups'],
  testList: [RequestMethod.GET, 'restore-tests'],
  runTest: [RequestMethod.POST, 'backups/:id/restore-tests'],
  agencyBackupList: [RequestMethod.GET, 'agency-backups'],
  runAgencyBackup: [RequestMethod.POST, 'agency-backups'],
  agencyTestList: [RequestMethod.GET, 'agency-restore-tests'],
  runAgencyTest: [RequestMethod.POST, 'agency-backups/:id/restore-tests'],
};

describe('DataRecoveryController access (D-264)', () => {
  it('is Owner (BOSS) only at the class: the only guard on the agency routes', () => {
    expect(DATA_RECOVERY_ROLES).toEqual(['BOSS']);
    expect(Reflect.getMetadata(ROLES_KEY, DataRecoveryController)).toEqual([
      'BOSS',
    ]);
    expect(Reflect.getMetadata(PATH_METADATA, DataRecoveryController)).toBe(
      'data-recovery',
    );
  });

  it('has no route-level @Roles that could widen or drop the class list', () => {
    for (const name of Object.keys(ROUTES) as Name[]) {
      expect(route(name).roles, name).toBeUndefined();
    }
  });

  it('has exactly the expected routes, with method and path', () => {
    expect(
      Object.getOwnPropertyNames(proto)
        .filter((n) => n !== 'constructor')
        .sort(),
    ).toEqual(Object.keys(ROUTES).sort());
    for (const [name, [method, path]] of Object.entries(ROUTES)) {
      expect(route(name as Name), name).toMatchObject({ method, path });
    }
  });

  it('wires ParseUUIDPipe on both restore-test ids', () => {
    for (const name of ['runTest', 'runAgencyTest'] as const) {
      const idArg = Object.values(route(name).args).find(
        (a) => a.data === 'id',
      );
      expect(idArg?.pipes, name).toContain(ParseUUIDPipe);
    }
  });

  it('wires the dataset pipe and the export query', () => {
    const r = route('exportCsv');
    const dataset = Object.values(r.args).find((a) => a.data === 'dataset');
    expect(dataset?.pipes[0]).toBeInstanceOf(ParseEnumPipe);
    expect(r.types[2]).toBe(ExportQuery);
  });

  it('answers an unknown dataset with a 404 sentence', async () => {
    const pipe = Object.values(route('exportCsv').args).find(
      (a) => a.data === 'dataset',
    )?.pipes[0] as ParseEnumPipe;
    await expect(
      pipe.transform('nope', { type: 'param', data: 'dataset' }),
    ).rejects.toThrow(new NotFoundException('There is no such dataset.'));
    await expect(
      pipe.transform(BUILDER_DATASETS[0], { type: 'param' }),
    ).resolves.toBe(BUILDER_DATASETS[0]);
  });

  it('uses PaginationQuery on every list route', () => {
    for (const name of [
      'exportHistory',
      'backupList',
      'testList',
      'agencyBackupList',
      'agencyTestList',
    ] as const) {
      expect(route(name).types, name).toEqual([SessionUser, PaginationQuery]);
    }
  });
});

describe('DataRecoveryController handlers', () => {
  function build() {
    const exportsSvc = {
      export: vi
        .fn()
        .mockResolvedValue({ csv: 'a\n1\n', fileName: 'x.csv' }),
      history: vi.fn().mockResolvedValue('history'),
    };
    const backups = {
      list: vi.fn().mockResolvedValue('backups'),
      run: vi.fn().mockResolvedValue('backup'),
      tests: vi.fn().mockResolvedValue('tests'),
      test: vi.fn().mockResolvedValue('test'),
    };
    return {
      exportsSvc,
      backups,
      controller: new DataRecoveryController(
        exportsSvc as unknown as DataExportsService,
        backups as unknown as DataBackupsService,
      ),
    };
  }
  const query = new PaginationQuery();

  it('streams the export as a UTF-8 CSV attachment', async () => {
    const { controller, exportsSvc } = build();
    const q = new ExportQuery();
    const dataset = BUILDER_DATASETS[0];
    const file = await controller.exportCsv(USER, dataset, q);
    expect(exportsSvc.export).toHaveBeenCalledWith(USER, dataset, q);
    expect(file).toBeInstanceOf(StreamableFile);
    expect(file.getHeaders()).toMatchObject({
      type: 'text/csv; charset=utf-8',
      length: Buffer.byteLength('a\n1\n'),
    });
    expect(file.getHeaders().disposition).toContain('x.csv');
  });

  it('platform routes call the backups service without a scope argument', async () => {
    const { controller, backups, exportsSvc } = build();
    await expect(controller.exportHistory(USER, query)).resolves.toBe(
      'history',
    );
    expect(exportsSvc.history).toHaveBeenCalledWith(USER, query);
    await expect(controller.backupList(USER, query)).resolves.toBe('backups');
    expect(backups.list).toHaveBeenCalledWith(USER, query);
    await expect(controller.runBackup(USER)).resolves.toBe('backup');
    expect(backups.run).toHaveBeenCalledWith(USER);
    await expect(controller.testList(USER, query)).resolves.toBe('tests');
    expect(backups.tests).toHaveBeenCalledWith(USER, query);
    await expect(controller.runTest(USER, 'b-1')).resolves.toBe('test');
    expect(backups.test).toHaveBeenCalledWith(USER, 'b-1');
  });

  it('agency routes pass the AGENCY scope', async () => {
    const { controller, backups } = build();
    await controller.agencyBackupList(USER, query);
    expect(backups.list).toHaveBeenCalledWith(USER, query, 'AGENCY');
    await expect(controller.runAgencyBackup(USER)).resolves.toBe('backup');
    expect(backups.run).toHaveBeenCalledWith(USER, 'AGENCY');
    await controller.agencyTestList(USER, query);
    expect(backups.tests).toHaveBeenCalledWith(USER, query, 'AGENCY');
    await expect(controller.runAgencyTest(USER, 'b-2')).resolves.toBe('test');
    expect(backups.test).toHaveBeenCalledWith(USER, 'b-2', 'AGENCY');
  });
});
