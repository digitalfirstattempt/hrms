import { BadRequestException } from '@nestjs/common';
import type { AppSettingsService } from '../app-settings/app-settings.service.js';
import type { EmployeeIdentityService } from '../employees/employee-identity.service.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { PAYROLL_RUN_MAX } from '../payroll/payroll.service.js';
import { PayrollDisbursementsService } from './payroll-disbursements.service.js';

const ME = '6f1c2a4e-0b7d-4c1e-9a55-2d3f4b5c6d7e';
const CALLER = {
  agencyId: '00000000-0000-4000-8000-000000000001',
  id: ME,
  role: 'ACCOUNTS' as const,
  reportsToId: null,
};

/** A prisma whose repeatable-read batch answers: no rows on the page, `total` matches, no sums. */
function serviceWith(total: number) {
  const prisma = {
    payslip: {
      findMany: vi.fn(),
      count: vi.fn(),
      aggregate: vi.fn(),
      groupBy: vi.fn(),
    },
    sensitiveRead: { create: vi.fn().mockResolvedValue({}) },
    $transaction: vi
      .fn()
      .mockResolvedValue([[], total, { _sum: {} }, [], 0, 0]),
  };
  const service = new PayrollDisbursementsService(
    prisma as unknown as PrismaService,
    {} as EmployeeIdentityService,
    { get: vi.fn().mockResolvedValue(false) } as unknown as AppSettingsService,
  );
  return { service, prisma };
}

describe('PayrollDisbursementsService.reconciliationExport (T-1024)', () => {
  it('refuses a month past the payroll run limit instead of cutting the file short', async () => {
    const { service, prisma } = serviceWith(PAYROLL_RUN_MAX + 1);
    await expect(
      service.reconciliationExport(CALLER, { month: '2026-10' }),
    ).rejects.toThrow(BadRequestException);
    // A refused export is not a read (T-2211, D-22211).
    expect(prisma.sensitiveRead.create).not.toHaveBeenCalled();
  });

  it('writes a month at exactly the limit', async () => {
    const { service, prisma } = serviceWith(PAYROLL_RUN_MAX);
    const file = await service.reconciliationExport(CALLER, {
      month: '2026-10',
    });
    // One read row for the file, with its count and filters (T-2211, D-22211).
    expect(prisma.sensitiveRead.create).toHaveBeenCalledWith({
      data: {
        kind: 'RECONCILIATION_EXPORT',
        actorId: ME,
        rowCount: 0,
        filters: { month: '2026-10' },
      },
    });
    expect(file.fileName).toBe('disbursement-reconciliation-2026-10.csv');
    expect(file.csv.startsWith('﻿Month,')).toBe(true);
  });
});
