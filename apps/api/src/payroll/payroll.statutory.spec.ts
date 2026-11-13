import { ForbiddenException } from '@nestjs/common';
import { vi } from 'vitest';
import type { AppSettingsService } from '../app-settings/app-settings.service.js';
import type { EmployeeIdentityService } from '../employees/employee-identity.service.js';
import type { LeavePolicyService } from '../leave-policy/leave-policy.service.js';
import { payslipScope } from '../common/data-scope.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { monthBounds, PayrollService } from './payroll.service.js';

vi.mock('./statutory-layouts.js', () => ({
  epfoEcrFile: vi.fn().mockReturnValue('ECR-FILE'),
  esicContributionSheet: vi.fn().mockReturnValue('ESIC-SHEET'),
}));
import { epfoEcrFile, esicContributionSheet } from './statutory-layouts.js';

const AGENCY = '00000000-0000-4000-8000-000000000001';
const as = (role: 'BOSS' | 'ACCOUNTS' | 'MANAGER') => ({ agencyId: AGENCY, id: 'u1', role });

function slip(id: string, name: string, pf: number, esic: number) {
  return {
    grossPaise: 3_000_000,
    earningsPaise: 100_000,
    unpaidLeavePaise: 50_000,
    unpaidLeaveHalfDays: 1,
    user: { id: id, name, email: `${id}@x.test` },
    employerContributions: [
      ...(pf ? [{ amountPaise: pf, component: { category: 'EMPLOYER_PF' } }] : []),
      ...(esic ? [{ amountPaise: esic, component: { category: 'EMPLOYER_ESIC' } }] : []),
    ],
    deductions: [{ amountPaise: 120_000 }, { amountPaise: 30_000 }],
  };
}

function build(payslips: object[]) {
  const prisma = { payslip: { findMany: vi.fn().mockResolvedValue(payslips) } };
  const identity = {
    revealStatutoryIds: vi.fn().mockResolvedValue(new Map([['a', { uan: '100200300400', esicNumber: null }]])),
  };
  const svc = new PayrollService(
    prisma as unknown as PrismaService,
    { get: vi.fn() } as unknown as AppSettingsService,
    { rules: vi.fn() } as unknown as LeavePolicyService,
    identity as unknown as EmployeeIdentityService,
  );
  return { svc, prisma, identity };
}

beforeEach(() => vi.clearAllMocks());

describe('PayrollService.statutoryReturn', () => {
  it("reads the month's live statutory payslips under the payslip scope with contributions and employee PF lines", async () => {
    const { svc, prisma } = build([]);
    await svc.statutoryReturn(as('BOSS'), '2026-10');
    const args = prisma.payslip.findMany.mock.calls[0]![0] as { where: { AND: unknown[] }; orderBy: unknown };
    expect(args.where.AND.slice(0, 3)).toEqual([payslipScope(as('BOSS')), { archivedAt: null }, { month: monthBounds('2026-10').first }]);
    expect(args.orderBy).toEqual([{ user: { name: 'asc' } }, { code: 'asc' }]);
  });

  it('keeps only people with an employer PF or ESIC amount and adds the wages and employee PF per person', async () => {
    const { svc, identity } = build([slip('a', 'Asha', 180_000, 0), slip('b', 'Ravi', 0, 0), slip('c', 'Meera', 0, 40_000)]);
    identity.revealStatutoryIds.mockResolvedValue(new Map());
    const out = await svc.statutoryReturn(as('BOSS'), '2026-10');
    expect(identity.revealStatutoryIds).toHaveBeenCalledWith(as('BOSS'), ['a', 'c']);
    expect(out).toMatchObject({ fileName: 'statutory-returns-2026-10.csv', contentType: 'text/csv; charset=utf-8' });
    expect(out.csv).toContain('Asha');
    expect(out.csv).toContain('Meera');
    expect(out.csv).not.toContain('Ravi');
  });

  it('gives a Manager the summary without UAN and ESIC columns and never reveals an identity', async () => {
    const { svc, identity } = build([slip('a', 'Asha', 180_000, 0)]);
    const out = await svc.statutoryReturn(as('MANAGER'), '2026-10');
    expect(identity.revealStatutoryIds).not.toHaveBeenCalled();
    expect(out.csv).not.toContain('100200300400');
  });

  it('refuses a portal layout to a role that may not see identity numbers, before revealing any', async () => {
    const { svc, identity } = build([slip('a', 'Asha', 180_000, 0)]);
    await expect(svc.statutoryReturn(as('MANAGER'), '2026-10', 'EPFO_ECR')).rejects.toBeInstanceOf(ForbiddenException);
    await expect(svc.statutoryReturn(as('MANAGER'), '2026-10', 'ESIC_SHEET')).rejects.toBeInstanceOf(ForbiddenException);
    expect(identity.revealStatutoryIds).not.toHaveBeenCalled();
  });

  it('builds the EPFO ECR text with the revealed UAN, a person with none revealed as null', async () => {
    const { svc } = build([slip('a', 'Asha', 180_000, 0), slip('b', 'Ravi', 90_000, 0)]);
    const out = await svc.statutoryReturn(as('ACCOUNTS'), '2026-10', 'EPFO_ECR');
    expect(out).toEqual({ fileName: 'ecr-2026-10.txt', csv: 'ECR-FILE', contentType: 'text/plain; charset=utf-8' });
    const people = vi.mocked(epfoEcrFile).mock.calls[0]![1];
    expect(people.map((p) => [p.name, p.uan, p.esicNumber, p.pfPaise, p.wagesPaise, p.employeePfPaise])).toEqual([
      ['Asha', '100200300400', null, 180_000, 3_050_000, 150_000],
      ['Ravi', null, null, 90_000, 3_050_000, 150_000],
    ]);
    expect(epfoEcrFile).toHaveBeenCalledWith('2026-10', expect.any(Array));
  });

  it('builds the ESIC contribution sheet with its own file name', async () => {
    const { svc } = build([slip('a', 'Asha', 0, 40_000)]);
    const out = await svc.statutoryReturn(as('BOSS'), '2026-10', 'ESIC_SHEET');
    expect(out).toEqual({ fileName: 'esic-contribution-2026-10.csv', csv: 'ESIC-SHEET', contentType: 'text/csv; charset=utf-8' });
    expect(vi.mocked(esicContributionSheet).mock.calls[0]![1][0]).toMatchObject({ esicPaise: 40_000, unpaidHalfDays: 1 });
  });
});
