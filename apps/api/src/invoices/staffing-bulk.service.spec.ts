import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import { READ_TRANSACTION } from '../common/transaction-options.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { StaffingBulkService } from './staffing-bulk.service.js';
import type { StaffingInvoicesService } from './staffing-invoices.service.js';

/** An archived client ticked in a bulk raise is a not-found row, never billed (T-2397, D-22397). */

const AGENCY = '00000000-0000-4000-8000-000000000001';
const ME = '6f1c2a4e-0b7d-4c1e-9a55-2d3f4b5c6d7e';
const ARCHIVED = '3e5b8c4d-6f70-4b92-9cde-4f5a6b7c8d9e';
const NOW = new Date('2026-10-13T19:00:00Z');
const OWNER = {
  agencyId: AGENCY,
  id: ME,
  role: 'BOSS' as const,
  reportsToId: null,
};
const MANAGER = { ...OWNER, role: 'MANAGER' as const };

function setup() {
  const findMany = vi.fn().mockResolvedValue([]);
  const staffing = {
    preview: vi
      .fn()
      .mockRejectedValue(new NotFoundException('This client was not found.')),
    raise: vi.fn(),
  };
  const service = new StaffingBulkService(
    { client: { findMany } } as unknown as PrismaService,
    staffing as unknown as StaffingInvoicesService,
  );
  return { findMany, staffing, service };
}

describe('StaffingBulkService.raise: an archived client (T-2397)', () => {
  it('reports the row as not found, nameless, and raises nothing', async () => {
    const { findMany, staffing, service } = setup();
    const onRaised = vi.fn();
    await expect(
      service.raise(
        OWNER,
        { month: '2026-09', items: [{ clientId: ARCHIVED }] },
        onRaised,
        NOW,
      ),
    ).resolves.toEqual({
      raised: 0,
      failed: 1,
      results: [
        {
          clientId: ARCHIVED,
          clientName: null,
          site: null,
          invoice: null,
          totalPaise: null,
          error: 'This client was not found.',
        },
      ],
    });
    expect(staffing.raise).not.toHaveBeenCalled();
    expect(onRaised).not.toHaveBeenCalled();
    // The name lookup leaves archived clients out, next to the scope.
    const and = findMany.mock.calls[0]?.[0].where.AND;
    expect(and[0]).toEqual({ id: { in: [ARCHIVED] } });
    expect(and).toContainEqual({ archivedAt: null });
  });

  it('keeps the Manager scope beside the archive filter', async () => {
    const { findMany, service } = setup();
    await service.raise(
      MANAGER,
      { month: '2026-09', items: [{ clientId: ARCHIVED }] },
      vi.fn(),
      NOW,
    );
    expect(findMany.mock.calls[0]?.[0].where.AND).toEqual([
      { id: { in: [ARCHIVED] } },
      { managerId: ME },
      { archivedAt: null },
    ]);
  });
});

/** The wider bulk rules: the month check, the preview page, the per-site rows and the per-item raise. */

const C1 = '11111111-1111-4111-8111-111111111111';
const C2 = '22222222-2222-4222-8222-222222222222';
const C3 = '33333333-3333-4333-8333-333333333333';

type Mocks = ReturnType<typeof setupBulk>;

function setupBulk() {
  const prisma = {
    client: {
      count: vi.fn().mockResolvedValue(0),
      findMany: vi.fn().mockResolvedValue([]),
    },
    $transaction: vi.fn((ops: Promise<unknown>[], _options?: object) =>
      Promise.all(ops),
    ),
  };
  const staffing = {
    sites: vi.fn().mockResolvedValue({ mode: 'CONSOLIDATED', sites: [] }),
    preview: vi.fn(),
    raise: vi.fn(),
  };
  const service = new StaffingBulkService(
    prisma as unknown as PrismaService,
    staffing as unknown as StaffingInvoicesService,
  );
  return { prisma, staffing, service };
}

