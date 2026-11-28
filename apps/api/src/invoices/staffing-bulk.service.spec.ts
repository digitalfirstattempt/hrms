import { NotFoundException } from '@nestjs/common';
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
