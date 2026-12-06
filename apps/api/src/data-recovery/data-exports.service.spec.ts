import { BadRequestException } from '@nestjs/common';
import { DATA_EXPORT_MAX_ROWS } from '@fa/shared';
import { PaginationQuery } from '../common/pagination.query.js';
import { READ_TRANSACTION } from '../common/transaction-options.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import type { Caller } from '../reports/report-metrics.js';
import { DataExportsService } from './data-exports.service.js';
import type { ExportQuery } from './dto/export.query.js';

const builder = vi.hoisted(() => ({
  offeredColumns: vi.fn(),
  def: { count: vi.fn(), find: vi.fn() },
}));
vi.mock('../reports/report-builder.js', () => ({
  offeredColumns: builder.offeredColumns,
  BUILDER_DATASET_DEFS: new Proxy({}, { get: () => builder.def }),
}));

const OWNER: Caller = {
  id: 'owner-1',
  role: 'BOSS',
  reportsToId: null,
  agencyId: 'a1',
};
const BOM = '﻿';
// 6 Dec 2026, 00:30 in India, still 5 Dec in UTC.
const NOW = new Date('2026-12-05T19:00:00.000Z');

const col = (key: string, label = key, format = 'TEXT') => ({
  key,
  label,
  format,
});

function setup() {
  const db = {
    dataExportEvent: { create: vi.fn().mockResolvedValue({}) },
  };
  const prisma = {
    $transaction: vi.fn((arg: unknown, _opts?: unknown) =>
      Array.isArray(arg)
        ? Promise.all(arg)
        : (arg as (d: typeof db) => unknown)(db),
    ),
    dataExportEvent: {
      findMany: vi.fn().mockResolvedValue([]),
      count: vi.fn().mockResolvedValue(0),
    },
  };
  const service = new DataExportsService(prisma as unknown as PrismaService);
  return { service, prisma, db };
}

beforeEach(() => {
  vi.clearAllMocks();
  builder.offeredColumns.mockResolvedValue([col('name', 'Name')]);
  builder.def.count.mockResolvedValue(0);
  builder.def.find.mockResolvedValue([]);
});

const run = (
  s: ReturnType<typeof setup>,
  query: ExportQuery = {},
  user: Caller = OWNER,
) => s.service.export(user, 'CANDIDATES', query, NOW);

