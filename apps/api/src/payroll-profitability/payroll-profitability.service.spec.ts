import { BadRequestException, ForbiddenException } from '@nestjs/common';
import type { PrismaService } from '../prisma/prisma.service.js';
import type { ExportPayrollProfitabilityQuery } from './dto/export-payroll-profitability.query.js';
import type { ListPayrollProfitabilityQuery } from './dto/list-payroll-profitability.query.js';
import {
  PayrollProfitabilityService,
  profitabilityFigures,
} from './payroll-profitability.service.js';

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
  invoicedPaise: 1_500_000n,
  writtenOffPaise: 100_000n,
  noteAdjustmentPaise: 0n,
  expectedFeePaise: 1_200_000n,
  grossPaise: 5_000_000n,
  benefitsPaise: 50_000n,
  adjustmentsPaise: -10_000n,
  employerCostPaise: 600_000n,
  outstandingPaise: 700_000n,
  extrasCostPaise: 0n,
  extrasBilledPaise: 0n,
};

describe('profitabilityFigures', () => {
  it('takes revenue as invoiced less written off and the margin from all cost', () => {
    expect(profitabilityFigures(raw)).toEqual({
      headcount: 3,
      payslipCount: 2,
      invoicedPaise: 1_500_000,
      writtenOffPaise: 100_000,
      noteAdjustmentPaise: 0,
      expectedFeePaise: 1_200_000,
      revenuePaise: 1_400_000,
      payrollCostPaise: 5_040_000,
      employerCostPaise: 600_000,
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
