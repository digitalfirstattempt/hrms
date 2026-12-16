import {
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import { DATA_BACKUP_STALE_MINUTES, PLATFORM_AGENCY_ID } from '@fa/shared';
import type { LimitsService } from '../limits/limits.service.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { PaginationQuery } from '../common/pagination.query.js';
import { RestoreTestDone } from './backup-file.js';
import { DataBackupsService } from './data-backups.service.js';

const fs = vi.hoisted(() => ({
  mkdir: vi.fn(),
  rename: vi.fn(),
  rm: vi.fn(),
  stat: vi.fn(),
}));
vi.mock('node:fs/promises', () => fs);

const file = vi.hoisted(() => ({
  writeBackup: vi.fn(),
  fileSha256: vi.fn(),
  restoreInScratch: vi.fn(),
}));
vi.mock('./backup-file.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./backup-file.js')>()),
  ...file,
}));

const OPERATOR = {
  id: 'op-1',
  role: 'BOSS' as const,
  agencyId: PLATFORM_AGENCY_ID,
  platformAdmin: true,
};
const OWNER = {
  id: 'own-1',
  role: 'BOSS' as const,
  agencyId: 'a1',
  platformAdmin: false,
};
const NOW = new Date('2026-12-06T10:00:00.000Z');
const PLATFORM_ONLY =
  'Backups copy the whole platform, so only the platform operator can take and test them.';

const query = (page = 1, pageSize = 20) =>
  Object.assign(new PaginationQuery(), { page, pageSize });

const backupRow = (over: Record<string, unknown> = {}) => ({
  id: 'b1234567-aaaa-4bbb-8ccc-000000000000',
  status: 'DONE',
  fileName: 'f.ndjson.gz',
  sizeBytes: 100,
  tableCount: 2,
  rowCount: 7,
  error: null,
  createdAt: NOW,
  finishedAt: NOW,
  createdBy: { name: 'Deepa' },
  tests: [],
  ...over,
});

function setup() {
  const tx = {
    $executeRaw: vi.fn().mockResolvedValue(1),
    dataBackup: {
      findFirst: vi.fn().mockResolvedValue(null),
      create: vi
        .fn()
        .mockResolvedValue({ id: 'b1234567-aaaa-4bbb-8ccc-000000000000' }),
    },
  };
  const prisma = {
    $transaction: vi.fn((arg: unknown) =>
      Array.isArray(arg)
        ? Promise.all(arg)
        : (arg as (t: typeof tx) => unknown)(tx),
    ),
    dataBackup: {
      findMany: vi.fn().mockResolvedValue([]),
      count: vi.fn().mockResolvedValue(0),
      findFirst: vi.fn(),
      update: vi.fn().mockResolvedValue({}),
      findUniqueOrThrow: vi.fn().mockResolvedValue(backupRow()),
    },
    restoreTest: {
      findMany: vi.fn().mockResolvedValue([]),
      count: vi.fn().mockResolvedValue(0),
      create: vi.fn(),
    },
  };
  const config = {
    getOrThrow: vi.fn().mockReturnValue('/tmp/backups'),
  };
  const limits = { assertWithin: vi.fn().mockResolvedValue(undefined) };
  const service = new DataBackupsService(
    prisma as unknown as PrismaService,
    config as unknown as ConfigService,
    limits as unknown as LimitsService,
  );
  const logger = vi
    .spyOn(
      (service as unknown as { logger: { error: () => void } }).logger,
      'error',
    )
    .mockImplementation(() => undefined);
  return { service, prisma, tx, config, limits, logger };
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  fs.mkdir.mockResolvedValue(undefined);
  fs.rename.mockResolvedValue(undefined);
  fs.rm.mockResolvedValue(undefined);
  fs.stat.mockResolvedValue({ size: 2048 });
  file.fileSha256.mockResolvedValue('sha-1');
});
afterEach(() => vi.useRealTimers());

