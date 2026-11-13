import {
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import { PLATFORM_AGENCY_ID } from '@fa/shared';
import type { LimitsService } from '../limits/limits.service.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { RestoreTestDone } from './backup-file.js';
import { DataBackupsService } from './data-backups.service.js';

const fsMocks = vi.hoisted(() => ({
  mkdir: vi.fn(),
  rename: vi.fn(),
  rm: vi.fn(),
  stat: vi.fn(),
}));
vi.mock('node:fs/promises', () => fsMocks);

const fileMocks = vi.hoisted(() => ({
  writeBackup: vi.fn(),
  fileSha256: vi.fn(),
  restoreInScratch: vi.fn(),
}));
vi.mock('./backup-file.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./backup-file.js')>();
  return { ...actual, ...fileMocks };
});


const AGENCY = '00000000-0000-4000-8000-0000000000aa';
const operator = {
  id: 'u-op',
  role: 'BOSS' as const,
  agencyId: PLATFORM_AGENCY_ID,
  platformAdmin: true,
};
const agencyOwner = {
  id: 'u-own',
  role: 'BOSS' as const,
  agencyId: AGENCY,
  platformAdmin: false,
};
const PAGE = { page: 2, pageSize: 10 } as never;
const MANIFEST = [
  { name: 'a', rows: 2, checksum: '1' },
  { name: 'b', rows: 3, checksum: '2' },
];

function backupRow(over: Record<string, unknown> = {}) {
  return {
    id: 'bk-12345678',
    status: 'DONE',
    fileName: 'f.ndjson.gz',
    sizeBytes: 10,
    tableCount: 2,
    rowCount: 5,
    error: null,
    createdAt: new Date('2026-11-01T00:00:00Z'),
    finishedAt: new Date('2026-11-01T00:01:00Z'),
    createdBy: { name: 'Deepa' },
    tests: [] as { result: string; createdAt: Date }[],
    ...over,
  };
}

function setup() {
  const tx = {
    $executeRaw: vi.fn(),
    dataBackup: {
      findFirst: vi.fn().mockResolvedValue(null),
      create: vi.fn().mockResolvedValue({ id: 'bk-12345678' }),
    },
  };
  const db = {
    $transaction: vi.fn(),
    dataBackup: {
      findMany: vi.fn().mockResolvedValue([]),
      count: vi.fn().mockResolvedValue(0),
      findFirst: vi.fn(),
      findUniqueOrThrow: vi.fn().mockResolvedValue(backupRow()),
      update: vi.fn().mockResolvedValue({}),
    },
    restoreTest: {
      findMany: vi.fn().mockResolvedValue([]),
      count: vi.fn().mockResolvedValue(0),
      create: vi.fn(),
    },
  };
  db.$transaction.mockImplementation(async (arg: unknown) =>
    typeof arg === 'function'
      ? (arg as (t: unknown) => unknown)(tx)
      : Promise.all(arg as Promise<unknown>[]),
  );
  const config = {
    getOrThrow: vi.fn().mockReturnValue('/var/backups'),
  } as unknown as ConfigService;
  const limits = { assertWithin: vi.fn() };
  const service = new DataBackupsService(
    db as unknown as PrismaService,
    config,
    limits as unknown as LimitsService,
  );
  return { service, db, tx, limits };
}

beforeEach(() => {
  vi.clearAllMocks();
  fileMocks.writeBackup.mockResolvedValue(MANIFEST);
  fileMocks.fileSha256.mockResolvedValue('sha-ok');
  fsMocks.stat.mockResolvedValue({ size: 1234 });
  fsMocks.mkdir.mockResolvedValue(undefined);
  fsMocks.rename.mockResolvedValue(undefined);
  fsMocks.rm.mockResolvedValue(undefined);
});