describe('export', () => {
  it('refuses a from date after the to date before any query', async () => {
    const s = setup();
    await expect(
      run(s, { from: '2026-03-02', to: '2026-03-01' }),
    ).rejects.toThrow(
      new BadRequestException(
        'The from date must be on or before the to date.',
      ),
    );
    expect(builder.offeredColumns).not.toHaveBeenCalled();
    expect(s.prisma.$transaction).not.toHaveBeenCalled();
  });

  it('accepts a from date equal to the to date', async () => {
    const s = setup();
    const out = await run(s, { from: '2026-03-01', to: '2026-03-01' });
    expect(out.fileName).toBe('candidates-2026-03-01-to-2026-03-01.csv');
  });

  it('defaults the window to the first day and the India day, not the UTC day', async () => {
    const s = setup();
    const out = await run(s);
    expect(out.fileName).toBe('candidates-2000-01-01-to-2026-12-06.csv');
    expect(builder.def.count).toHaveBeenCalledWith(
      s.db,
      OWNER,
      { from: '2000-01-01', to: '2026-12-06' },
      '2026-12-06',
    );
  });

  it('refuses a dataset over the row limit with the count in the sentence and writes no event', async () => {
    const s = setup();
    builder.def.count.mockResolvedValue(DATA_EXPORT_MAX_ROWS + 1);
    await expect(run(s)).rejects.toThrow(
      new BadRequestException(
        'This export has 200001 rows and a file holds at most 200000. Choose fewer days, then export again.',
      ),
    );
    expect(builder.def.find).not.toHaveBeenCalled();
    expect(s.db.dataExportEvent.create).not.toHaveBeenCalled();
  });

  it('accepts exactly the row limit', async () => {
    const s = setup();
    builder.def.count.mockResolvedValue(DATA_EXPORT_MAX_ROWS);
    builder.def.find.mockResolvedValue([]);
    await run(s);
    expect(builder.def.find).toHaveBeenCalledTimes(200);
    expect(s.db.dataExportEvent.create).toHaveBeenCalledTimes(1);
  });

  it('pages the rows 1000 at a time with skip and take', async () => {
    const s = setup();
    builder.def.count.mockResolvedValue(2500);
    builder.def.find.mockResolvedValue([]);
    await run(s);
    expect(builder.def.find.mock.calls.map((c) => c[3])).toEqual([
      { skip: 0, take: 1000 },
      { skip: 1000, take: 1000 },
      { skip: 2000, take: 1000 },
    ]);
  });

  it('reads no page for an empty dataset and still writes the event with 0 rows and the header', async () => {
    const s = setup();
    const out = await run(s, { from: '2026-01-01', to: '2026-01-31' });
    expect(builder.def.find).not.toHaveBeenCalled();
    expect(s.db.dataExportEvent.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ rowCount: 0 }),
    });
    expect(out.csv).toBe(`${BOM}Name\r\n`);
  });

  it('maps each row to the offered columns in order, null for a missing key', async () => {
    const s = setup();
    builder.offeredColumns.mockResolvedValue([
      col('name', 'Name'),
      col('city', 'City'),
    ]);
    builder.def.count.mockResolvedValue(2);
    builder.def.find.mockResolvedValue([
      { values: { name: 'Deepa' } },
      { values: { city: 'Pune', name: 'Ravi', extra: 'ignored' } },
    ]);
    const out = await run(s);
    expect(out.csv).toBe(`${BOM}Name,City\r\nDeepa,\r\nRavi,Pune\r\n`);
  });

  it('asks the builder for the fee only when the jobFee column is offered', async () => {
    const withFee = setup();
    builder.offeredColumns.mockResolvedValue([
      col('name'),
      col('jobFee', 'Fee', 'MONEY'),
    ]);
    builder.def.count.mockResolvedValue(1);
    builder.def.find.mockResolvedValue([
      { values: { name: 'Deepa', jobFee: 350050 } },
    ]);
    const out = await run(withFee);
    expect(builder.def.find.mock.calls[0]?.[5]).toBe(true);
    // Money is written as rupees by integer maths, never as a float.
    expect(out.csv).toBe(`${BOM}name,Fee\r\nDeepa,3500.50\r\n`);

    builder.def.find.mockClear();
    builder.offeredColumns.mockResolvedValue([col('name')]);
    await run(setup());
    expect(builder.def.find.mock.calls[0]?.[5]).toBe(false);
  });

  it('quotes a label with a comma and guards a formula cell', async () => {
    const s = setup();
    builder.offeredColumns.mockResolvedValue([col('name', 'Name, full')]);
    builder.def.count.mockResolvedValue(2);
    builder.def.find.mockResolvedValue([
      { values: { name: '=SUM(A1)' } },
      { values: { name: 'say "hi"' } },
    ]);
    const out = await run(s);
    expect(out.csv).toBe(`${BOM}"Name, full"\r\n'=SUM(A1)\r\n"say ""hi"""\r\n`);
  });

  it('writes the audit event in the same transaction with the India-day bounds, under the read options', async () => {
    const s = setup();
    builder.def.count.mockResolvedValue(1);
    builder.def.find.mockResolvedValue([{ values: { name: 'Deepa' } }]);

    await run(s, { from: '2026-03-01', to: '2026-03-31' });

    expect(s.db.dataExportEvent.create).toHaveBeenCalledWith({
      data: {
        dataset: 'CANDIDATES',
        fromDay: new Date('2026-03-01T00:00:00.000Z'),
        toDay: new Date('2026-03-31T00:00:00.000Z'),
        rowCount: 1,
        createdById: 'owner-1',
      },
    });
    expect(s.prisma.$transaction).toHaveBeenCalledWith(expect.any(Function), {
      ...READ_TRANSACTION,
      timeout: 300_000,
    });
  });

  it('rolls back and delivers no file when a page read fails', async () => {
    const s = setup();
    builder.def.count.mockResolvedValue(2500);
    builder.def.find
      .mockResolvedValueOnce([])
      .mockRejectedValueOnce(new Error('read failed'));

    await expect(run(s)).rejects.toThrow('read failed');
    expect(s.db.dataExportEvent.create).not.toHaveBeenCalled();
  });

  it('hands the caller to the column offer and to the builder queries so scope applies', async () => {
    const s = setup();
    const tl: Caller = { ...OWNER, id: 'tl-1', role: 'TL', reportsToId: 'm1' };
    builder.def.count.mockResolvedValue(1);
    builder.def.find.mockResolvedValue([{ values: { name: 'Deepa' } }]);

    await run(s, { from: '2026-01-01', to: '2026-01-31' }, tl);

    expect(builder.offeredColumns).toHaveBeenCalledWith(
      s.prisma,
      tl,
      'CANDIDATES',
    );
    const filters = { from: '2026-01-01', to: '2026-01-31' };
    expect(builder.def.count).toHaveBeenCalledWith(
      s.db,
      tl,
      filters,
      '2026-12-06',
    );
    expect(builder.def.find).toHaveBeenCalledWith(
      s.db,
      tl,
      filters,
      { skip: 0, take: 1000 },
      '2026-12-06',
      false,
    );
    expect(s.db.dataExportEvent.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ createdById: 'tl-1' }),
    });
  });
});

