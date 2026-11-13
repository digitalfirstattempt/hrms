import { BadRequestException, ConflictException } from '@nestjs/common';
import { vi } from 'vitest';
import { invoiceClientScope } from '../common/data-scope.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { StaffingBulkService } from './staffing-bulk.service.js';
import type { StaffingInvoicesService } from './staffing-invoices.service.js';

const AGENCY = '00000000-0000-4000-8000-000000000001';
const accounts = { agencyId: AGENCY, id: 'acc1', role: 'ACCOUNTS' as const, reportsToId: null };
/** 13 Nov 2026 India. */
const NOW = new Date('2026-11-13T06:00:00Z');

function build() {
  const prisma = {
    client: {
      count: vi.fn().mockResolvedValue(0),
      findMany: vi.fn().mockResolvedValue([]),
    },
  };
  const staffing = {
    sites: vi.fn().mockResolvedValue({ mode: 'CONSOLIDATED', sites: [] }),
    preview: vi.fn().mockResolvedValue({
      existingInvoice: null,
      basis: { headcount: 12 },
      subtotalPaise: 100_000,
      totalPaise: 118_000,
      warning: null,
      availableExtras: [],
    }),
    raise: vi.fn().mockResolvedValue({ id: 'inv1', number: 'FA/26-27/0001', totalPaise: 118_000 }),
  };
  return {
    svc: new StaffingBulkService(
      prisma as unknown as PrismaService,
      staffing as unknown as StaffingInvoicesService,
    ),
    prisma,
    staffing,
  };
}

const q = { month: '2026-10', page: 1, pageSize: 20 };

