import { BadRequestException } from '@nestjs/common';
import { DATA_EXPORT_FIRST_DAY, DATA_EXPORT_MAX_ROWS } from '@fa/shared';
import type { PrismaService } from '../prisma/prisma.service.js';

const mocks = vi.hoisted(() => ({
  offeredColumns: vi.fn(),
  count: vi.fn(),
  find: vi.fn(),
}));
vi.mock('../reports/report-builder.js', () => ({
  offeredColumns: mocks.offeredColumns,
  BUILDER_DATASET_DEFS: new Proxy(
    {},
    { get: () => ({ count: mocks.count, find: mocks.find }) },
  ),
}));

import { DataExportsService } from './data-exports.service.js';

const user = { id: 'u-1', role: 'BOSS' as const, agencyId: 'ag-1' } as never;
const NOW = new Date('2026-11-13T06:00:00Z');

function setup() {
  const db = { dataExportEvent: { create: vi.fn() } };
  const prisma = {
    $transaction: vi.fn(async (arg: unknown) =>
      typeof arg === 'function'
        ? (arg as (d: unknown) => unknown)(db)
        : Promise.all(arg as Promise<unknown>[]),
    ),
    dataExportEvent: { findMany: vi.fn(), count: vi.fn() },
  };
  return { service: new DataExportsService(prisma as unknown as PrismaService), db, prisma };
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.offeredColumns.mockResolvedValue([
    { key: 'name', label: 'Name', format: 'TEXT' },
    { key: 'fee', label: 'Fee', format: 'MONEY' },
  ]);
});

describe('export', () => {
  it('refuses a window whose from day is after its to day', async () => {
    const { service } = setup();
    await expect(
      service.export(user, 'CANDIDATES' as never, { from: '2026-02-01', to: '2026-01-01' } as never, NOW),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('refuses a file over the row cap and names the count', async () => {
    const { service, db } = setup();
    mocks.count.mockResolvedValue(DATA_EXPORT_MAX_ROWS + 1);
    await expect(
      service.export(user, 'CANDIDATES' as never, {} as never, NOW),
    ).rejects.toThrow(/has 200001 rows/);
    expect(db.dataExportEvent.create).not.toHaveBeenCalled();
  });

  it('defaults the window to the first day through today in India, writes a CSV with a BOM and rupees, and records the export in the same transaction', async () => {
    const { service, db } = setup();
    mocks.count.mockResolvedValue(2);
    mocks.find.mockResolvedValue([
      { values: { name: '=Deepa', fee: 350050 } },
      { values: { name: 'A, "B"' } },
    ]);
    const out = await service.export(user, 'CANDIDATES' as never, {} as never, NOW);
    expect(out.fileName).toBe(`candidates-${DATA_EXPORT_FIRST_DAY}-to-2026-11-13.csv`);
    expect(out.csv).toBe(
      "﻿Name,Fee\r\n'=Deepa,3500.50\r\n\"A, \"\"B\"\"\",\r\n",
    );
    expect(mocks.count.mock.calls[0][3]).toBe('2026-11-13');
    expect(db.dataExportEvent.create.mock.calls[0][0].data).toMatchObject({
      dataset: 'CANDIDATES',
      rowCount: 2,
      createdById: 'u-1',
    });
    // the fee column is offered, so the query is told to read it
    expect(mocks.find.mock.calls[0][5]).toBe(false);
  });

  it('reads the rows page by page of 1000', async () => {
    const { service } = setup();
    mocks.offeredColumns.mockResolvedValue([{ key: 'jobFee', label: 'Fee', format: 'MONEY' }]);
    mocks.count.mockResolvedValue(1500);
    mocks.find.mockResolvedValue([]);
    await service.export(user, 'CANDIDATES' as never, { from: '2026-01-01', to: '2026-01-31' } as never, NOW);
    expect(mocks.find.mock.calls.map((c) => c[3])).toEqual([
      { skip: 0, take: 1000 },
      { skip: 1000, take: 1000 },
    ]);
    expect(mocks.find.mock.calls[0][5]).toBe(true);
  });
});

describe('history', () => {
  it('lists only the exports made by people of the caller agency, newest first', async () => {
    const { service, prisma } = setup();
    prisma.dataExportEvent.findMany.mockResolvedValue([
      {
        id: 'e1',
        dataset: 'CANDIDATES',
        fromDay: new Date('2026-01-01T00:00:00Z'),
        toDay: new Date('2026-01-31T00:00:00Z'),
        rowCount: 7,
        createdAt: new Date('2026-11-01T00:00:00Z'),
        createdBy: { name: 'Deepa' },
      },
    ]);
    prisma.dataExportEvent.count.mockResolvedValue(1);
    const out = await service.history({ agencyId: 'ag-1' }, { page: 1, pageSize: 20 } as never);
    expect(prisma.dataExportEvent.findMany.mock.calls[0][0].where).toEqual({
      createdBy: { agencyId: 'ag-1' },
    });
    expect(out.items[0]).toMatchObject({
      id: 'e1',
      from: '2026-01-01',
      to: '2026-01-31',
      rowCount: 7,
      byName: 'Deepa',
      createdAt: '2026-11-01T00:00:00.000Z',
    });
    expect(out.total).toBe(1);
  });
});