function previewOf(over: { existing?: { id: string; number: string } | null }) {
  return {
    basis: { headcount: 4 },
    subtotalPaise: 1000,
    totalPaise: 1180,
    warning: null,
    existingInvoice: over.existing ?? null,
    availableExtras: [
      { id: 'x1', included: true },
      { id: 'x2', included: false },
    ],
  };
}

function query(month: string, extra: object = {}) {
  return { month, page: 1, pageSize: 20, ...extra };
}

describe('StaffingBulkService.preview', () => {
  it('refuses a month after the India month before any read', async () => {
    const { prisma, service } = setupBulk();
    await expect(service.preview(OWNER, query('2026-11'), NOW)).rejects.toThrow(
      new BadRequestException(
        "A month that has not started can't be invoiced.",
      ),
    );
    expect(prisma.client.count).not.toHaveBeenCalled();
    expect(prisma.client.findMany).not.toHaveBeenCalled();
  });

  it('accepts the current India month (19:00 UTC is already the 14th there)', async () => {
    const { service } = setupBulk();
    await expect(
      service.preview(OWNER, query('2026-10'), NOW),
    ).resolves.toMatchObject({ items: [], total: 0 });
  });

  it('reads billable payroll clients in scope, never archived, one page, with count and rows on the same where', async () => {
    const { prisma, service } = setupBulk();
    await service.preview(
      MANAGER,
      query('2026-10', { q: 'dee', page: 3, pageSize: 5 }),
      NOW,
    );
    const where = {
      AND: [
        { managerId: ME },
        {
          archivedAt: null,
          serviceType: { in: ['PAYROLL_STAFFING', 'BOTH'] },
          name: { contains: 'dee', mode: 'insensitive' },
        },
      ],
    };
    expect(prisma.$transaction).toHaveBeenCalledWith(
      expect.any(Array),
      READ_TRANSACTION,
    );
    expect(prisma.client.count).toHaveBeenCalledWith({ where });
    expect(prisma.client.findMany).toHaveBeenCalledWith({
      where,
      orderBy: [{ name: 'asc' }, { id: 'asc' }],
      select: { id: true, name: true },
      skip: 10,
      take: 5,
    });
  });

  it('scopes the Owner to the agency and leaves the name filter out without a search', async () => {
    const { prisma, service } = setupBulk();
    await service.preview(OWNER, query('2026-10'), NOW);
    const where = prisma.client.count.mock.calls[0]?.[0].where;
    expect(where.AND[0]).toEqual({ agencyId: AGENCY });
    expect(where.AND[1]).toEqual({
      archivedAt: null,
      serviceType: { in: ['PAYROLL_STAFFING', 'BOTH'] },
    });
  });

  it('gives a TL no clients at all (the scope matches nothing)', async () => {
    const { prisma, service } = setupBulk();
    await service.preview({ ...OWNER, role: 'TL' }, query('2026-10'), NOW);
    expect(prisma.client.count.mock.calls[0]?.[0].where.AND[0]).toEqual({
      id: { in: [] },
    });
  });

  it('returns an empty page without previewing when no client matches', async () => {
    const { staffing, service } = setupBulk();
    await expect(
      service.preview(OWNER, query('2026-10', { page: 2 }), NOW),
    ).resolves.toEqual({ items: [], total: 0, page: 2, pageSize: 20 });
    expect(staffing.sites).not.toHaveBeenCalled();
    expect(staffing.preview).not.toHaveBeenCalled();
  });

  async function onePage(m: Mocks) {
    m.prisma.client.count.mockResolvedValue(1);
    m.prisma.client.findMany.mockResolvedValue([{ id: C1, name: 'Deepa Ltd' }]);
    return m.service.preview(OWNER, query('2026-10'), NOW);
  }

  it('gives a client billed once one READY row with a null site', async () => {
    const m = setupBulk();
    m.staffing.preview.mockResolvedValue(previewOf({}));
    const page = await onePage(m);
    expect(m.staffing.preview).toHaveBeenCalledWith(
      OWNER,
      { clientId: C1, month: '2026-10', site: null },
      NOW,
    );
    expect(page.items).toEqual([
      {
        clientId: C1,
        clientName: 'Deepa Ltd',
        rows: [
          {
            site: null,
            status: 'READY',
            problem: null,
            headcount: 4,
            subtotalPaise: 1000,
            totalPaise: 1180,
            warning: null,
            invoice: null,
          },
        ],
      },
    ]);
  });

  it('gives a per-site client one row per site, READY or INVOICED', async () => {
    const m = setupBulk();
    m.staffing.sites.mockResolvedValue({
      mode: 'PER_SITE',
      sites: [{ site: 'Pune' }, { site: 'Chennai' }],
    });
    m.staffing.preview.mockImplementation(
      (_c: unknown, body: { site: string | null }) =>
        Promise.resolve(
          previewOf({
            existing:
              body.site === 'Chennai' ? { id: 'i1', number: 'INV-1' } : null,
          }),
        ),
    );
    const page = await onePage(m);
    const rows = page.items[0]?.rows ?? [];
    expect(rows.map((r) => [r.site, r.status])).toEqual([
      ['Pune', 'READY'],
      ['Chennai', 'INVOICED'],
    ]);
    expect(rows[1]?.invoice).toEqual({ id: 'i1', number: 'INV-1' });
  });

  it('falls back to one unnamed row for a per-site client with no sites, and shows its reason', async () => {
    const m = setupBulk();
    m.staffing.sites.mockResolvedValue({ mode: 'PER_SITE', sites: [] });
    m.staffing.preview.mockRejectedValue(
      new BadRequestException('Choose the site to invoice.'),
    );
    const page = await onePage(m);
    expect(m.staffing.preview).toHaveBeenCalledWith(
      OWNER,
      { clientId: C1, month: '2026-10', site: null },
      NOW,
    );
    expect(page.items[0]?.rows).toEqual([
      expect.objectContaining({
        site: null,
        status: 'PROBLEM',
        problem: 'Choose the site to invoice.',
      }),
    ]);
  });

  it('shows a client the sites read refuses as one PROBLEM row, without previewing', async () => {
    const m = setupBulk();
    m.staffing.sites.mockRejectedValue(
      new NotFoundException('This client was not found.'),
    );
    const page = await onePage(m);
    expect(m.staffing.preview).not.toHaveBeenCalled();
    expect(page.items[0]?.rows).toEqual([
      {
        site: null,
        status: 'PROBLEM',
        problem: 'This client was not found.',
        headcount: null,
        subtotalPaise: null,
        totalPaise: null,
        warning: null,
        invoice: null,
      },
    ]);
  });

  it('keeps the other sites READY when one site fails', async () => {
    const m = setupBulk();
    m.staffing.sites.mockResolvedValue({
      mode: 'PER_SITE',
      sites: [{ site: 'Pune' }, { site: 'Chennai' }],
    });
    m.staffing.preview.mockImplementation(
      (_c: unknown, body: { site: string | null }) =>
        body.site === 'Pune'
          ? Promise.reject(
              new BadRequestException('Deepa has no approved cost.'),
            )
          : Promise.resolve(previewOf({})),
    );
    const page = await onePage(m);
    expect(
      page.items[0]?.rows.map((r) => [r.site, r.status, r.problem]),
    ).toEqual([
      ['Pune', 'PROBLEM', 'Deepa has no approved cost.'],
      ['Chennai', 'READY', null],
    ]);
  });

  it('shows a plain error from the preview as a generic PROBLEM row, never its raw message', async () => {
    const m = setupBulk();
    m.staffing.preview.mockRejectedValue(new Error('boom'));
    const page = await onePage(m);
    expect(page.items[0]?.rows[0]).toMatchObject({
      status: 'PROBLEM',
      problem: 'This could not be checked. Try again.',
    });
  });

  it('shows a plain error from the sites read as a generic PROBLEM row', async () => {
    const m = setupBulk();
    m.staffing.sites.mockRejectedValue(new TypeError('bug'));
    const page = await onePage(m);
    expect(page.items[0]?.rows[0]).toMatchObject({
      status: 'PROBLEM',
      problem: 'This could not be checked. Try again.',
    });
    expect(JSON.stringify(page)).not.toContain('bug');
  });
});