describe('StaffingBulkService.preview', () => {
  it('refuses a month that has not started, by the India date', async () => {
    const { svc, prisma } = build();
    await expect(svc.preview(accounts, { ...q, month: '2026-12' }, NOW)).rejects.toThrow(
      "can't be invoiced",
    );
    expect(prisma.client.count).not.toHaveBeenCalled();
    // 30 Nov 20:00 UTC is already 1 Dec in India
    await expect(
      svc.preview(accounts, { ...q, month: '2026-12' }, new Date('2026-11-30T20:00:00Z')),
    ).resolves.toBeDefined();
  });

  it('lists live payroll-staffing clients in scope, searchable by name, by name order', async () => {
    const { svc, prisma } = build();
    await svc.preview(accounts, { ...q, q: 'acm' }, NOW);
    const where = {
      AND: [
        invoiceClientScope(accounts),
        {
          archivedAt: null,
          serviceType: { in: ['PAYROLL_STAFFING', 'BOTH'] },
          name: { contains: 'acm', mode: 'insensitive' },
        },
      ],
    };
    expect(prisma.client.count).toHaveBeenCalledWith({ where });
    expect(prisma.client.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where,
        orderBy: [{ name: 'asc' }, { id: 'asc' }],
        skip: 0,
        take: 20,
      }),
    );
    await svc.preview(accounts, q, NOW);
    const plain = (prisma.client.findMany.mock.calls[1]![0] as { where: { AND: { name?: unknown }[] } }).where;
    expect(plain.AND[1]).not.toHaveProperty('name');
  });

  it('shows a READY row with its headcount and totals for a client billed once', async () => {
    const { svc, prisma, staffing } = build();
    prisma.client.count.mockResolvedValue(1);
    prisma.client.findMany.mockResolvedValue([{ id: 'c1', name: 'Acme' }]);
    const page = await svc.preview(accounts, q, NOW);
    expect(staffing.preview).toHaveBeenCalledWith(
      accounts,
      { clientId: 'c1', month: '2026-10', site: null },
      NOW,
    );
    expect(page).toMatchObject({ total: 1, page: 1, pageSize: 20 });
    expect(page.items[0]).toEqual({
      clientId: 'c1',
      clientName: 'Acme',
      rows: [
        {
          site: null,
          status: 'READY',
          problem: null,
          headcount: 12,
          subtotalPaise: 100_000,
          totalPaise: 118_000,
          warning: null,
          invoice: null,
        },
      ],
    });
  });

  it('marks a month that already has an invoice as INVOICED and keeps its number', async () => {
    const { svc, prisma, staffing } = build();
    prisma.client.findMany.mockResolvedValue([{ id: 'c1', name: 'Acme' }]);
    staffing.preview.mockResolvedValue({
      existingInvoice: { id: 'inv9', number: 'FA/26-27/0009' },
      basis: { headcount: 3 },
      subtotalPaise: 1,
      totalPaise: 2,
      warning: 'Short of the minimum',
    });
    const page = await svc.preview(accounts, q, NOW);
    expect(page.items[0]?.rows[0]).toMatchObject({
      status: 'INVOICED',
      invoice: { id: 'inv9', number: 'FA/26-27/0009' },
      warning: 'Short of the minimum',
    });
  });

  it('gives a client billed per site one row per site', async () => {
    const { svc, prisma, staffing } = build();
    prisma.client.findMany.mockResolvedValue([{ id: 'c1', name: 'Acme' }]);
    staffing.sites.mockResolvedValue({ mode: 'PER_SITE', sites: [{ site: 'Pune' }, { site: 'Delhi' }] });
    const page = await svc.preview(accounts, q, NOW);
    expect(page.items[0]?.rows.map((r) => r.site)).toEqual(['Pune', 'Delhi']);
    expect(staffing.preview).toHaveBeenCalledTimes(2);
  });

  it('falls back to one row when a per-site client has no billable site yet', async () => {
    const { svc, prisma, staffing } = build();
    prisma.client.findMany.mockResolvedValue([{ id: 'c1', name: 'Acme' }]);
    staffing.sites.mockResolvedValue({ mode: 'PER_SITE', sites: [] });
    const page = await svc.preview(accounts, q, NOW);
    expect(page.items[0]?.rows.map((r) => r.site)).toEqual([null]);
  });

  it('shows a refusal of the site lookup as a PROBLEM row and rethrows a bug', async () => {
    const { svc, prisma, staffing } = build();
    prisma.client.findMany.mockResolvedValue([{ id: 'c1', name: 'Acme' }]);
    staffing.sites.mockRejectedValueOnce(new ConflictException('Terms are not set.'));
    const page = await svc.preview(accounts, q, NOW);
    expect(page.items[0]?.rows).toEqual([
      {
        site: null,
        status: 'PROBLEM',
        problem: 'Terms are not set.',
        headcount: null,
        subtotalPaise: null,
        totalPaise: null,
        warning: null,
        invoice: null,
      },
    ]);
    staffing.sites.mockRejectedValueOnce(new Error('db down'));
    await expect(svc.preview(accounts, q, NOW)).rejects.toThrow('db down');
  });

  it('shows a refused preview as a PROBLEM row for that site only, and rethrows a bug', async () => {
    const { svc, prisma, staffing } = build();
    prisma.client.findMany.mockResolvedValue([{ id: 'c1', name: 'Acme' }]);
    staffing.sites.mockResolvedValue({ mode: 'PER_SITE', sites: [{ site: 'Pune' }, { site: 'Delhi' }] });
    staffing.preview
      .mockRejectedValueOnce(new BadRequestException('No approved timesheets.'))
      .mockResolvedValueOnce({
        existingInvoice: null,
        basis: { headcount: 2 },
        subtotalPaise: 1,
        totalPaise: 1,
        warning: null,
      });
    const page = await svc.preview(accounts, q, NOW);
    expect(page.items[0]?.rows.map((r) => [r.site, r.status, r.problem])).toEqual([
      ['Pune', 'PROBLEM', 'No approved timesheets.'],
      ['Delhi', 'READY', null],
    ]);
    staffing.preview.mockRejectedValueOnce(new TypeError('oops'));
    await expect(svc.preview(accounts, q, NOW)).rejects.toThrow('oops');
  });
});

