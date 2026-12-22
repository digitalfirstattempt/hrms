import { ForbiddenException } from '@nestjs/common';
import {
  costClientScope,
  payrollCtes,
  payrollSplitCtes,
  peopleOf,
  seesEveryClient,
  type Caller,
} from './cost-sheet-sql.js';

const AGENCY = '00000000-0000-4000-8000-000000000001';
const as = (role: Caller['role']): Caller => ({
  agencyId: AGENCY,
  id: 'u1',
  role,
  reportsToId: null,
});

describe('payrollSplitCtes (T-2508, D-22508b)', () => {
  const { sql, values } = payrollSplitCtes('2026-02', AGENCY);

  it('reads one month of one agency', () => {
    const days = values
      .filter((v) => v instanceof Date)
      .map((v) => v.toISOString().slice(0, 10));
    expect(new Set(days)).toEqual(new Set(['2026-02-01', '2026-02-28']));
    expect(values).toContain(AGENCY);
  });

  it('splits the live monthly payslip by the days worked on each deployment', () => {
    expect(sql).toContain('p."weekStart" IS NULL AND p."archivedAt" IS NULL');
    for (const column of [
      'grossPaise',
      'benefitsPaise',
      'adjustmentsPaise',
      'employerContributionsPaise',
      'netPayPaise',
      'disbursedPaise',
    ]) {
      // Two rounded running amounts, so the rows of a person add back to the payslip.
      expect(sql).toContain(
        `COALESCE(ROUND(w."${column}"::numeric * w."cum" / NULLIF(w."tot", 0)) - ROUND(w."${column}"::numeric * (w."cum" - w."payDays") / NULLIF(w."tot", 0)), 0) AS "${column}"`,
      );
    }
  });

  it('gives none of the payslip to the days a settlement paid, unless that payslip covered it', () => {
    expect(sql).toContain(
      'MAX("lastWorkingDay") AS "day" FROM settled WHERE NOT "coveredByPayslip"',
    );
    expect(sql).toContain('g."day"::date > d."through"');
  });

  it('charges an approved settlement to its own deployment, never split', () => {
    expect(sql).toContain('s."status" = \'APPROVED\'');
    expect(sql).toContain('LEFT JOIN settled s ON s."deploymentId" = w."id"');
    expect(sql).toContain('1 * s."salaryDuePaise"');
    expect(sql).not.toContain('w."settlementPaise"');
  });

  it('keeps weekly pay apart from the cost', () => {
    expect(sql).toContain('p."weekStart" IS NOT NULL');
    expect(sql).toContain('AS "weeklyPaise"');
  });

  it('leaves the main deployment to the staffing invoice', () => {
    expect(sql).not.toContain('main AS');
    expect(payrollCtes('2026-02').sql).toContain('main AS');
  });
});

describe('who reads what the cost sheet leaves out', () => {
  it.each([
    ['BOSS', true],
    ['ACCOUNTS', true],
    ['MANAGER', false],
    ['TL', false],
    ['RECRUITER', false],
  ] as const)('%s sees every client: %s', (role, all) => {
    expect(seesEveryClient(as(role))).toBe(all);
  });

  it('refuses a Team Lead and a Recruiter', () => {
    expect(() => costClientScope(as('TL'))).toThrow(ForbiddenException);
    expect(() => costClientScope(as('RECRUITER'))).toThrow(ForbiddenException);
  });
});

describe('peopleOf', () => {
  it('turns the database counts into numbers', () => {
    expect(
      peopleOf({
        headcount: 7n,
        payslipCount: 4n,
        settlementCount: 3n,
        weeklyCount: 1n,
        unpaidCount: 0n,
      }),
    ).toEqual({
      headcount: 7,
      payslipCount: 4,
      settlementCount: 3,
      weeklyCount: 1,
      unpaidCount: 0,
    });
  });
});