describe('list', () => {
  it('refuses the platform scope to a non-operator before any query', async () => {
    const { service, prisma } = setup();
    await expect(service.list(OWNER, query())).rejects.toThrow(
      new ForbiddenException(PLATFORM_ONLY),
    );
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('refuses the platform scope to an Owner flagged operator in another agency', async () => {
    const { service } = setup();
    await expect(
      service.list({ ...OWNER, platformAdmin: true }, query()),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('refuses the platform scope to a platform-agency Manager', async () => {
    const { service } = setup();
    await expect(
      service.list({ ...OPERATOR, role: 'MANAGER' as never }, query()),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('filters an agency list by the caller agency and scope and pages it', async () => {
    const { service, prisma } = setup();
    prisma.dataBackup.findMany.mockResolvedValue([
      backupRow({
        finishedAt: null,
        tests: [{ result: 'PASSED', createdAt: NOW }],
      }),
    ]);
    prisma.dataBackup.count.mockResolvedValue(21);

    const page = await service.list(OWNER, query(2, 10), 'AGENCY');

    const where = { agencyId: 'a1', scope: 'AGENCY' };
    expect(prisma.dataBackup.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where,
        orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
        skip: 10,
        take: 10,
      }),
    );
    expect(prisma.dataBackup.count).toHaveBeenCalledWith({ where });
    expect(page.total).toBe(21);
    expect(page.page).toBe(2);
    expect(page.pageSize).toBe(10);
    expect(page.items[0]).toMatchObject({
      byName: 'Deepa',
      createdAt: NOW.toISOString(),
      finishedAt: null,
      lastTest: { result: 'PASSED', at: NOW.toISOString() },
    });
  });

  it('lets the operator list platform backups, with no last test when there are none', async () => {
    const { service, prisma } = setup();
    prisma.dataBackup.findMany.mockResolvedValue([backupRow()]);
    const page = await service.list(OPERATOR, query());
    expect(prisma.dataBackup.count).toHaveBeenCalledWith({
      where: { agencyId: PLATFORM_AGENCY_ID, scope: 'PLATFORM' },
    });
    expect(page.items[0]?.lastTest).toBeNull();
    expect(page.items[0]?.finishedAt).toBe(NOW.toISOString());
  });

  it('returns no items and the real total for a page past the end', async () => {
    const { service, prisma } = setup();
    prisma.dataBackup.count.mockResolvedValue(42);
    await expect(service.list(OPERATOR, query(9, 20))).resolves.toEqual({
      items: [],
      total: 42,
      page: 9,
      pageSize: 20,
    });
  });
});

describe('run', () => {
  it('refuses a non-operator on the platform scope before any transaction', async () => {
    const { service, prisma } = setup();
    await expect(service.run(OWNER)).rejects.toThrow(
      new ForbiddenException(PLATFORM_ONLY),
    );
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('takes the global lock, writes the backup and marks the row DONE', async () => {
    const { service, prisma, tx, limits } = setup();
    file.writeBackup.mockResolvedValue([
      { name: 'clients', rows: 3, checksum: '9' },
      { name: 'users', rows: 4, checksum: '7' },
    ]);

    const result = await service.run(OPERATOR);

    const lock = tx.$executeRaw.mock.calls[0] as [string[], string];
    expect(lock[1]).toBe('data_backup');
    expect(tx.dataBackup.findFirst).toHaveBeenCalledWith({
      where: {
        scope: 'PLATFORM',
        status: 'RUNNING',
        createdAt: {
          gt: new Date(NOW.getTime() - DATA_BACKUP_STALE_MINUTES * 60_000),
        },
      },
      select: { id: true },
    });
    expect(limits.assertWithin).not.toHaveBeenCalled();
    expect(tx.dataBackup.create).toHaveBeenCalledWith({
      data: {
        status: 'RUNNING',
        scope: 'PLATFORM',
        agencyId: PLATFORM_AGENCY_ID,
        createdById: 'op-1',
      },
      select: { id: true },
    });
    expect(fs.mkdir).toHaveBeenCalledWith('/tmp/backups', {
      recursive: true,
      mode: 0o700,
    });
    // The whole platform is read, no agency filter.
    expect(file.writeBackup).toHaveBeenCalledWith(
      tx,
      expect.stringMatching(
        /^\/tmp\/backups\/backup-.*-b1234567\.ndjson\.gz\.part$/,
      ),
      undefined,
    );
    const update = prisma.dataBackup.update.mock.calls[0]?.[0] as {
      where: unknown;
      data: Record<string, unknown>;
    };
    expect(update.where).toEqual({
      id: 'b1234567-aaaa-4bbb-8ccc-000000000000',
    });
    expect(update.data).toMatchObject({
      status: 'DONE',
      fileName: expect.stringMatching(/^backup-.*-b1234567\.ndjson\.gz$/),
      sizeBytes: 2048,
      sha256: 'sha-1',
      tableCount: 2,
      rowCount: 7,
      tables: [
        { name: 'clients', rows: 3, checksum: '9' },
        { name: 'users', rows: 4, checksum: '7' },
      ],
      finishedAt: NOW,
    });
    expect(fs.rename).toHaveBeenCalledTimes(1);
    expect(prisma.dataBackup.findUniqueOrThrow).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'b1234567-aaaa-4bbb-8ccc-000000000000' },
      }),
    );
    expect(result.id).toBe('b1234567-aaaa-4bbb-8ccc-000000000000');
  });

  it('refuses to start while another backup is running, with no row and no file', async () => {
    const { service, tx, prisma } = setup();
    tx.dataBackup.findFirst.mockResolvedValue({ id: 'x' });

    await expect(service.run(OPERATOR)).rejects.toThrow(
      new ConflictException(
        'A backup is already running. Wait for it to finish.',
      ),
    );
    expect(tx.dataBackup.create).not.toHaveBeenCalled();
    expect(file.writeBackup).not.toHaveBeenCalled();
    expect(prisma.dataBackup.update).not.toHaveBeenCalled();
  });

  it('only counts a RUNNING row newer than the stale window', async () => {
    const { service, tx } = setup();
    file.writeBackup.mockResolvedValue([]);
    await service.run(OPERATOR);
    const [[arg]] = tx.dataBackup.findFirst.mock.calls as unknown as [
      [{ where: { createdAt: { gt: Date } } }],
    ];
    const where = arg.where;
    expect(where.createdAt.gt.getTime()).toBe(NOW.getTime() - 30 * 60_000);
  });

  it('locks per agency, checks the storage limit and filters the dump for an agency backup', async () => {
    const { service, tx, limits } = setup();
    file.writeBackup.mockResolvedValue([
      { name: 'clients', rows: 1, checksum: '1' },
    ]);

    await service.run(OWNER, 'AGENCY');

    expect((tx.$executeRaw.mock.calls[0] as [string[], string])[1]).toBe(
      'data_backup:a1',
    );
    expect(tx.dataBackup.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          agencyId: 'a1',
          scope: 'AGENCY',
          status: 'RUNNING',
        }),
      }),
    );
    expect(limits.assertWithin).toHaveBeenCalledWith(
      tx,
      'a1',
      'STORAGE_BYTES',
      1,
    );
    expect(tx.dataBackup.create).toHaveBeenCalledWith({
      data: {
        status: 'RUNNING',
        scope: 'AGENCY',
        agencyId: 'a1',
        createdById: 'own-1',
      },
      select: { id: true },
    });
    expect(file.writeBackup).toHaveBeenCalledWith(tx, expect.any(String), 'a1');
  });

  it('writes no row when a full agency fails the storage limit, and passes the error on unchanged', async () => {
    const { service, tx, limits } = setup();
    const full = new ConflictException('Storage is full.');
    limits.assertWithin.mockRejectedValue(full);

    await expect(service.run(OWNER, 'AGENCY')).rejects.toBe(full);
    expect(tx.dataBackup.create).not.toHaveBeenCalled();
    expect(file.writeBackup).not.toHaveBeenCalled();
  });

  it('records a failed write as FAILED with a generic sentence and returns the row', async () => {
    const { service, prisma, logger } = setup();
    file.writeBackup.mockRejectedValue(new Error('disk full'));
    prisma.dataBackup.findUniqueOrThrow.mockResolvedValue(
      backupRow({ status: 'FAILED', error: 'x' }),
    );

    const result = await service.run(OPERATOR);

    expect(logger).toHaveBeenCalledWith(
      'Backup b1234567-aaaa-4bbb-8ccc-000000000000 failed',
      expect.stringContaining('disk full'),
    );
    expect(prisma.dataBackup.update).toHaveBeenCalledWith({
      where: { id: 'b1234567-aaaa-4bbb-8ccc-000000000000' },
      data: {
        status: 'FAILED',
        error:
          'The backup could not be written. The server log has the reason.',
        finishedAt: NOW,
      },
    });
    expect(fs.rename).not.toHaveBeenCalled();
    expect(result.status).toBe('FAILED');
    expect(JSON.stringify(result)).not.toContain('disk full');
  });

  it('removes the partial file and the final file of a backup that failed', async () => {
    const { service } = setup();
    file.writeBackup.mockRejectedValue(new Error('disk full'));
    await service.run(OPERATOR);
    const removed = fs.rm.mock.calls.map((c) => c[0] as string);
    expect(removed).toHaveLength(2);
    expect(removed.some((p) => p.endsWith('.ndjson.gz.part'))).toBe(true);
    expect(removed.some((p) => p.endsWith('.ndjson.gz'))).toBe(true);
    expect(fs.rm).toHaveBeenCalledWith(expect.any(String), { force: true });
  });

  it('deletes the finished file when the DONE update fails after the rename (it would count as storage with no row)', async () => {
    const { service, prisma } = setup();
    file.writeBackup.mockResolvedValue([]);
    prisma.dataBackup.update
      .mockRejectedValueOnce(new Error('db down'))
      .mockResolvedValueOnce({});

    await service.run(OPERATOR);

    expect(fs.rename).toHaveBeenCalledTimes(1);
    const renamedTo = fs.rename.mock.calls[0]?.[1] as string;
    expect(fs.rm).toHaveBeenCalledWith(renamedTo, { force: true });
    expect(prisma.dataBackup.update).toHaveBeenLastCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ status: 'FAILED' }),
      }),
    );
  });
});

