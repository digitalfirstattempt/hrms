import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { COST_SHEET_EXPORT_MAX_ROWS } from '@fa/shared';
import type { AppSettingsService } from '../app-settings/app-settings.service.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import type { ExportPayrollFundingQuery } from './dto/export-payroll-funding.query.js';
import type { ListPayrollFundingQuery } from './dto/list-payroll-funding.query.js';
import {
  PayrollFundingService,
  fundingFigures,
} from './payroll-funding.service.js';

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

const query = (over: Partial<ListPayrollFundingQuery> = {}) =>
  ({
    month: '2026-10',
    page: 1,
    pageSize: 20,
    ...over,
  }) as ListPayrollFundingQuery;

const raw = {
  headcount: 3n,
  payslipCount: 2n,
  settlementCount: 1n,
  weeklyCount: 0n,
  unpaidCount: 1n,
  settlementNetPaise: 0n,
  netPayPaise: 900_000n,
  employerCostPaise: 100_000n,
  advanceBalancePaise: 600_000n,
  prefundedPaise: 150_000n,
  shortagePaise: 250_000n,
  surplusPaise: 0n,
  disbursedPaise: 800_000n,
  exposurePaise: 50_000n,
  shortClients: 1n,
  promisedPaise: 0n,
  expectedPaise: 0n,
  uncoveredPaise: 250_000n,
};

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
  const settings = {
    get: vi.fn((key: string) =>
      Promise.resolve(key === 'payroll.fundingPayoutDay' ? 7 : 5),
    ),
  } as unknown as AppSettingsService;
  return {
    service: new PayrollFundingService(prisma, settings),
    queryRaw,
    settings,
  };
}

describe('fundingFigures', () => {
  it('needs net pay plus employer cost and counts advance plus prefunding as funds', () => {
    expect(fundingFigures(raw)).toMatchObject({
      requiredPaise: 1_000_000,
      fundsPaise: 750_000,
      shortagePaise: 250_000,
      surplusPaise: 0,
      disbursedPaise: 800_000,
      exposurePaise: 50_000,
    });
  });
});

describe('fundingFigures with a final settlement (T-2508, D-22508b)', () => {
  it('needs the net of the settlements too', () => {
    expect(
      fundingFigures({ ...raw, settlementNetPaise: 200_000n }),
    ).toMatchObject({
      settlementNetPaise: 200_000,
      requiredPaise: 1_200_000,
    });
  });
});

describe('PayrollFundingService', () => {
  it('maps rows and totals', async () => {
    const { service } = setup({ ...raw, groups: 1n }, [
      { ...raw, clientId: 'c1', clientName: 'Deepa Ltd', clientCode: 4 },
    ]);
    const page = await service.list(BOSS, query());
    expect(page.total).toBe(1);
    expect(page.items[0]).toMatchObject({
      clientId: 'c1',
      clientCode: 4,
      shortagePaise: 250_000,
    });
    expect(page.totals.requiredPaise).toBe(1_000_000);
  });

  it('reads the payout day and alert days of the caller agency and returns the month payout date', async () => {
    const { service, settings } = setup({ ...raw, groups: 0n }, []);
    const page = await service.list(BOSS, query({ month: '2026-12' }));
    expect(settings.get).toHaveBeenCalledWith(
      'payroll.fundingPayoutDay',
      BOSS.agencyId,
    );
    expect(settings.get).toHaveBeenCalledWith(
      'payroll.fundingAlertDays',
      BOSS.agencyId,
    );
    expect(page.payoutOn).toBe('2027-01-07');
    expect(page.alertDays).toBe(5);
    expect(page.month).toBe('2026-12');
    expect(page.page).toBe(1);
    expect(page.pageSize).toBe(20);
  });

  it('scopes a Manager to the clients they run', async () => {
    const { service, queryRaw } = setup({ ...raw, groups: 0n }, []);
    await service.list(MANAGER, query());
    expect(JSON.stringify(queryRaw.mock.calls[0][0])).toContain('managerId');
  });

  it('refuses a Team Lead', async () => {
    const { service } = setup({ ...raw, groups: 0n }, []);
    await expect(service.list(TL, query())).rejects.toBeInstanceOf(
      ForbiddenException,
    );
  });
});

describe('PayrollFundingService.export', () => {
  const exportQuery = { month: '2026-10' } as ExportPayrollFundingQuery;

  it('reads one row more than the cap, and a file of exactly the cap is written', async () => {
    const { service, queryRaw } = setup(
      { ...raw, groups: BigInt(COST_SHEET_EXPORT_MAX_ROWS) },
      [],
    );
    const file = await service.export(BOSS, exportQuery);
    expect(file.fileName).toBe('payroll-funding-2026-10.csv');
    expect(file.type).toContain('text/csv');
    expect(JSON.stringify(queryRaw.mock.calls[1][0])).toContain(
      String(COST_SHEET_EXPORT_MAX_ROWS + 1),
    );
  });

  it('refuses a report one client over the cap instead of cutting it short', async () => {
    const { service } = setup(
      { ...raw, groups: BigInt(COST_SHEET_EXPORT_MAX_ROWS + 1) },
      [],
    );
    await expect(service.export(BOSS, exportQuery)).rejects.toBeInstanceOf(
      BadRequestException,
    );
  });

  it('counts the cap on the clients the shortage filter leaves', async () => {
    const { service } = setup(
      {
        ...raw,
        groups: 9_000n,
        shortClients: BigInt(COST_SHEET_EXPORT_MAX_ROWS),
      },
      [],
    );
    const file = await service.export(BOSS, {
      ...exportQuery,
      shortageOnly: true,
    });
    expect(file.bytes.length).toBeGreaterThan(0);
  });

  it('refuses a Team Lead', async () => {
    const { service } = setup({ ...raw, groups: 0n }, []);
    await expect(service.export(TL, exportQuery)).rejects.toBeInstanceOf(
      ForbiddenException,
    );
  });
});
