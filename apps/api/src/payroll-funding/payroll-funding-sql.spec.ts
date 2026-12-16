import { ForbiddenException } from '@nestjs/common';
import type { Caller } from '../cost-sheet/cost-sheet-sql.js';
import { payrollFundingCtes } from './payroll-funding-sql.js';

const AGENCY = '00000000-0000-4000-8000-000000000001';
const caller = (role: Caller['role'], id = 'u1'): Caller => ({
  agencyId: AGENCY,
  id,
  role,
  reportsToId: null,
});
const base = { month: '2026-10', today: '2026-10-05', payoutDay: 7 };
const dateOf = (d: unknown) => (d as Date).toISOString().slice(0, 10);

describe('payrollFundingCtes', () => {
  it('ends in the grouped CTE with the shortage, surplus and uncovered figures', () => {
    const sql = payrollFundingCtes(caller('BOSS'), base).sql;
    expect(sql).toContain('grouped AS');
    expect(sql).toContain('"uncoveredPaise"');
    expect(sql).toContain('"surplusPaise"');
    expect(sql).toContain('"exposurePaise"');
    expect(sql.trimEnd().endsWith(')')).toBe(true);
  });

  it('nets a promise by the in-time rule: live, due by the payout day, never more than the shortage', () => {
    const { sql, values } = payrollFundingCtes(caller('BOSS'), base);
    expect(sql).toContain('fp."expectedOn" >=');
    expect(sql).toContain('fp."expectedOn" <=');
    expect(sql).toContain('fp."archivedAt" IS NULL');
    expect(sql).toContain('GREATEST(p0."inTimeGrossPaise" - (');
    expect(sql).toContain('p."createdAt" > p0."sinceAt"');
    expect(sql).toContain('e."createdAt" > p0."sinceAt"');
    expect(sql).toContain('LEAST(s."shortagePaise", s."inTimePaise")');
    expect(sql).toContain(
      '(s."shortagePaise" - LEAST(s."shortagePaise", s."inTimePaise"))::bigint AS "uncoveredPaise"',
    );
    const dates = values.filter((v) => v instanceof Date).map(dateOf);
    expect(dates).toContain('2026-10-01');
    expect(dates).toContain('2026-10-31');
    expect(dates).toContain('2026-10-05');
    expect(dates).toContain('2026-11-07');
  });

  it('moves the payout date with the payout day setting', () => {
    const { values } = payrollFundingCtes(caller('BOSS'), {
      ...base,
      payoutDay: 15,
    });
    const dates = values.filter((v) => v instanceof Date).map(dateOf);
    expect(dates).toContain('2026-11-15');
    expect(dates).not.toContain('2026-11-07');
  });

  it.each(['BOSS', 'ACCOUNTS'] as const)(
    'scopes %s to the agency only',
    (role) => {
      const { sql, values } = payrollFundingCtes(caller(role), base);
      expect(sql).not.toContain('"managerId"');
      expect(values).toContain(AGENCY);
    },
  );

  it('scopes a Manager to the clients they run', () => {
    const { sql, values } = payrollFundingCtes(caller('MANAGER', 'mgr'), base);
    expect(sql).toContain('c."managerId" =');
    expect(values).toContain('mgr');
    expect(values).toContain(AGENCY);
  });

  it.each(['TL', 'RECRUITER'] as const)('refuses a %s', (role) => {
    expect(() => payrollFundingCtes(caller(role), base)).toThrow(
      ForbiddenException,
    );
  });

  it('adds the client and search filters only when asked, escaping the search', () => {
    const plain = payrollFundingCtes(caller('BOSS'), base);
    expect(plain.sql).not.toContain('AND c."id" =');
    expect(plain.sql).not.toContain('ILIKE');
    const filtered = payrollFundingCtes(caller('BOSS'), {
      ...base,
      clientId: 'client-1',
      q: '50%_x',
    });
    expect(filtered.sql).toContain('AND c."id" =');
    expect(filtered.sql).toContain('c."name" ILIKE');
    expect(filtered.values).toContain('client-1');
    expect(filtered.values).toContain('%50\\%\\_x%');
  });
});
