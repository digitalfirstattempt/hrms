import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { COST_SHEET_EXPORT_MAX_ROWS, costSheetTotal } from '@fa/shared';
import { READ_TRANSACTION } from '../common/transaction-options.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import type { ExportPayrollProfitabilityQuery } from './dto/export-payroll-profitability.query.js';
import type { ListPayrollProfitabilityQuery } from './dto/list-payroll-profitability.query.js';
import {
  PayrollProfitabilityService,
  profitabilityFigures,
} from './payroll-profitability.service.js';

const ACCOUNTS = {
  agencyId: '00000000-0000-4000-8000-000000000001',
  id: 'a',
  role: 'ACCOUNTS' as const,
  reportsToId: 'm',
};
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
const TL = {
  agencyId: '00000000-0000-4000-8000-000000000001',
  id: 't',
  role: 'TL' as const,
  reportsToId: 'm',
};

const query = (over: Partial<ListPayrollProfitabilityQuery> = {}) =>
  ({
    month: '2026-10',
    page: 1,
    pageSize: 20,
    ...over,
  }) as ListPayrollProfitabilityQuery;

function setup(totals: object, rows: object[]) {
  const queryRaw = vi
    .fn()
    .mockResolvedValueOnce([totals])
    .mockResolvedValueOnce(rows);
  const prisma = {
    $transaction: vi.fn((fn: (tx: unknown) => unknown) =>
      fn({ $queryRaw: queryRaw }),
    ),
  } as unknown as PrismaService;
  return { service: new PayrollProfitabilityService(prisma), queryRaw };
}

const raw = {
  headcount: 3n,
  payslipCount: 2n,
  settlementCount: 0n,
  weeklyCount: 0n,
  unpaidCount: 1n,
  settlementPaise: 0n,
  invoicedPaise: 1_500_000n,
  writtenOffPaise: 100_000n,
  noteAdjustmentPaise: 0n,
  expectedFeePaise: 1_200_000n,
  grossPaise: 5_000_000n,
  benefitsPaise: 50_000n,
  adjustmentsPaise: -10_000n,
  employerContributionsPaise: 600_000n,
  outstandingPaise: 700_000n,
  extrasCostPaise: 0n,
  extrasBilledPaise: 0n,
};

describe('profitabilityFigures', () => {
  it('takes revenue as invoiced less written off and the margin from all cost', () => {
    expect(profitabilityFigures(raw)).toEqual({
      headcount: 3,
      payslipCount: 2,
      settlementCount: 0,
      weeklyCount: 0,
      unpaidCount: 1,
      invoicedPaise: 1_500_000,
      writtenOffPaise: 100_000,
      noteAdjustmentPaise: 0,
      expectedFeePaise: 1_200_000,
      revenuePaise: 1_400_000,
      payrollCostPaise: 5_040_000,
      employerCostPaise: 600_000,
      settlementPaise: 0,
      totalCostPaise: 5_640_000,
      extrasCostPaise: 0,
      extrasMarkupPaise: 0,
      feeMarginPaise: 1_400_000 - 5_640_000,
      marginBasisPoints: -30286,
      outstandingPaise: 700_000,
    });
  });

  it('has no ratio when there is no revenue', () => {
    const f = profitabilityFigures({
      ...raw,
      invoicedPaise: 0n,
      writtenOffPaise: 0n,
    });
    expect(f.marginBasisPoints).toBeNull();
    expect(f.feeMarginPaise).toBe(-5_640_000);
  });

  it('moves revenue and margin by credit and debit notes (D-1132)', () => {
    const credit = profitabilityFigures({
      ...raw,
      noteAdjustmentPaise: -200_000n,
    });
    expect(credit.revenuePaise).toBe(1_200_000);
    expect(credit.feeMarginPaise).toBe(1_200_000 - 5_640_000);
    const debit = profitabilityFigures({
      ...raw,
      noteAdjustmentPaise: 50_000n,
    });
    expect(debit.revenuePaise).toBe(1_450_000);
  });

  it('counts a billed extra as revenue and only its markup as margin (T-1202)', () => {
    const base = profitabilityFigures({
      ...raw,
      invoicedPaise: 7_000_000n,
      writtenOffPaise: 0n,
    });
    const withExtra = profitabilityFigures({
      ...raw,
      invoicedPaise: 7_110_000n,
      writtenOffPaise: 0n,
      extrasCostPaise: 100_000n,
      extrasBilledPaise: 110_000n,
    });
    expect(withExtra.revenuePaise).toBe(7_110_000);
    expect(withExtra.extrasCostPaise).toBe(100_000);
    expect(withExtra.extrasMarkupPaise).toBe(10_000);
    expect(withExtra.feeMarginPaise).toBe(base.feeMarginPaise + 10_000);
  });

  it('shows a profit as a positive ratio', () => {
    const f = profitabilityFigures({
      ...raw,
      invoicedPaise: 7_000_000n,
      writtenOffPaise: 0n,
    });
    expect(f.feeMarginPaise).toBe(1_360_000);
    expect(f.marginBasisPoints).toBe(1943);
  });
});