describe('DataBackupsService scope guard', () => {
  it('lets only the platform operator list, run, list tests and test a platform backup', async () => {
    const { service } = setup();
    await expect(service.list(agencyOwner, PAGE)).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    await expect(service.run(agencyOwner)).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    await expect(service.tests(agencyOwner, PAGE)).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    await expect(service.test(agencyOwner, 'bk')).rejects.toBeInstanceOf(
      ForbiddenException,
    );
  });

  it('refuses a platform backup to an Owner of the platform agency who is not flagged platform admin', async () => {
    const { service } = setup();
    await expect(
      service.list({ ...operator, platformAdmin: false }, PAGE),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });
});

describe('list', () => {
  it('lists the caller agency platform backups, newest first, paged, with the last restore test', async () => {
    const { service, db } = setup();
    db.dataBackup.findMany.mockResolvedValue([
      backupRow({
        tests: [
          { result: 'PASSED', createdAt: new Date('2026-11-02T00:00:00Z') },
        ],
      }),
      backupRow({ id: 'bk-2', finishedAt: null }),
    ]);
    db.dataBackup.count.mockResolvedValue(11);
    const out = await service.list(operator, PAGE);
    expect(db.dataBackup.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { agencyId: PLATFORM_AGENCY_ID, scope: 'PLATFORM' },
        skip: 10,
        take: 10,
      }),
    );
    expect(out.total).toBe(11);
    expect(out.page).toBe(2);
    expect(out.items[0].lastTest).toEqual({
      result: 'PASSED',
      at: '2026-11-02T00:00:00.000Z',
    });
    expect(out.items[0].byName).toBe('Deepa');
    expect(out.items[1].lastTest).toBeNull();
    expect(out.items[1].finishedAt).toBeNull();
  });

  it('lets an agency Owner list AGENCY backups of their own agency only', async () => {
    const { service, db } = setup();
    await service.list(agencyOwner, PAGE, 'AGENCY');
    expect(db.dataBackup.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { agencyId: AGENCY, scope: 'AGENCY' },
      }),
    );
  });
});

describe('run', () => {
  it('refuses a second backup while one is running (409) and does not create a row', async () => {
    const { service, tx } = setup();
    tx.dataBackup.findFirst.mockResolvedValue({ id: 'running' });
    await expect(service.run(operator)).rejects.toBeInstanceOf(
      ConflictException,
    );
    expect(tx.dataBackup.create).not.toHaveBeenCalled();
    expect(tx.dataBackup.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          scope: 'PLATFORM',
          status: 'RUNNING',
        }),
      }),
    );
  });

  it('writes the file under BACKUP_DIR, records size, hash, manifest totals and returns the finished row', async () => {
    const { service, db, tx, limits } = setup();
    const out = await service.run(operator);
    expect(limits.assertWithin).not.toHaveBeenCalled();
    expect(tx.dataBackup.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: {
          status: 'RUNNING',
          scope: 'PLATFORM',
          agencyId: PLATFORM_AGENCY_ID,
          createdById: 'u-op',
        },
      }),
    );
    expect(fsMocks.mkdir).toHaveBeenCalledWith('/var/backups', {
      recursive: true,
      mode: 0o700,
    });
    const written = fileMocks.writeBackup.mock.calls[0];
    expect(String(written[1])).toMatch(
      /^\/var\/backups\/backup-.*-bk-12345\.ndjson\.gz\.part$/,
    );
    expect(written[2]).toBeUndefined();
    expect(fsMocks.rename).toHaveBeenCalledOnce();
    const update = db.dataBackup.update.mock.calls[0][0];
    expect(update.where).toEqual({ id: 'bk-12345678' });
    expect(update.data).toMatchObject({
      status: 'DONE',
      sizeBytes: 1234,
      sha256: 'sha-ok',
      tableCount: 2,
      rowCount: 5,
      tables: MANIFEST,
    });
    expect(out.id).toBe('bk-12345678');
  });

  it('for an AGENCY backup checks the storage limit and filters rows by that agency', async () => {
    const { service, tx, limits } = setup();
    await service.run(agencyOwner, 'AGENCY');
    expect(limits.assertWithin).toHaveBeenCalledWith(
      tx,
      AGENCY,
      'STORAGE_BYTES',
      1,
    );
    expect(tx.dataBackup.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ agencyId: AGENCY, scope: 'AGENCY' }),
      }),
    );
    expect(fileMocks.writeBackup.mock.calls[0][2]).toBe(AGENCY);
  });

  it('answers a FAILED row with a plain sentence, removes the partial file and never leaks the error text', async () => {
    const { service, db } = setup();
    fileMocks.writeBackup.mockRejectedValue(new Error('disk full secret-path'));
    await service.run(operator);
    expect(fsMocks.rm).toHaveBeenCalledWith(expect.stringMatching(/\.part$/), {
      force: true,
    });
    const data = db.dataBackup.update.mock.calls[0][0].data;
    expect(data.status).toBe('FAILED');
    expect(data.error).toBe(
      'The backup could not be written. The server log has the reason.',
    );
    expect(JSON.stringify(data)).not.toContain('secret-path');
  });

  it('survives a non-Error throw too', async () => {
    const { service, db } = setup();
    fileMocks.writeBackup.mockRejectedValue('boom');
    await service.run(operator);
    expect(db.dataBackup.update.mock.calls[0][0].data.status).toBe('FAILED');
  });
});