describe('StaffingBulkService.raise', () => {
  function raiseSetup() {
    const m = setupBulk();
    m.prisma.client.findMany.mockResolvedValue([
      { id: C1, name: 'Deepa Ltd' },
      { id: C2, name: 'Deepa Mills' },
    ]);
    m.staffing.preview.mockResolvedValue(previewOf({}));
    m.staffing.raise.mockImplementation(
      (_c: unknown, b: { clientId: string }) =>
        Promise.resolve({
          id: `inv-${b.clientId}`,
          number: `N-${b.clientId.slice(0, 1)}`,
          totalPaise: 1180,
        }),
    );
    return m;
  }

  it('refuses a month after the India month before any read', async () => {
    const { prisma, service } = raiseSetup();
    await expect(
      service.raise(
        OWNER,
        { month: '2026-11', items: [{ clientId: C1 }] },
        vi.fn(),
        NOW,
      ),
    ).rejects.toThrow(BadRequestException);
    expect(prisma.client.findMany).not.toHaveBeenCalled();
  });

  it.each([
    [
      { clientId: C1, site: 'Pune' },
      { clientId: C1, site: 'pune' },
    ],
    [
      { clientId: C1, site: null },
      { clientId: C1, site: '' },
    ],
    [{ clientId: C1 }, { clientId: C1, site: null }],
  ])('refuses the same client and site ticked twice (%j, %j)', async (a, b) => {
    const { staffing, service } = raiseSetup();
    await expect(
      service.raise(OWNER, { month: '2026-10', items: [a, b] }, vi.fn(), NOW),
    ).rejects.toThrow(new BadRequestException('An invoice is ticked twice.'));
    expect(staffing.raise).not.toHaveBeenCalled();
  });

  it('lets two different sites of one client both through', async () => {
    const { service } = raiseSetup();
    const out = await service.raise(
      OWNER,
      {
        month: '2026-10',
        items: [
          { clientId: C1, site: 'Pune' },
          { clientId: C1, site: 'Chennai' },
        ],
      },
      vi.fn().mockResolvedValue(undefined),
      NOW,
    );
    expect(out.raised).toBe(2);
  });

  it('raises each item with the included extras and calls the hook with its ids', async () => {
    const { staffing, service } = raiseSetup();
    const onRaised = vi.fn().mockResolvedValue(undefined);
    const out = await service.raise(
      OWNER,
      {
        month: '2026-10',
        invoiceDate: '2026-10-10',
        items: [{ clientId: C1, site: 'Pune' }],
      },
      onRaised,
      NOW,
    );
    const body = {
      clientId: C1,
      month: '2026-10',
      site: 'Pune',
      invoiceDate: '2026-10-10',
    };
    expect(staffing.preview).toHaveBeenCalledWith(OWNER, body, NOW);
    expect(staffing.raise).toHaveBeenCalledWith(
      OWNER,
      { ...body, extraIds: ['x1'] },
      NOW,
    );
    expect(onRaised).toHaveBeenCalledWith({
      invoiceId: `inv-${C1}`,
      clientId: C1,
    });
    expect(out).toEqual({
      raised: 1,
      failed: 0,
      results: [
        {
          clientId: C1,
          clientName: 'Deepa Ltd',
          site: 'Pune',
          invoice: { id: `inv-${C1}`, number: 'N-1' },
          totalPaise: 1180,
          error: null,
        },
      ],
    });
  });

  it('sends a null invoice date when none was given', async () => {
    const { staffing, service } = raiseSetup();
    await service.raise(
      OWNER,
      { month: '2026-10', items: [{ clientId: C1 }] },
      vi.fn(),
      NOW,
    );
    expect(staffing.preview.mock.calls[0]?.[1]).toEqual({
      clientId: C1,
      month: '2026-10',
      site: null,
      invoiceDate: null,
    });
  });

  it('records a refused raise as an error row and still raises the rest', async () => {
    const { staffing, service } = raiseSetup();
    staffing.raise.mockImplementation((_c: unknown, b: { clientId: string }) =>
      b.clientId === C1
        ? Promise.reject(new ConflictException('Deepa was just invoiced.'))
        : Promise.resolve({ id: 'i2', number: 'N-2', totalPaise: 500 }),
    );
    const onRaised = vi.fn().mockResolvedValue(undefined);
    const out = await service.raise(
      OWNER,
      { month: '2026-10', items: [{ clientId: C1 }, { clientId: C2 }] },
      onRaised,
      NOW,
    );
    expect(out.raised).toBe(1);
    expect(out.failed).toBe(1);
    expect(out.results[0]).toMatchObject({
      clientId: C1,
      invoice: null,
      totalPaise: null,
      error: 'Deepa was just invoiced.',
    });
    expect(out.results[1]).toMatchObject({
      clientId: C2,
      invoice: { id: 'i2', number: 'N-2' },
      error: null,
    });
    expect(onRaised).toHaveBeenCalledTimes(1);
  });

  it('a plain error on item 2 gives a generic error row and keeps item 1 and item 3', async () => {
    const { staffing, service } = raiseSetup();
    staffing.raise.mockImplementation((_c: unknown, b: { clientId: string }) =>
      b.clientId === C2
        ? Promise.reject(new Error('db down'))
        : Promise.resolve({ id: `i-${b.clientId}`, number: 'N', totalPaise: 1 }),
    );
    const out = await service.raise(
      OWNER,
      {
        month: '2026-10',
        items: [{ clientId: C1 }, { clientId: C2 }, { clientId: C3 }],
      },
      vi.fn().mockResolvedValue(undefined),
      NOW,
    );
    expect(out.raised).toBe(2);
    expect(out.failed).toBe(1);
    expect(out.results[1]).toMatchObject({
      clientId: C2,
      invoice: null,
      error: 'This invoice could not be raised. Try again.',
    });
    expect(out.results[0]?.invoice).toEqual({ id: `i-${C1}`, number: 'N' });
    expect(out.results[2]?.invoice).toEqual({ id: `i-${C3}`, number: 'N' });
  });

  it('returns zero counts for no items', async () => {
    const { service } = raiseSetup();
    await expect(
      service.raise(OWNER, { month: '2026-10', items: [] }, vi.fn(), NOW),
    ).resolves.toEqual({ raised: 0, failed: 0, results: [] });
  });

  it('keeps one success row when the hook fails with an HTTP error after the raise (the invoice exists)', async () => {
    const { service } = raiseSetup();
    const out = await service.raise(
      OWNER,
      { month: '2026-10', items: [{ clientId: C1 }] },
      vi.fn().mockRejectedValue(new ConflictException('hook refused')),
      NOW,
    );
    expect(out.raised).toBe(1);
    expect(out.failed).toBe(0);
    expect(out.results).toHaveLength(1);
    expect(out.results[0]).toMatchObject({
      invoice: { id: `inv-${C1}`, number: 'N-1' },
      error: null,
    });
  });

  it('keeps one success row when the hook throws a plain error after the raise', async () => {
    const { service } = raiseSetup();
    const out = await service.raise(
      OWNER,
      { month: '2026-10', items: [{ clientId: C1 }] },
      vi.fn().mockRejectedValue(new Error('hook crashed')),
      NOW,
    );
    expect(out.raised).toBe(1);
    expect(out.failed).toBe(0);
    expect(out.results).toHaveLength(1);
  });
});
