import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { COST_SHEET_EXPORT_MAX_ROWS } from '@fa/shared';
import type { PrismaService } from '../prisma/prisma.service.js';
import { CostSheetService } from './cost-sheet.service.js';
import { likePattern } from './cost-sheet-sql.js';
import type { ExportCostSheetQuery } from './dto/export-cost-sheet.query.js';
import type { ListCostSheetQuery } from './dto/list-cost-sheet.query.js';

const BOSS = {
  agencyId: '00000000-0000-4000-8000-000000000001',
  id: 'b',
  role: 'BOSS' as const,
  reportsToId: null,
};
const MANAGER = {
  agencyId: '00000000-0000-4000-8000-000000000001',
  id: 'm',
  role: 'MANAGER' as const,
  reportsToId: 'b',
};

const query = (over: Partial<ListCostSheetQuery> = {}) =>
  ({ month: '2026-10', page: 1, pageSize: 20, ...over }) as ListCostSheetQuery;

function setup(totals: object, rows: object[]) {
  const executeRaw = vi.fn().mockResolvedValue(0);
  const queryRaw = vi
    .fn()
    .mockResolvedValueOnce([totals])
    .mockResolvedValueOnce(rows);
  const prisma = {
    $transaction: vi.fn((fn: (tx: unknown) => unknown) =>
      fn({ $queryRaw: queryRaw, $executeRaw: executeRaw }),
    ),
  } as unknown as PrismaService;
  return { service: new CostSheetService(prisma), queryRaw, executeRaw };
}

const raw = {
  headcount: 3n,
  payslipCount: 1n,
  settlementCount: 1n,
  weeklyCount: 1n,
  unpaidCount: 0n,
  approvedTimesheets: 1n,
  grossPaise: 5_000_000n,
  benefitsPaise: 50_000n,
  adjustmentsPaise: -10_000n,
  employerContributionsPaise: 600_000n,
  settlementPaise: 1_700_000n,
  weeklyPaise: 700_000n,
  undeployedCount: 1n,
  undeployedPaise: 3_000_000n,
};

describe('likePattern', () => {
  it('escapes LIKE wildcards so they match themselves', () => {
    expect(likePattern('50%_a\\b')).toBe('%50\\%\\_a\\\\b%');
  });
});