describe('tests', () => {
  it('lists restore tests through the backup agency and scope', async () => {
    const { service, db } = setup();
    db.restoreTest.findMany.mockResolvedValue([
      {
        id: 't1',
        backupId: 'bk',
        result: 'FAILED',
        tablesChecked: 2,
        rowsRestored: 4,
        problems: ['x'],
        createdAt: new Date('2026-11-03T00:00:00Z'),
        backup: { createdAt: new Date('2026-11-01T00:00:00Z') },
        createdBy: { name: 'Deepa' },
      },
    ]);
    db.restoreTest.count.mockResolvedValue(1);
    const out = await service.tests(agencyOwner, PAGE, 'AGENCY');
    expect(db.restoreTest.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { backup: { agencyId: AGENCY, scope: 'AGENCY' } },
      }),
    );
    expect(out.items[0]).toMatchObject({
      backupCreatedAt: '2026-11-01T00:00:00.000Z',
      problems: ['x'],
      byName: 'Deepa',
    });
  });
});

describe('test (restore test)', () => {
  const finished = {
    id: 'bk',
    status: 'DONE',
    fileName: 'f.gz',
    sha256: 'sha-ok',
    tables: MANIFEST,
    createdAt: new Date('2026-11-01T00:00:00Z'),
  };
  const testRow = (over: Record<string, unknown> = {}) => ({
    id: 't1',
    backupId: 'bk',
    result: 'PASSED',
    tablesChecked: 2,
    rowsRestored: 0,
    problems: [] as string[],
    createdAt: new Date('2026-11-03T00:00:00Z'),
    createdBy: { name: 'Deepa' },
    ...over,
  });

  it('answers 404 for a backup that is not in the caller agency and scope', async () => {
    const { service, db } = setup();
    db.dataBackup.findFirst.mockResolvedValue(null);
    await expect(service.test(operator, 'bk')).rejects.toBeInstanceOf(
      NotFoundException,
    );
    expect(db.dataBackup.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'bk', agencyId: PLATFORM_AGENCY_ID, scope: 'PLATFORM' },
      }),
    );
  });

  it.each([
    ['not done', { status: 'RUNNING' }],
    ['without a file', { fileName: null }],
    ['without a hash', { sha256: null }],
  ])('answers 409 for a backup that is %s', async (_n, over) => {
    const { service, db } = setup();
    db.dataBackup.findFirst.mockResolvedValue({ ...finished, ...over });
    await expect(service.test(operator, 'bk')).rejects.toBeInstanceOf(
      ConflictException,
    );
  });

  it('records a FAILED test when the file is missing', async () => {
    const { service, db } = setup();
    db.dataBackup.findFirst.mockResolvedValue(finished);
    fileMocks.fileSha256.mockRejectedValue(new Error('ENOENT'));
    db.restoreTest.create.mockResolvedValue(testRow({ result: 'FAILED' }));
    await service.test(operator, 'bk');
    expect(db.restoreTest.create.mock.calls[0][0].data).toMatchObject({
      result: 'FAILED',
      problems: ['The backup file is missing from the backup folder.'],
      rowsRestored: 0,
      tablesChecked: 2,
      createdById: 'u-op',
    });
    expect(fileMocks.restoreInScratch).not.toHaveBeenCalled();
  });

  it('records a FAILED test when the file hash changed and does not read the file back', async () => {
    const { service, db } = setup();
    db.dataBackup.findFirst.mockResolvedValue(finished);
    fileMocks.fileSha256.mockResolvedValue('other');
    db.restoreTest.create.mockResolvedValue(testRow({ result: 'FAILED' }));
    await service.test(operator, 'bk');
    expect(db.restoreTest.create.mock.calls[0][0].data.problems).toEqual([
      'The backup file has changed since it was written: its hash differs.',
    ]);
    expect(fileMocks.restoreInScratch).not.toHaveBeenCalled();
  });

  it('records PASSED with the restored row count when the scratch restore finds no problem', async () => {
    const { service, db } = setup();
    db.dataBackup.findFirst.mockResolvedValue(finished);
    fileMocks.restoreInScratch.mockRejectedValue(new RestoreTestDone(5, []));
    db.restoreTest.create.mockResolvedValue(testRow({ rowsRestored: 5 }));
    const out = await service.test(operator, 'bk');
    expect(db.restoreTest.create.mock.calls[0][0].data).toMatchObject({
      result: 'PASSED',
      rowsRestored: 5,
      problems: [],
    });
    expect(out.backupCreatedAt).toBe('2026-11-01T00:00:00.000Z');
    expect(out.byName).toBe('Deepa');
  });

  it('records FAILED with the problems the scratch restore found and passes the agency for an AGENCY test', async () => {
    const { service, db } = setup();
    db.dataBackup.findFirst.mockResolvedValue(finished);
    fileMocks.restoreInScratch.mockRejectedValue(
      new RestoreTestDone(4, ['a: 1 rows came back']),
    );
    db.restoreTest.create.mockResolvedValue(testRow({ result: 'FAILED' }));
    await service.test(agencyOwner, 'bk', 'AGENCY');
    expect(db.restoreTest.create.mock.calls[0][0].data).toMatchObject({
      result: 'FAILED',
      problems: ['a: 1 rows came back'],
    });
    expect(fileMocks.restoreInScratch.mock.calls[0][3]).toBe(AGENCY);
  });

  it('hides an unexpected restore error behind a plain sentence', async () => {
    const { service, db } = setup();
    db.dataBackup.findFirst.mockResolvedValue(finished);
    fileMocks.restoreInScratch.mockRejectedValue(
      new Error('pg: relation secret'),
    );
    db.restoreTest.create.mockResolvedValue(testRow({ result: 'FAILED' }));
    await service.test(operator, 'bk');
    const data = db.restoreTest.create.mock.calls[0][0].data;
    expect(data.problems).toEqual([
      'The file could not be read back. The server log has the reason.',
    ]);
    expect(JSON.stringify(data)).not.toContain('secret');
  });

  it('hides a non-Error restore failure the same way', async () => {
    const { service, db } = setup();
    db.dataBackup.findFirst.mockResolvedValue(finished);
    fileMocks.restoreInScratch.mockRejectedValue('x');
    db.restoreTest.create.mockResolvedValue(testRow({ result: 'FAILED' }));
    await service.test(operator, 'bk');
    expect(db.restoreTest.create.mock.calls[0][0].data.result).toBe('FAILED');
  });
});