describe('PayrollProfitabilityService', () => {
  it('maps the page rows and totals', async () => {
    const { service } = setup({ ...raw, groups: 1n }, [
      {
        ...raw,
        clientId: 'c1',
        clientName: 'Deepa Ltd',
        clientCode: 7,
        sites: 'Pune',
        siteCount: 1n,
      },
    ]);
    const page = await service.list(BOSS, query());
    expect(page).toMatchObject({ total: 1, page: 1, month: '2026-10' });
    expect(page.items[0]).toMatchObject({
      clientId: 'c1',
      clientCode: 7,
      sites: 'Pune',
      siteCount: 1,
      site: null,
      feeMarginPaise: -4_240_000,
    });
    expect(page.totals.revenuePaise).toBe(1_400_000);
  });

  it('scopes a Manager to the clients they run', async () => {
    const { service, queryRaw } = setup({ ...raw, groups: 0n }, []);
    await service.list(MANAGER, query());
    const sql = JSON.stringify(queryRaw.mock.calls[0][0]);
    expect(sql).toContain('managerId');
    expect(sql).toContain('"m"');
  });

  it('refuses a Team Lead', async () => {
    const { service } = setup({ ...raw, groups: 0n }, []);
    await expect(service.list(TL, query())).rejects.toBeInstanceOf(
      ForbiddenException,
    );
  });

  describe('export (T-1034)', () => {
    const rawRow = {
      ...raw,
      clientId: 'c1',
      clientName: 'Deepa Ltd',
      clientCode: 7,
      sites: 'Pune',
      siteCount: 1n,
    };
    const exportQuery = (format: 'CSV' | 'XLSX') =>
      ({ month: '2026-10', format }) as ExportPayrollProfitabilityQuery;

    it('reads everything on one page and names the file by month and format', async () => {
      const { service, queryRaw } = setup({ ...raw, groups: 1n }, [rawRow]);
      const csv = await service.export(BOSS, exportQuery('CSV'));
      expect(csv.fileName).toBe('payroll-profitability-2026-10.csv');
      expect(csv.type).toContain('text/csv');
      expect(csv.bytes.toString('utf8')).toContain('Deepa Ltd,CLI-0007,Pune');
      const sql = JSON.stringify(queryRaw.mock.calls[1][0]);
      expect(sql).toContain('5001');
      const second = setup({ ...raw, groups: 1n }, [rawRow]);
      const xlsx = await second.service.export(BOSS, exportQuery('XLSX'));
      expect(xlsx.fileName).toBe('payroll-profitability-2026-10.xlsx');
      expect(xlsx.bytes.subarray(0, 2).toString()).toBe('PK');
    });

    it('writes the By site rows under their own file name when asked (CL-6)', async () => {
      const { service, queryRaw } = setup({ ...raw, groups: 1n }, [
        { ...rawRow, site: 'Nashik', sites: '' },
      ]);
      const csv = await service.export(BOSS, {
        ...exportQuery('CSV'),
        bySite: true,
      });
      expect(csv.fileName).toBe('payroll-profitability-by-site-2026-10.csv');
      expect(csv.bytes.toString('utf8')).toContain('CLI-0007,Nashik,');
      expect(JSON.stringify(queryRaw.mock.calls[1][0])).toContain('site_cost');
    });

    it('refuses a report over the row cap rather than cut it short', async () => {
      const { service } = setup({ ...raw, groups: 5001n }, [rawRow]);
      await expect(
        service.export(BOSS, exportQuery('CSV')),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it('scopes a Manager like the screen', async () => {
      const { service, queryRaw } = setup({ ...raw, groups: 0n }, []);
      await service.export(MANAGER, exportQuery('CSV'));
      expect(JSON.stringify(queryRaw.mock.calls[0][0])).toContain('managerId');
    });
  });
});

/** The captured tagged-template call: its text and its bound values. */
const sqlOf = (call: unknown) => call as { sql: string; values: unknown[] };

describe('profitabilityFigures edge cases', () => {
  const zero = {
    headcount: 0,
    payslipCount: 0,
    settlementCount: 0,
    weeklyCount: 0,
    unpaidCount: 0,
    settlementPaise: 0,
    invoicedPaise: 0,
    writtenOffPaise: 0,
    noteAdjustmentPaise: 0,
    expectedFeePaise: 0,
    grossPaise: 0,
    benefitsPaise: 0,
    adjustmentsPaise: 0,
    employerContributionsPaise: 0,
    outstandingPaise: 0,
    extrasCostPaise: 0,
    extrasBilledPaise: 0,
  };

  it('has a negative extras markup when the billed extra is below its cost, and the margin takes the whole cost', () => {
    const f = profitabilityFigures({
      ...zero,
      invoicedPaise: 1000,
      extrasBilledPaise: 100,
      extrasCostPaise: 150,
    });
    expect(f.extrasMarkupPaise).toBe(-50);
    expect(f.feeMarginPaise).toBe(1000 - 150);
  });

  it('turns bigint and numeric-string sums into numbers', () => {
    const f = profitabilityFigures({
      ...zero,
      headcount: 3n,
      invoicedPaise: '100000' as unknown as number,
      grossPaise: 5n,
    });
    expect(f.headcount).toBe(3);
    expect(f.invoicedPaise).toBe(100_000);
    expect(f.revenuePaise).toBe(100_000);
    expect(f.feeMarginPaise).toBe(100_000 - 5);
  });

  it('charges final settlements on their own line and in the total and the margin (T-2508)', () => {
    const f = profitabilityFigures({
      ...zero,
      invoicedPaise: 500_000,
      grossPaise: 100_000,
      settlementPaise: 40_000,
    });
    expect(f.payrollCostPaise).toBe(100_000);
    expect(f.settlementPaise).toBe(40_000);
    expect(f.totalCostPaise).toBe(140_000);
    expect(f.feeMarginPaise).toBe(360_000);
  });

  it('leaves the employer contribution out of the payroll cost but in the margin', () => {
    const f = profitabilityFigures({
      ...zero,
      grossPaise: 100_000,
      benefitsPaise: 20_000,
      adjustmentsPaise: -5_000,
      employerContributionsPaise: 10_000,
    });
    const total = costSheetTotal({
      grossPaise: 100_000,
      benefitsPaise: 20_000,
      adjustmentsPaise: -5_000,
      employerContributionsPaise: 10_000,
      settlementPaise: 0,
    });
    expect(f.payrollCostPaise).toBe(total - 10_000);
    expect(f.feeMarginPaise).toBe(0 - total);
  });
});

describe('PayrollProfitabilityService queries', () => {
  const empty = { ...raw, groups: 0n };

  it('binds the client id and the escaped search as values and adds both filters', async () => {
    const { service, queryRaw } = setup(empty, []);
    await service.list(BOSS, query({ clientId: 'c1', q: 'Acme_%' }));
    const page = sqlOf(queryRaw.mock.calls[1][0]);
    expect(page.sql).toContain('c."id" =');
    expect(page.sql).toContain('c."name" ILIKE');
    expect(page.values).toContain('c1');
    expect(page.values).toContain('%Acme\\_\\%%');
  });

  it('adds no client or search filter when none is given', async () => {
    const { service, queryRaw } = setup(empty, []);
    await service.list(BOSS, query());
    const page = sqlOf(queryRaw.mock.calls[1][0]);
    expect(page.sql).not.toContain('c."id" =');
    expect(page.sql).not.toContain('ILIKE');
  });

  it('binds the first day of the month and the caller agency', async () => {
    const { service, queryRaw } = setup(empty, []);
    await service.list(BOSS, query({ month: '2026-12' }));
    const { values } = sqlOf(queryRaw.mock.calls[1][0]);
    expect(values).toContainEqual(new Date('2026-12-01T00:00:00.000Z'));
    expect(values).toContain(BOSS.agencyId);
  });

  it('limits and offsets from the page, inside a repeatable-read transaction', async () => {
    const setupped = setup(empty, []);
    await setupped.service.list(BOSS, query({ page: 3, pageSize: 20 }));
    const { values, sql } = sqlOf(setupped.queryRaw.mock.calls[1][0]);
    expect(sql).toContain('LIMIT');
    expect(values.slice(-2)).toEqual([20, 40]);
  });

  it('runs the read in the repeatable-read transaction', async () => {
    const queryRaw = vi
      .fn()
      .mockResolvedValueOnce([empty])
      .mockResolvedValueOnce([]);
    const transaction = vi.fn(
      (fn: (tx: unknown) => unknown, _options?: unknown) =>
        fn({ $queryRaw: queryRaw }),
    );
    const service = new PayrollProfitabilityService({
      $transaction: transaction,
    } as unknown as PrismaService);
    await service.list(BOSS, query());
    expect(transaction.mock.calls[0][1]).toBe(READ_TRANSACTION);
  });

  it('uses the per-site CTEs when bySite is set and fills the site, blank when null', async () => {
    const { service, queryRaw } = setup({ ...raw, groups: 2n }, [
      {
        ...raw,
        clientId: 'c1',
        clientName: 'Deepa Ltd',
        clientCode: 7n,
        sites: 'Pune',
        siteCount: 1n,
        site: 'Pune',
      },
      {
        ...raw,
        clientId: 'c1',
        clientName: 'Deepa Ltd',
        clientCode: 7n,
        sites: null,
        siteCount: 1n,
        site: null,
      },
    ]);
    const page = await service.list(BOSS, query({ bySite: true }));
    expect(sqlOf(queryRaw.mock.calls[1][0]).sql).toContain('site_cost');
    expect(page.items.map((i) => i.site)).toEqual(['Pune', '']);
    expect(page.items[1]?.sites).toBe('');
    expect(page.items[0]?.clientCode).toBe(7);
  });

  it('uses the per-client CTEs without bySite and gives a null site on every row', async () => {
    const { service, queryRaw } = setup({ ...raw, groups: 1n }, [
      {
        ...raw,
        clientId: 'c1',
        clientName: 'Deepa Ltd',
        clientCode: 7,
        sites: null,
        siteCount: 0,
      },
    ]);
    const page = await service.list(BOSS, query({ bySite: false }));
    expect(sqlOf(queryRaw.mock.calls[1][0]).sql).not.toContain('site_cost');
    expect(page.items[0]?.site).toBeNull();
    expect(page.items[0]?.sites).toBe('');
  });

  it('returns zero totals and no margin ratio when there are no groups', async () => {
    const zeroTotals = {
      groups: 0,
      headcount: 0,
      payslipCount: 0,
      settlementCount: 0,
      weeklyCount: 0,
      unpaidCount: 0,
      settlementPaise: 0,
      invoicedPaise: 0,
      writtenOffPaise: 0,
      noteAdjustmentPaise: 0,
      expectedFeePaise: 0,
      grossPaise: 0,
      benefitsPaise: 0,
      adjustmentsPaise: 0,
      employerContributionsPaise: 0,
      outstandingPaise: 0,
      extrasCostPaise: 0,
      extrasBilledPaise: 0,
    };
    const { service } = setup(zeroTotals, []);
    const page = await service.list(BOSS, query({ page: 9 }));
    expect(page.total).toBe(0);
    expect(page.items).toEqual([]);
    expect(page.totals.revenuePaise).toBe(0);
    expect(page.totals.feeMarginPaise).toBe(0);
    expect(page.totals.marginBasisPoints).toBeNull();
  });

  it('keeps the total of every client when the page is past the end', async () => {
    const { service } = setup({ ...raw, groups: 3n }, []);
    const page = await service.list(BOSS, query({ page: 50 }));
    expect(page.items).toEqual([]);
    expect(page.total).toBe(3);
  });

  it('binds an Accounts caller to the agency, and a Manager also to their own clients', async () => {
    const a = setup(empty, []);
    await a.service.list(ACCOUNTS, query());
    const accounts = sqlOf(a.queryRaw.mock.calls[1][0]);
    expect(accounts.sql).toContain('c."agencyId" =');
    expect(accounts.sql).not.toContain('c."managerId"');
    const m = setup(empty, []);
    await m.service.list(MANAGER, query());
    const manager = sqlOf(m.queryRaw.mock.calls[1][0]);
    expect(manager.sql).toContain('c."managerId" =');
    expect(manager.values).toContain(MANAGER.id);
  });

  it('refuses a Recruiter before any query', async () => {
    const { service, queryRaw } = setup(empty, []);
    await expect(
      service.list({ ...TL, role: 'RECRUITER' }, query()),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(queryRaw).not.toHaveBeenCalled();
  });
});

describe('PayrollProfitabilityService export boundaries', () => {
  const rawRow = {
    ...raw,
    clientId: 'c1',
    clientName: 'Deepa Ltd',
    clientCode: 7,
    sites: 'Pune',
    siteCount: 1n,
  };
  const exportQuery = (format: 'CSV' | 'XLSX', month = '2026-11') =>
    ({ month, format }) as ExportPayrollProfitabilityQuery;

  it('refuses one group above the cap, with the count and the cap in the message', async () => {
    const { service } = setup(
      { ...raw, groups: BigInt(COST_SHEET_EXPORT_MAX_ROWS + 1) },
      [rawRow],
    );
    await expect(service.export(BOSS, exportQuery('CSV'))).rejects.toThrow(
      `This report has ${COST_SHEET_EXPORT_MAX_ROWS + 1} clients and a file holds at most ${COST_SHEET_EXPORT_MAX_ROWS}.`,
    );
  });

  it('allows exactly the cap', async () => {
    const { service } = setup(
      { ...raw, groups: BigInt(COST_SHEET_EXPORT_MAX_ROWS) },
      [rawRow],
    );
    await expect(
      service.export(BOSS, exportQuery('CSV')),
    ).resolves.toMatchObject({ fileName: 'payroll-profitability-2026-11.csv' });
  });

  it('asks for the first cap + 1 rows from the start', async () => {
    const { service, queryRaw } = setup({ ...raw, groups: 1n }, [rawRow]);
    await service.export(BOSS, exportQuery('CSV'));
    const { values } = sqlOf(queryRaw.mock.calls[1][0]);
    expect(values.slice(-2)).toEqual([COST_SHEET_EXPORT_MAX_ROWS + 1, 0]);
  });

  it('writes a UTF-8 CSV and a spreadsheet with the right types and names', async () => {
    const csv = setup({ ...raw, groups: 1n }, [rawRow]);
    const csvOut = await csv.service.export(BOSS, exportQuery('CSV'));
    expect(csvOut.type).toBe('text/csv; charset=utf-8');
    expect(csvOut.bytes.toString('utf8')).toContain('Deepa Ltd');
    const xlsx = setup({ ...raw, groups: 1n }, [rawRow]);
    const xlsxOut = await xlsx.service.export(
      BOSS,
      exportQuery('XLSX', '2026-12'),
    );
    expect(xlsxOut.fileName).toBe('payroll-profitability-2026-12.xlsx');
    expect(xlsxOut.type).toBe(
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    );
  });
});

describe('PayrollProfitabilityService per-site report scope and filters (r2-22)', () => {
  const empty = { ...raw, groups: 0n };
  const pageSql = (queryRaw: { mock: { calls: unknown[][] } }) =>
    sqlOf(queryRaw.mock.calls[1][0]);

  it('binds the client id and the escaped search in the per-site query', async () => {
    const { service, queryRaw } = setup(empty, []);
    await service.list(
      BOSS,
      query({ bySite: true, clientId: 'c1', q: 'Acme_%' }),
    );
    const page = pageSql(queryRaw);
    expect(page.sql).toContain('site_cost');
    expect(page.sql).toContain('AND c."id" =');
    expect(page.sql).toContain('c."name" ILIKE');
    expect(page.values).toContain('c1');
    expect(page.values).toContain('%Acme\\_\\%%');
  });

  it('adds no client or search filter to the per-site query when none is given', async () => {
    const { service, queryRaw } = setup(empty, []);
    await service.list(BOSS, query({ bySite: true }));
    const page = pageSql(queryRaw);
    expect(page.sql).not.toContain('AND c."id" =');
    expect(page.sql).not.toContain('ILIKE');
  });

  it('applies the same filters to the count query as to the page query', async () => {
    const { service, queryRaw } = setup(empty, []);
    await service.list(
      MANAGER,
      query({ bySite: true, clientId: 'c1', q: 'Acme' }),
    );
    const count = sqlOf(queryRaw.mock.calls[0][0]);
    const page = pageSql(queryRaw);
    expect(count.sql).toContain('AND c."id" =');
    expect(count.sql).toContain('c."managerId" =');
    expect(count.values).toContain('c1');
    expect(count.values).toContain(MANAGER.id);
    expect(count.sql).not.toContain('OFFSET');
    expect(page.sql).toContain('OFFSET');
  });

  it('limits a Manager to the clients they run on the per-site report', async () => {
    const { service, queryRaw } = setup(empty, []);
    await service.list(MANAGER, query({ bySite: true }));
    const page = pageSql(queryRaw);
    expect(page.sql).toContain('c."agencyId" =');
    expect(page.sql).toContain('c."managerId" =');
    expect(page.values).toContain(MANAGER.id);
    expect(page.values).toContain(MANAGER.agencyId);
  });

  it('gives Accounts every client of the agency but no manager filter on the per-site report', async () => {
    const { service, queryRaw } = setup(empty, []);
    await service.list(ACCOUNTS, query({ bySite: true }));
    const page = pageSql(queryRaw);
    expect(page.sql).toContain('c."agencyId" =');
    expect(page.sql).not.toContain('c."managerId"');
    expect(page.values).toContain(ACCOUNTS.agencyId);
  });

  it('refuses a Team Lead and a Recruiter on the per-site report before any transaction', async () => {
    const { service, queryRaw } = setup(empty, []);
    const transaction = (
      service as unknown as {
        prisma: { $transaction: ReturnType<typeof vi.fn> };
      }
    ).prisma.$transaction;
    await expect(
      service.list(TL, query({ bySite: true })),
    ).rejects.toBeInstanceOf(ForbiddenException);
    await expect(
      service.list({ ...TL, role: 'RECRUITER' }, query({ bySite: true })),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(transaction).not.toHaveBeenCalled();
    expect(queryRaw).not.toHaveBeenCalled();
  });

  it('refuses a Team Lead on export before any transaction', async () => {
    const { service, queryRaw } = setup(empty, []);
    await expect(
      service.export(TL, {
        month: '2026-10',
        format: 'CSV',
      } as ExportPayrollProfitabilityQuery),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(queryRaw).not.toHaveBeenCalled();
  });

  it('binds the first of February as a UTC date, per client and per site', async () => {
    const feb = new Date('2026-02-01T00:00:00.000Z');
    const perClient = setup(empty, []);
    await perClient.service.list(BOSS, query({ month: '2026-02' }));
    expect(sqlOf(perClient.queryRaw.mock.calls[1][0]).values).toContainEqual(
      feb,
    );
    const perSite = setup(empty, []);
    await perSite.service.list(BOSS, query({ month: '2026-02', bySite: true }));
    expect(sqlOf(perSite.queryRaw.mock.calls[1][0]).values).toContainEqual(feb);
    // the last day of the month is the 28th in 2026: no 29 February date is bound
    expect(sqlOf(perSite.queryRaw.mock.calls[1][0]).values).not.toContainEqual(
      new Date('2026-02-29T00:00:00.000Z'),
    );
  });

  it('has no margin ratio, and a negative fee margin, for a site with cost but no revenue', () => {
    const f = profitabilityFigures({
      ...raw,
      invoicedPaise: 0n,
      writtenOffPaise: 0n,
      noteAdjustmentPaise: 0n,
      grossPaise: 100_000n,
      benefitsPaise: 0n,
      adjustmentsPaise: 0n,
      employerContributionsPaise: 0n,
    });
    expect(f.revenuePaise).toBe(0);
    expect(f.marginBasisPoints).toBeNull();
    expect(f.feeMarginPaise).toBe(-100_000);
  });
});
