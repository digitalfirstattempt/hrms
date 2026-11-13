import { NotFoundException } from '@nestjs/common';
import { siteKeyOf } from '@fa/shared';
import { vi } from 'vitest';
import type { AppSettingsService } from '../app-settings/app-settings.service.js';
import type { FeeRevisionsService } from '../clients/fee-revisions.service.js';
import { invoiceScope } from '../common/data-scope.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { InvoicesService } from './invoices.service.js';

vi.mock('./billing-due-page.js', () => ({ billingDuePage: vi.fn() }));
vi.mock('./receivables-aging.js', () => ({ receivablesAgingPage: vi.fn() }));
import { billingDuePage } from './billing-due-page.js';
import { receivablesAgingPage } from './receivables-aging.js';

const AGENCY = '00000000-0000-4000-8000-000000000001';
const accounts = { agencyId: AGENCY, id: 'acc1', role: 'ACCOUNTS' as const };
/** 13 Nov 2026 India. */
const NOW = new Date('2026-11-13T06:00:00Z');
const d = (day: string) => new Date(`${day}T00:00:00Z`);

function summaryRow(over: Record<string, unknown> = {}) {
  return {
    id: 'inv1',
    code: 4,
    number: 'FA/26-27/0004',
    clientId: 'c1',
    clientName: 'Acme',
    invoiceDate: d('2026-10-01'),
    dueDate: d('2026-10-31'),
    subtotalPaise: 100_000,
    exemptPaise: 0,
    cgstPaise: 9_000,
    sgstPaise: 9_000,
    igstPaise: 0,
    totalPaise: 118_000,
    settledPaise: 18_000,
    status: 'ISSUED',
    kind: 'PLACEMENT',
    billingMonth: null,
    supplementary: false,
    site: null,
    costCentre: null,
    taxTreatment: 'GST',
    createdAt: new Date('2026-10-01T05:00:00Z'),
    _count: { lines: 2 },
    lines: [{ candidateName: 'Deepa', requirementTitle: 'Java Dev' }],
    ...over,
  };
}

function build() {
  const fields = { totalPaise: 'TOTAL', settledPaise: 'SETTLED' };
  const prisma = {
    invoice: {
      fields,
      findMany: vi.fn().mockResolvedValue([]),
      count: vi.fn().mockResolvedValue(0),
      aggregate: vi.fn().mockResolvedValue({
        _sum: { totalPaise: null, settledPaise: null, subtotalPaise: null },
      }),
      findFirst: vi.fn(),
    },
    $transaction: vi.fn((arg: unknown) =>
      typeof arg === 'function'
        ? (arg as (t: object) => unknown)({ joining: { findMany: vi.fn().mockResolvedValue([]) } })
        : Promise.all(arg as Promise<unknown>[]),
    ),
  };
  const settings = { get: vi.fn().mockResolvedValue(30) };
  const revisions = { applyInForce: vi.fn().mockResolvedValue(undefined) };
  const svc = new InvoicesService(
    prisma as unknown as PrismaService,
    settings as unknown as AppSettingsService,
    revisions as unknown as FeeRevisionsService,
  );
  return { svc, prisma, settings, revisions };
}

const q = { page: 1, pageSize: 20 };