describe('run cleanup after a failure', () => {
  it('still marks the row FAILED and returns it when removing the files fails', async () => {
    const { service, prisma, logger } = setup();
    file.writeBackup.mockRejectedValue(new Error('disk full'));
    fs.rm.mockRejectedValue(new Error('EPERM'));
    prisma.dataBackup.findUniqueOrThrow.mockResolvedValue(
      backupRow({ status: 'FAILED', error: 'x' }),
    );

    const result = await service.run(OPERATOR);

    expect(prisma.dataBackup.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ status: 'FAILED' }),
      }),
    );
    expect(result.status).toBe('FAILED');
    expect(logger).toHaveBeenCalledWith(expect.stringContaining('Error'));
  });
});

describe('tests', () => {
  it('refuses the platform scope to a non-operator', async () => {
    const { service } = setup();
    await expect(service.tests(OWNER, query())).rejects.toBeInstanceOf(
      ForbiddenException,
    );
  });

  it('lists restore tests through the backup agency and scope', async () => {
    const { service, prisma } = setup();
    prisma.restoreTest.findMany.mockResolvedValue([
      {
        id: 't1',
        backupId: 'b1',
        result: 'PASSED',
        tablesChecked: 2,
        rowsRestored: 7,
        problems: [],
        createdAt: NOW,
        backup: { createdAt: new Date('2026-12-01T00:00:00.000Z') },
        createdBy: { name: 'Deepa' },
      },
    ]);
    prisma.restoreTest.count.mockResolvedValue(11);

    const page = await service.tests(OWNER, query(2, 10), 'AGENCY');

    const where = { backup: { agencyId: 'a1', scope: 'AGENCY' } };
    expect(prisma.restoreTest.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where,
        orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
        skip: 10,
        take: 10,
      }),
    );
    expect(prisma.restoreTest.count).toHaveBeenCalledWith({ where });
    expect(page).toEqual({
      items: [
        {
          id: 't1',
          backupId: 'b1',
          backupCreatedAt: '2026-12-01T00:00:00.000Z',
          result: 'PASSED',
          tablesChecked: 2,
          rowsRestored: 7,
          problems: [],
          byName: 'Deepa',
          createdAt: NOW.toISOString(),
        },
      ],
      total: 11,
      page: 2,
      pageSize: 10,
    });
  });
});