describe('CostSheetService.list', () => {
  it('turns JIT off for its own transaction before the first read', async () => {
    const { service, queryRaw, executeRaw } = setup({ ...raw, groups: 0n }, []);
    await service.list(BOSS, query());
    expect(executeRaw).toHaveBeenCalledTimes(1);
    expect((executeRaw.mock.calls[0][0] as string[]).join('')).toBe(
      'SET LOCAL jit = off',
    );
    expect(executeRaw.mock.invocationCallOrder[0]).toBeLessThan(
      queryRaw.mock.invocationCallOrder[0],
    );
  });

  it('refuses a role that may not read the sheet instead of leaving it unscoped', async () => {
    const { service, queryRaw } = setup({ ...raw, groups: 0n }, []);
    const tl = {
      agencyId: '00000000-0000-4000-8000-000000000001',
      id: 't',
      role: 'TL' as const,
      reportsToId: 'm',
    };
    await expect(service.list(tl, query())).rejects.toThrow(ForbiddenException);
    expect(queryRaw).not.toHaveBeenCalled();
  });

  it('turns database sums into numbers and adds the total cost', async () => {
    const { service } = setup({ ...raw, groups: 1n }, [
      {
        ...raw,
        clientId: 'c',
        clientName: 'Deepa',
        clientCode: 7,
        site: 'Pune',
      },
    ]);
    const page = await service.list(BOSS, query());
    expect(page).toMatchObject({
      total: 1,
      page: 1,
      pageSize: 20,
      month: '2026-10',
    });
    expect(page.items[0]).toMatchObject({
      clientId: 'c',
      clientCode: 7,
      site: 'Pune',
      headcount: 3,
      adjustmentsPaise: -10_000,
      settlementPaise: 1_700_000,
      // Weekly pay is stated, never in the total (D-315).
      weeklyPaise: 700_000,
      totalCostPaise: 7_340_000,
      weeklyCount: 1,
      settlementCount: 1,
    });
    expect(page.totals.totalCostPaise).toBe(7_340_000);
  });

  it('adds the Manager scope, the client and the search to the query', async () => {
    const { service, queryRaw } = setup({ ...raw, groups: 0n }, []);
    await service.list(
      MANAGER,
      query({ clientId: 'c1', q: 'pune', page: 2, pageSize: 5 }),
    );
    const sql = queryRaw.mock.calls[0][0] as { sql: string; values: unknown[] };
    expect(sql.sql).toContain('"managerId" =');
    expect(sql.sql).toContain('c."id" =');
    expect(sql.sql).toContain('ILIKE');
    expect(sql.sql).toContain('lower(btrim(s."site"))');
    expect(sql.values).toContain('m');
    expect(sql.values).toContain('c1');
    expect(sql.values).toContain('%pune%');
    const paged = queryRaw.mock.calls[1][0] as { values: unknown[] };
    expect(paged.values.slice(-2)).toEqual([5, 5]);
  });

  describe('the pay of people deployed nowhere (T-2508, D-22508b)', () => {
    const undeployed = async (
      caller: typeof BOSS | typeof MANAGER,
      over: Partial<ListCostSheetQuery> = {},
    ) => {
      const { service } = setup({ ...raw, groups: 0n }, []);
      return (await service.list(caller, query(over))).undeployed;
    };

    it('is told to a reader of every client', async () => {
      const told = { people: 1, costPaise: 3_000_000 };
      expect(await undeployed(BOSS)).toEqual(told);
    });

    it('is not told to a Manager, nor for one client or a search', async () => {
      expect(await undeployed(MANAGER)).toBeNull();
      expect(await undeployed(BOSS, { clientId: 'c1' })).toBeNull();
      expect(await undeployed(BOSS, { q: 'pune' })).toBeNull();
    });
  });

  it('applies no scope to the Owner', async () => {
    const { service, queryRaw } = setup({ ...raw, groups: 0n }, []);
    await service.list(BOSS, query());
    const sql = queryRaw.mock.calls[0][0] as { sql: string };
    expect(sql.sql).not.toContain('"managerId"');
    expect(sql.sql).not.toContain('ILIKE');
  });
});

describe('CostSheetService.export', () => {
  const exportQuery = (over: Partial<ExportCostSheetQuery> = {}) =>
    ({ month: '2026-10', format: 'CSV', ...over }) as ExportCostSheetQuery;

  it('reads one page of at most the cap plus one row, with the caller scope', async () => {
    const { service, queryRaw } = setup({ ...raw, groups: 0n }, []);
    const file = await service.export(MANAGER, exportQuery());
    expect(file.fileName).toBe('payroll-cost-sheet-2026-10.csv');
    const sql = queryRaw.mock.calls[0][0] as { sql: string };
    expect(sql.sql).toContain('"managerId" =');
    const paged = queryRaw.mock.calls[1][0] as { values: unknown[] };
    expect(paged.values.slice(-2)).toEqual([COST_SHEET_EXPORT_MAX_ROWS + 1, 0]);
  });

  it('refuses a sheet over the cap instead of cutting the file short', async () => {
    const { service } = setup(
      { ...raw, groups: BigInt(COST_SHEET_EXPORT_MAX_ROWS + 1) },
      [],
    );
    await expect(service.export(BOSS, exportQuery())).rejects.toThrow(
      BadRequestException,
    );
  });

  it('writes an Excel workbook for XLSX', async () => {
    const { service } = setup({ ...raw, groups: 0n }, []);
    const file = await service.export(BOSS, exportQuery({ format: 'XLSX' }));
    expect(file.fileName).toBe('payroll-cost-sheet-2026-10.xlsx');
    expect(file.type).toContain('spreadsheetml.sheet');
    expect(file.bytes.subarray(0, 2).toString()).toBe('PK');
  });
});