describe('InvoicesService.list filters', () => {
  it('puts the scope first and adds every filter', async () => {
    const { svc, prisma } = build();
    await svc.list(
      accounts,
      {
        ...q,
        clientId: 'c1',
        kind: 'STAFFING',
        standing: 'OVERDUE',
        outstanding: true,
        from: '2026-10-01',
        to: '2026-10-31',
        costCentre: 'CC-1',
        site: 'Pune Office',
        q: 'inv-12',
      },
      NOW,
    );
    const where = (prisma.invoice.findMany.mock.calls[0]![0] as { where: { AND: object[] } }).where;
    expect(where.AND[0]).toEqual(invoiceScope(accounts));
    expect(where.AND[1]).toEqual({ clientId: 'c1' });
    expect(where.AND[2]).toEqual({ kind: 'STAFFING' });
    expect(where.AND).toContainEqual({ invoiceDate: { gte: d('2026-10-01') } });
    expect(where.AND).toContainEqual({ invoiceDate: { lte: d('2026-10-31') } });
    expect(where.AND).toContainEqual({ costCentre: { equals: 'CC-1', mode: 'insensitive' } });
    const siteFilter = where.AND.find((f) => 'OR' in f && JSON.stringify(f).includes(siteKeyOf('Pune Office'))) as {
      OR: object[];
    };
    expect(siteFilter.OR[0]).toEqual({ siteKey: siteKeyOf('Pune Office') });
    const search = where.AND.at(-1) as { OR: object[] };
    const contains = { contains: 'inv-12', mode: 'insensitive' };
    expect(search.OR).toEqual(
      expect.arrayContaining([
        { clientName: contains },
        { number: contains },
        { site: contains },
        { costCentre: contains },
        { code: 12 },
      ]),
    );
    expect(prisma.invoice.count).toHaveBeenCalledWith({ where });
  });

  it('adds only the scope when no filter is given', async () => {
    const { svc, prisma } = build();
    await svc.list(accounts, q, NOW);
    const where = (prisma.invoice.findMany.mock.calls[0]![0] as { where: { AND: object[] } }).where;
    expect(where.AND).toHaveLength(1);
  });

  it.each([
    ['INV-0007', 7],
    ['inv 8', 8],
    ['9', 9],
  ])('reads %s as invoice code %i', async (text, code) => {
    const { svc, prisma } = build();
    await svc.list(accounts, { ...q, q: text }, NOW);
    const where = (prisma.invoice.findMany.mock.calls[0]![0] as { where: { AND: { OR?: object[] }[] } }).where;
    expect(where.AND.at(-1)?.OR).toContainEqual({ code });
  });

  it('does not read a plain name as a code', async () => {
    const { svc, prisma } = build();
    await svc.list(accounts, { ...q, q: 'Acme' }, NOW);
    const where = (prisma.invoice.findMany.mock.calls[0]![0] as { where: { AND: { OR?: object[] }[] } }).where;
    expect(JSON.stringify(where.AND.at(-1)?.OR)).not.toContain('"code"');
  });

  it('maps a row with its standing, what is outstanding, the first line and the month', async () => {
    const { svc, prisma } = build();
    prisma.invoice.findMany.mockResolvedValue([
      summaryRow(),
      summaryRow({
        id: 'inv2',
        kind: 'STAFFING',
        billingMonth: d('2026-10-01'),
        settledPaise: 118_000,
        lines: [],
      }),
    ]);
    prisma.invoice.count.mockResolvedValue(2);
    prisma.invoice.aggregate.mockResolvedValue({
      _sum: { subtotalPaise: 200_000, totalPaise: 236_000, settledPaise: 136_000 },
    });
    const page = await svc.list(accounts, q, NOW);
    expect(page.total).toBe(2);
    expect(page.items[0]).toMatchObject({
      client: { id: 'c1', name: 'Acme' },
      invoiceDate: '2026-10-01',
      dueDate: '2026-10-31',
      outstandingPaise: 100_000,
      standing: 'OVERDUE',
      lineCount: 2,
      firstLine: { candidateName: 'Deepa', requirementTitle: 'Java Dev' },
      createdAt: '2026-10-01T05:00:00.000Z',
      billingMonth: null,
    });
    expect(page.items[1]).toMatchObject({
      billingMonth: '2026-10-01',
      outstandingPaise: 0,
      standing: 'PAID',
      firstLine: null,
    });
  });
});