describe('test', () => {
  const DONE = {
    id: 'b1',
    status: 'DONE',
    fileName: 'f.ndjson.gz',
    sha256: 'sha-1',
    tables: [{ name: 'clients', rows: 3, checksum: '9' }],
    createdAt: new Date('2026-12-01T00:00:00.000Z'),
  };
  const created = (over: Record<string, unknown> = {}) => ({
    id: 't1',
    backupId: 'b1',
    result: 'PASSED',
    tablesChecked: 1,
    rowsRestored: 0,
    problems: [],
    createdAt: NOW,
    createdBy: { name: 'Deepa' },
    ...over,
  });
  const arrange = (backup: unknown = DONE) => {
    const s = setup();
    s.prisma.dataBackup.findFirst.mockResolvedValue(backup);
    s.prisma.restoreTest.create.mockImplementation(
      (args: { data: Record<string, unknown> }) =>
        Promise.resolve(created(args.data)),
    );
    return s;
  };
  const written = (s: ReturnType<typeof setup>) => {
    const [[arg]] = s.prisma.restoreTest.create.mock.calls as unknown as [
      [{ data: Record<string, unknown> }],
    ];
    return arg.data;
  };

  it('refuses the platform scope to a non-operator before any read', async () => {
    const { service, prisma } = arrange();
    await expect(service.test(OWNER, 'b1')).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    expect(prisma.dataBackup.findFirst).not.toHaveBeenCalled();
  });

  it('is 404 for a backup outside the caller agency or scope', async () => {
    const s = arrange(null);
    await expect(s.service.test(OWNER, 'b9', 'AGENCY')).rejects.toThrow(
      new NotFoundException('There is no such backup.'),
    );
    expect(s.prisma.dataBackup.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'b9', agencyId: 'a1', scope: 'AGENCY' },
      }),
    );
    expect(s.prisma.restoreTest.create).not.toHaveBeenCalled();
  });

  it.each([
    ['not finished', { status: 'RUNNING' }],
    ['without a file name', { fileName: null }],
    ['without a hash', { sha256: null }],
    ['failed', { status: 'FAILED' }],
  ])('is 409 for a backup that is %s', async (_label, over) => {
    const s = arrange({ ...DONE, ...over });
    await expect(s.service.test(OPERATOR, 'b1')).rejects.toThrow(
      new ConflictException('Only a finished backup can be tested.'),
    );
    expect(s.prisma.restoreTest.create).not.toHaveBeenCalled();
    expect(file.fileSha256).not.toHaveBeenCalled();
  });

  it('records FAILED when the file is missing from the backup folder', async () => {
    const s = arrange();
    file.fileSha256.mockRejectedValue(
      Object.assign(new Error('nope'), { code: 'ENOENT' }),
    );

    const result = await s.service.test(OPERATOR, 'b1');

    expect(file.fileSha256).toHaveBeenCalledWith('/tmp/backups/f.ndjson.gz');
    expect(s.prisma.$transaction).not.toHaveBeenCalled();
    expect(written(s)).toEqual({
      backupId: 'b1',
      result: 'FAILED',
      tablesChecked: 1,
      rowsRestored: 0,
      problems: ['The backup file is missing from the backup folder.'],
      createdById: 'op-1',
    });
    expect(result.result).toBe('FAILED');
  });

  it('records FAILED when the hash no longer matches and does not restore', async () => {
    const s = arrange();
    file.fileSha256.mockResolvedValue('other');

    await s.service.test(OPERATOR, 'b1');

    expect(file.restoreInScratch).not.toHaveBeenCalled();
    expect(written(s)).toMatchObject({
      result: 'FAILED',
      rowsRestored: 0,
      problems: [
        'The backup file has changed since it was written: its hash differs.',
      ],
    });
  });

  it('restores a platform backup with no agency filter and records PASSED', async () => {
    const s = arrange();
    file.restoreInScratch.mockRejectedValue(new RestoreTestDone(5, []));

    const result = await s.service.test(OPERATOR, 'b1');

    expect(file.restoreInScratch).toHaveBeenCalledWith(
      expect.anything(),
      '/tmp/backups/f.ndjson.gz',
      DONE.tables,
      undefined,
    );
    expect(s.prisma.dataBackup.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'b1', agencyId: PLATFORM_AGENCY_ID, scope: 'PLATFORM' },
      }),
    );
    expect(written(s)).toMatchObject({
      result: 'PASSED',
      rowsRestored: 5,
      problems: [],
      tablesChecked: 1,
    });
    expect(result).toEqual({
      id: 't1',
      backupId: 'b1',
      backupCreatedAt: '2026-12-01T00:00:00.000Z',
      result: 'PASSED',
      tablesChecked: 1,
      rowsRestored: 5,
      problems: [],
      byName: 'Deepa',
      createdAt: NOW.toISOString(),
    });
  });

  it('passes the caller agency to the restore of an agency backup', async () => {
    const s = arrange();
    file.restoreInScratch.mockRejectedValue(new RestoreTestDone(1, []));
    await s.service.test(OWNER, 'b1', 'AGENCY');
    expect(file.restoreInScratch).toHaveBeenCalledWith(
      expect.anything(),
      expect.any(String),
      DONE.tables,
      'a1',
    );
  });

  it('maps the problems of a finished restore to FAILED and keeps the count', async () => {
    const s = arrange();
    const problems = ['clients: 2 rows came back, the backup holds 3.'];
    file.restoreInScratch.mockRejectedValue(new RestoreTestDone(2, problems));

    await s.service.test(OPERATOR, 'b1');

    expect(written(s)).toMatchObject({
      result: 'FAILED',
      rowsRestored: 2,
      problems,
    });
  });

  it('turns an unexpected restore error into a generic FAILED problem and logs the stack', async () => {
    const s = arrange();
    file.restoreInScratch.mockRejectedValue(new Error('boom'));

    const result = await s.service.test(OPERATOR, 'b1');

    expect(s.logger).toHaveBeenCalledWith(
      'Restore test of b1 failed',
      expect.stringContaining('boom'),
    );
    expect(written(s)).toMatchObject({
      result: 'FAILED',
      rowsRestored: 0,
      problems: [
        'The file could not be read back. The server log has the reason.',
      ],
    });
    expect(JSON.stringify(result)).not.toContain('boom');
  });

  it('records PASSED with zero rows when the manifest is empty', async () => {
    const s = arrange({ ...DONE, tables: [] });
    file.restoreInScratch.mockRejectedValue(new RestoreTestDone(0, []));
    await s.service.test(OPERATOR, 'b1');
    expect(written(s)).toMatchObject({
      result: 'PASSED',
      tablesChecked: 0,
      rowsRestored: 0,
    });
  });
});