describe('history', () => {
  const query = (page: number, pageSize: number) =>
    Object.assign(new PaginationQuery(), { page, pageSize });

  it('lists the caller agency exports newest first with the response shape', async () => {
    const s = setup();
    s.prisma.dataExportEvent.findMany.mockResolvedValue([
      {
        id: 'e1',
        dataset: 'CANDIDATES',
        fromDay: new Date('2026-01-01T00:00:00.000Z'),
        toDay: new Date('2026-01-31T00:00:00.000Z'),
        rowCount: 12,
        createdAt: NOW,
        createdBy: { name: 'Deepa' },
      },
    ]);
    s.prisma.dataExportEvent.count.mockResolvedValue(13);

    const page = await s.service.history({ agencyId: 'a1' }, query(2, 10));

    const where = { createdBy: { agencyId: 'a1' } };
    expect(s.prisma.dataExportEvent.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where,
        orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
        skip: 10,
        take: 10,
      }),
    );
    expect(s.prisma.dataExportEvent.count).toHaveBeenCalledWith({ where });
    expect(page).toEqual({
      items: [
        {
          id: 'e1',
          dataset: 'CANDIDATES',
          from: '2026-01-01',
          to: '2026-01-31',
          rowCount: 12,
          byName: 'Deepa',
          createdAt: NOW.toISOString(),
        },
      ],
      total: 13,
      page: 2,
      pageSize: 10,
    });
  });

  it('returns no items and the total for a page past the end', async () => {
    const s = setup();
    s.prisma.dataExportEvent.count.mockResolvedValue(13);
    await expect(
      s.service.history({ agencyId: 'a1' }, query(5, 10)),
    ).resolves.toEqual({ items: [], total: 13, page: 5, pageSize: 10 });
  });
});

describe('export windows, money and page boundaries', () => {
  it('uses the India day as the end when only a from date is given', async () => {
    const s = setup();
    const out = await run(s, { from: '2026-03-01' });
    expect(out.fileName).toBe('candidates-2026-03-01-to-2026-12-06.csv');
    expect(builder.def.count).toHaveBeenCalledWith(
      s.db,
      OWNER,
      { from: '2026-03-01', to: '2026-12-06' },
      '2026-12-06',
    );
  });

  it('refuses a from date after today when no to date is given, before any query', async () => {
    const s = setup();
    await expect(run(s, { from: '2026-12-07' })).rejects.toThrow(
      new BadRequestException(
        'The from date must be on or before the to date.',
      ),
    );
    expect(builder.offeredColumns).not.toHaveBeenCalled();
    expect(s.prisma.$transaction).not.toHaveBeenCalled();
  });

  it('accepts a from date equal to the India day (6 Dec, while UTC is still 5 Dec)', async () => {
    const s = setup();
    const out = await run(s, { from: '2026-12-06' });
    expect(out.fileName).toBe('candidates-2026-12-06-to-2026-12-06.csv');
  });

  it('writes a null fee as an empty field and a zero fee as 0.00', async () => {
    const s = setup();
    builder.offeredColumns.mockResolvedValue([
      col('name'),
      col('jobFee', 'Fee', 'MONEY'),
    ]);
    builder.def.count.mockResolvedValue(2);
    builder.def.find.mockResolvedValue([
      { values: { name: 'Deepa', jobFee: null } },
      { values: { name: 'Ravi', jobFee: 0 } },
    ]);
    const out = await run(s);
    expect(out.csv).toBe(`${BOM}name,Fee\r\nDeepa,\r\nRavi,0.00\r\n`);
  });

  it('reads one page for exactly 1000 rows and two pages for 1001', async () => {
    const s = setup();
    builder.def.count.mockResolvedValue(1000);
    await run(s);
    expect(builder.def.find.mock.calls.map((c) => c[3])).toEqual([
      { skip: 0, take: 1000 },
    ]);

    builder.def.find.mockClear();
    builder.def.count.mockResolvedValue(1001);
    await run(s);
    expect(builder.def.find.mock.calls.map((c) => c[3])).toEqual([
      { skip: 0, take: 1000 },
      { skip: 1000, take: 1000 },
    ]);
  });

  it('records the row count actually read in the event, 0 for an empty window', async () => {
    const s = setup();
    await run(s, { from: '2026-01-01', to: '2026-01-31' });
    expect(s.db.dataExportEvent.create).toHaveBeenCalledWith({
      data: {
        dataset: 'CANDIDATES',
        fromDay: new Date('2026-01-01T00:00:00.000Z'),
        toDay: new Date('2026-01-31T00:00:00.000Z'),
        rowCount: 0,
        createdById: 'owner-1',
      },
    });
  });

  it('writes no event when a page read fails', async () => {
    const s = setup();
    builder.def.count.mockResolvedValue(5);
    builder.def.find.mockRejectedValue(new Error('read failed'));
    await expect(run(s)).rejects.toThrow('read failed');
    expect(s.db.dataExportEvent.create).not.toHaveBeenCalled();
  });
});