describe('InvoicesService.findOne', () => {
  it('answers 404 outside the invoice scope', async () => {
    const { svc, prisma } = build();
    prisma.invoice.findFirst.mockResolvedValue(null);
    await expect(svc.findOne(accounts, 'inv1', NOW)).rejects.toBeInstanceOf(NotFoundException);
    expect(prisma.invoice.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({ where: { AND: [{ id: 'inv1' }, invoiceScope(accounts)] } }),
    );
  });
});

describe('InvoicesService.billingDue', () => {
  it('reads the page ids in SQL, the rows under the billable scope, and keeps the SQL order, dropping an id with no readable row', async () => {
    const { svc, prisma, revisions } = build();
    vi.mocked(billingDuePage).mockResolvedValue({
      ids: ['j2', 'j1', 'j9'],
      total: 3,
      counts: { DUE: 2, UPCOMING: 1 },
    } as never);
    const row = (id: string) => ({
      id,
      submissionId: `s-${id}`,
      joiningDate: d('2026-10-01'),
      billingDays: 30,
      submission: {
        candidate: { id: 'c', code: 1, name: 'Deepa' },
        requirement: {
          id: 'r',
          title: 'Java Dev',
          feePaise: null,
          clientId: 'c1',
          client: { id: 'c1', name: 'Acme', gstin: null, status: 'ACTIVE', feeModel: 'PER_JOINING', feePaise: 100, billingDays: 30, creditDays: null },
        },
      },
      invoiceLines: [],
    });
    prisma.$transaction.mockImplementationOnce(((fn: (t: object) => unknown) =>
      fn({ joining: { findMany: vi.fn().mockResolvedValue([row('j1'), row('j2')]) } })) as never);
    const page = await svc.billingDue(accounts, { ...q, status: 'DUE', clientId: 'c1', q: 'ac' }, NOW);
    expect(billingDuePage).toHaveBeenCalledWith(expect.anything(), accounts, {
      clientId: 'c1',
      q: 'ac',
      status: 'DUE',
      skip: 0,
      take: 20,
      today: '2026-11-13',
    });
    expect(page.items.map((i) => i.joiningId)).toEqual(['j2', 'j1']);
    expect(page).toMatchObject({ total: 3, dueCount: 2, upcomingCount: 1, page: 1, pageSize: 20 });
    expect(revisions.applyInForce).toHaveBeenCalledWith(expect.any(Array), '2026-11-13');
  });

  it('reads no joinings when the page is empty', async () => {
    const { svc, prisma } = build();
    vi.mocked(billingDuePage).mockResolvedValue({ ids: [], total: 0, counts: { DUE: 0, UPCOMING: 0 } } as never);
    const findMany = vi.fn();
    prisma.$transaction.mockImplementationOnce(((fn: (t: object) => unknown) => fn({ joining: { findMany } })) as never);
    const page = await svc.billingDue(accounts, q, NOW);
    expect(findMany).not.toHaveBeenCalled();
    expect(page.items).toEqual([]);
  });
});

describe('InvoicesService.receivablesAging', () => {
  it('passes the India day and the page to the SQL helper and returns its figures', async () => {
    const { svc } = build();
    vi.mocked(receivablesAgingPage).mockResolvedValue({
      rows: [{ client: { id: 'c1', name: 'Acme' }, invoiceCount: 1, bucketPaise: [1], outstandingPaise: 1 }],
      total: 1,
      buckets: [],
      outstandingPaise: 1,
    } as never);
    const page = await svc.receivablesAging(accounts, { ...q, clientId: 'c1', q: 'ac' }, NOW);
    expect(receivablesAgingPage).toHaveBeenCalledWith(expect.anything(), accounts, {
      clientId: 'c1',
      q: 'ac',
      skip: 0,
      take: 20,
      today: '2026-11-13',
    });
    expect(page).toMatchObject({ total: 1, outstandingPaise: 1, page: 1, pageSize: 20 });
    expect(page.items).toHaveLength(1);
  });
});