describe('run edge cases', () => {
  it('blocks an agency run only by that agency RUNNING row of the AGENCY scope', async () => {
    const { service, tx } = setup();
    tx.dataBackup.findFirst.mockResolvedValue({ id: 'x' });

    await expect(service.run(OWNER, 'AGENCY')).rejects.toThrow(
      new ConflictException(
        'A backup is already running. Wait for it to finish.',
      ),
    );
    expect(tx.dataBackup.findFirst).toHaveBeenCalledWith({
      where: {
        agencyId: 'a1',
        scope: 'AGENCY',
        status: 'RUNNING',
        createdAt: {
          gt: new Date(NOW.getTime() - DATA_BACKUP_STALE_MINUTES * 60_000),
        },
      },
      select: { id: true },
    });
    expect(tx.dataBackup.create).not.toHaveBeenCalled();
    expect(file.writeBackup).not.toHaveBeenCalled();
  });

  it('starts when no RUNNING row is inside the stale window (an older one is not returned)', async () => {
    const { service, tx, prisma } = setup();
    tx.dataBackup.findFirst.mockResolvedValue(null);
    file.writeBackup.mockResolvedValue([]);

    await service.run(OPERATOR);

    expect(tx.dataBackup.create).toHaveBeenCalledTimes(1);
    expect(prisma.dataBackup.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ status: 'DONE' }),
      }),
    );
  });

  it('fails on a missing BACKUP_DIR before any row is written (no RUNNING row left behind)', async () => {
    const { service, config, prisma, tx } = setup();
    config.getOrThrow.mockImplementation(() => {
      throw new Error('Configuration key "BACKUP_DIR" does not exist');
    });

    await expect(service.run(OPERATOR)).rejects.toThrow('BACKUP_DIR');

    expect(prisma.$transaction).not.toHaveBeenCalled();
    expect(tx.dataBackup.create).not.toHaveBeenCalled();
    expect(file.writeBackup).not.toHaveBeenCalled();
  });

  it('records a mkdir failure as FAILED with the generic sentence and writes nothing', async () => {
    const { service, prisma, logger } = setup();
    fs.mkdir.mockRejectedValue(
      Object.assign(new Error('EACCES: permission denied'), {
        code: 'EACCES',
      }),
    );
    prisma.dataBackup.findUniqueOrThrow.mockResolvedValue(
      backupRow({
        status: 'FAILED',
        error:
          'The backup could not be written. The server log has the reason.',
      }),
    );

    const result = await service.run(OPERATOR);

    expect(file.writeBackup).not.toHaveBeenCalled();
    expect(fs.rename).not.toHaveBeenCalled();
    expect(logger).toHaveBeenCalledTimes(1);
    expect(prisma.dataBackup.update).toHaveBeenCalledWith({
      where: { id: 'b1234567-aaaa-4bbb-8ccc-000000000000' },
      data: {
        status: 'FAILED',
        error:
          'The backup could not be written. The server log has the reason.',
        finishedAt: NOW,
      },
    });
    expect(result.error).toBe(
      'The backup could not be written. The server log has the reason.',
    );
    expect(JSON.stringify(result)).not.toContain('EACCES');
  });

  it('passes on the ORIGINAL error when the FAILED row itself cannot be written, after the files are removed', async () => {
    const { service, prisma } = setup();
    const original = new Error('disk full');
    file.writeBackup.mockRejectedValue(original);
    prisma.dataBackup.update.mockRejectedValue(new Error('db down'));

    await expect(service.run(OPERATOR)).rejects.toBe(original);

    expect(fs.rm).toHaveBeenCalledTimes(2);
    expect(prisma.dataBackup.findUniqueOrThrow).not.toHaveBeenCalled();
  });
});