describe('StaffingBulkService.raise', () => {
  const dto = (items: object[], extra: object = {}) =>
    ({ month: '2026-10', items, ...extra }) as never;
  const onRaised = vi.fn().mockResolvedValue(undefined);

  beforeEach(() => onRaised.mockClear());

  it('refuses a month that has not started', async () => {
    const { svc } = build();
    await expect(
      svc.raise(accounts, { month: '2026-12', items: [] } as never, onRaised, NOW),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('refuses the same client and site ticked twice, comparing sites by their site key', async () => {
    const { svc, prisma } = build();
    await expect(
      svc.raise(
        accounts,
        dto([
          { clientId: 'c1', site: 'Pune Office' },
          { clientId: 'c1', site: ' pune  office ' },
        ]),
        onRaised,
        NOW,
      ),
    ).rejects.toThrow('ticked twice');
    expect(prisma.client.findMany).not.toHaveBeenCalled();
  });

  it('allows the same client at two different sites and one client with and without a site', async () => {
    const { svc, prisma } = build();
    prisma.client.findMany.mockResolvedValue([{ id: 'c1', name: 'Acme' }]);
    await expect(
      svc.raise(
        accounts,
        dto([{ clientId: 'c1', site: 'Pune' }, { clientId: 'c1', site: 'Delhi' }, { clientId: 'c1' }]),
        onRaised,
        NOW,
      ),
    ).resolves.toMatchObject({ raised: 3, failed: 0 });
  });

  it('looks client names up inside the invoice scope', async () => {
    const { svc, prisma } = build();
    await svc.raise(accounts, dto([{ clientId: 'c1' }, { clientId: 'c2' }]), onRaised, NOW);
    expect(prisma.client.findMany).toHaveBeenCalledWith({
      where: { AND: [{ id: { in: ['c1', 'c2'] } }, invoiceClientScope(accounts)] },
      select: { id: true, name: true },
    });
  });

  it('raises each ticked invoice from its own preview, billing exactly the included extras, and tells the caller after each', async () => {
    const { svc, prisma, staffing } = build();
    prisma.client.findMany.mockResolvedValue([{ id: 'c1', name: 'Acme' }]);
    staffing.preview.mockResolvedValue({
      availableExtras: [
        { id: 'e1', included: true },
        { id: 'e2', included: false },
        { id: 'e3', included: true },
      ],
    });
    const out = await svc.raise(
      accounts,
      dto([{ clientId: 'c1', site: 'Pune' }], { invoiceDate: '2026-11-10' }),
      onRaised,
      NOW,
    );
    expect(staffing.raise).toHaveBeenCalledWith(
      accounts,
      {
        clientId: 'c1',
        month: '2026-10',
        site: 'Pune',
        invoiceDate: '2026-11-10',
        extraIds: ['e1', 'e3'],
      },
      NOW,
    );
    expect(onRaised).toHaveBeenCalledWith({ invoiceId: 'inv1', clientId: 'c1' });
    expect(out).toEqual({
      raised: 1,
      failed: 0,
      results: [
        {
          clientId: 'c1',
          clientName: 'Acme',
          site: 'Pune',
          invoice: { id: 'inv1', number: 'FA/26-27/0001' },
          totalPaise: 118_000,
          error: null,
        },
      ],
    });
  });

  it('defaults a missing site and invoice date to null and a client outside the scope to a null name', async () => {
    const { svc, staffing } = build();
    staffing.preview.mockResolvedValue({ availableExtras: [] });
    const out = await svc.raise(accounts, dto([{ clientId: 'c9' }]), onRaised, NOW);
    expect(staffing.preview).toHaveBeenCalledWith(
      accounts,
      { clientId: 'c9', month: '2026-10', site: null, invoiceDate: null },
      NOW,
    );
    expect(out.results[0]).toMatchObject({ clientName: null, site: null });
  });

  it('reports a refused raise and still raises the others', async () => {
    const { svc, prisma, staffing } = build();
    prisma.client.findMany.mockResolvedValue([
      { id: 'c1', name: 'Acme' },
      { id: 'c2', name: 'Beta' },
    ]);
    staffing.preview.mockResolvedValue({ availableExtras: [] });
    staffing.raise
      .mockRejectedValueOnce(new ConflictException('Already invoiced.'))
      .mockResolvedValueOnce({ id: 'inv2', number: 'FA/26-27/0002', totalPaise: 5 });
    const out = await svc.raise(accounts, dto([{ clientId: 'c1' }, { clientId: 'c2' }]), onRaised, NOW);
    expect(out).toMatchObject({ raised: 1, failed: 1 });
    expect(out.results[0]).toEqual({
      clientId: 'c1',
      clientName: 'Acme',
      site: null,
      invoice: null,
      totalPaise: null,
      error: 'Already invoiced.',
    });
    expect(onRaised).toHaveBeenCalledOnce();
  });

  it('stops and rethrows on an unexpected error, never reporting a bug as a client problem', async () => {
    const { svc, staffing } = build();
    staffing.preview.mockResolvedValue({ availableExtras: [] });
    staffing.raise.mockRejectedValue(new Error('connection lost'));
    await expect(
      svc.raise(accounts, dto([{ clientId: 'c1' }]), onRaised, NOW),
    ).rejects.toThrow('connection lost');
  });
});
