import { vi } from 'vitest';
import type { PrismaService } from '../prisma/prisma.service.js';
import type { ExportPayrollProfitabilityQuery } from './dto/export-payroll-profitability.query.js';
import type { ListPayrollProfitabilityQuery } from './dto/list-payroll-profitability.query.js';
import { PayrollProfitabilityService } from './payroll-profitability.service.js';

const AGENCY = '00000000-0000-4000-8000-000000000001';
const boss = { agencyId: AGENCY, id: 'b', role: 'BOSS' as const, reportsToId: null };

const totals = {
  groups: 0n,
  headcount: 0n,
  payslipCount: 0n,
  invoicedPaise: 0n,
  writtenOffPaise: 0n,
  noteAdjustmentPaise: 0n,
  expectedFeePaise: 0n,
  grossPaise: 0n,
  benefitsPaise: 0n,
  adjustmentsPaise: 0n,
  employerCostPaise: 0n,
  outstandingPaise: 0n,
  extrasCostPaise: 0n,
  extrasBilledPaise: 0n,
};

function setup(rows: object[] = []) {
  const queryRaw = vi.fn().mockResolvedValueOnce([totals]).mockResolvedValueOnce(rows);
  const prisma = {
    $transaction: vi.fn((fn: (tx: unknown) => unknown) => fn({ $queryRaw: queryRaw })),
  } as unknown as PrismaService;
  return { service: new PayrollProfitabilityService(prisma), queryRaw };
}

/** Every bound value and SQL fragment of a tagged-template call, nested fragments included. */
function flatten(arg: unknown, out: { text: string[]; values: unknown[] }) {
  if (Array.isArray(arg)) {
    out.text.push(...arg.filter((x): x is string => typeof x === 'string'));
    return;
  }
  if (arg && typeof arg === 'object' && 'strings' in arg && 'values' in arg) {
    const sql = arg as { strings: string[]; values: unknown[] };
    out.text.push(...sql.strings);
    for (const v of sql.values) flatten(v, out);
    return;
  }
  out.values.push(arg);
}
const parts = (call: unknown[]) => {
  const out = { text: [] as string[], values: [] as unknown[] };
  for (const a of call) flatten(a, out);
  return out;
};

const list = (over: object = {}) =>
  ({ month: '2026-10', page: 1, pageSize: 20, ...over }) as ListPayrollProfitabilityQuery;

describe('payroll profitability filters', () => {
  it('filters by one client and by a client name search, escaping the search', async () => {
    const { service, queryRaw } = setup();
    await service.list(boss, list({ clientId: 'c1', q: '50%_x' }));
    const p = parts(queryRaw.mock.calls[0] as unknown[]);
    expect(p.values).toContain('c1');
    expect(p.values.some((v) => typeof v === 'string' && v.includes('50') && v.includes('x'))).toBe(true);
    expect(p.text.join('?')).toContain('c."id" =');
    expect(p.text.join('?')).toContain('ILIKE');
  });

  it('adds neither filter when none is given', async () => {
    const { service, queryRaw } = setup();
    await service.list(boss, list());
    const text = parts(queryRaw.mock.calls[0] as unknown[]).text.join('?');
    expect(text).not.toContain('c."id" =');
    expect(text).not.toContain('ILIKE');
  });

  it('reads one row per client and site when asked, showing the site and no-site rows', async () => {
    const row = {
      ...totals,
      clientId: 'c1',
      clientName: 'Acme',
      clientCode: 7,
      sites: 'Pune',
      siteCount: 2n,
      site: 'Pune',
    };
    const { service, queryRaw } = setup([row, { ...row, site: null }]);
    const page = await service.list(boss, list({ bySite: true, clientId: 'c1', q: 'ac' }));
    expect(page.items.map((i) => i.site)).toEqual(['Pune', '']);
    expect(parts(queryRaw.mock.calls[0] as unknown[]).text.join('?')).toContain('site_cost');
  });

  it('reads per site with no client or search filter', async () => {
    const { service, queryRaw } = setup();
    await service.list(boss, list({ bySite: true }));
    const text = parts(queryRaw.mock.calls[0] as unknown[]).text.join('?');
    expect(text).toContain('site_cost');
    expect(text).not.toContain('ILIKE');
  });

  it('shows a client with no sites text as an empty string', async () => {
    const { service } = setup([{ ...totals, clientId: 'c1', clientName: 'Acme', clientCode: 7, sites: null, siteCount: 0n }]);
    const page = await service.list(boss, list());
    expect(page.items[0]).toMatchObject({ sites: '', site: null, siteCount: 0 });
  });

  it('exports with a client and search filter on the same query as the screen', async () => {
    const { service, queryRaw } = setup();
    const out = await service.export(boss, { month: '2026-10', format: 'CSV', clientId: 'c1', q: 'ac' } as ExportPayrollProfitabilityQuery);
    expect(out.fileName).toBe('payroll-profitability-2026-10.csv');
    expect(parts(queryRaw.mock.calls[0] as unknown[]).values).toContain('c1');
  });
});