describe('list scope for the operator on AGENCY', () => {
  it('reads the operator own agency rows of the AGENCY scope', async () => {
    const { service, prisma } = setup();
    await service.list(OPERATOR, query(), 'AGENCY');
    expect(prisma.dataBackup.count).toHaveBeenCalledWith({
      where: { agencyId: PLATFORM_AGENCY_ID, scope: 'AGENCY' },
    });
  });
});

describe('backup response mapping', () => {
  it('returns a stored error sentence unchanged', async () => {
    const { service, prisma } = setup();
    prisma.dataBackup.findMany.mockResolvedValue([
      backupRow({
        status: 'FAILED',
        error: 'The backup could not be written.',
      }),
    ]);
    const page = await service.list(OPERATOR, query());
    expect(page.items[0]).toMatchObject({
      status: 'FAILED',
      error: 'The backup could not be written.',
    });
  });
});

describe('test with a damaged backup row', () => {
  const base = {
    id: 'b1',
    status: 'DONE',
    fileName: 'f.ndjson.gz',
    sha256: 'sha-1',
    createdAt: new Date('2026-12-01T00:00:00.000Z'),
  };

  it.each([
    ['null', null],
    ['an object', { name: 'clients' }],
    ['a string', 'clients'],
  ])(
    'records FAILED with a clear problem when the table list is %s, and does not restore',
    async (_label, tables) => {
      const s = setup();
      s.prisma.dataBackup.findFirst.mockResolvedValue({ ...base, tables });
      s.prisma.restoreTest.create.mockImplementation(
        (args: { data: Record<string, unknown> }) =>
          Promise.resolve({
            id: 't1',
            backupId: 'b1',
            createdAt: NOW,
            createdBy: { name: 'Deepa' },
            ...args.data,
          }),
      );

      const result = await s.service.test(OPERATOR, 'b1');

      expect(file.restoreInScratch).not.toHaveBeenCalled();
      expect(s.prisma.restoreTest.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: {
            backupId: 'b1',
            result: 'FAILED',
            tablesChecked: 0,
            rowsRestored: 0,
            problems: [
              'The backup has no table list to check the file against.',
            ],
            createdById: 'op-1',
          },
        }),
      );
      expect(result.result).toBe('FAILED');
    },
  );
});
