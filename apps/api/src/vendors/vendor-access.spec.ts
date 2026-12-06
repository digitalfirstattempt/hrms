import { NotFoundException } from '@nestjs/common';
import { vendorScope } from '../common/data-scope.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { findVendorInScope, VENDOR_NOT_FOUND } from './vendor-access.js';

const AGENCY = '00000000-0000-4000-8000-000000000001';
const OTHER_AGENCY = '00000000-0000-4000-8000-000000000002';
const manager = { agencyId: AGENCY, id: 'mgr-1', role: 'MANAGER' as const };
const boss = { agencyId: AGENCY, id: 'boss-1', role: 'BOSS' as const };
const bossOfOther = {
  agencyId: OTHER_AGENCY,
  id: 'boss-2',
  role: 'BOSS' as const,
};
const recruiter = { agencyId: AGENCY, id: 'rec-1', role: 'RECRUITER' as const };

describe('findVendorInScope', () => {
  const vendor = { findFirst: vi.fn() };
  const prisma = { vendor } as unknown as PrismaService;

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('returns the selected row of a live vendor in scope', async () => {
    vendor.findFirst.mockResolvedValue({ name: 'Deepa Staffing' });
    const found = await findVendorInScope(
      prisma,
      manager,
      'v-1',
      { name: true },
      true,
    );
    expect(found).toEqual({ name: 'Deepa Staffing' });
    expect(vendor.findFirst).toHaveBeenCalledWith({
      where: {
        AND: [{ id: 'v-1' }, vendorScope(manager), { archivedAt: null }],
      },
      select: { name: true },
    });
  });

  it('live false leaves archived vendors in: no archivedAt term at all', async () => {
    vendor.findFirst.mockResolvedValue({ id: 'v-1' });
    await findVendorInScope(prisma, boss, 'v-1', { id: true }, false);
    const where = vendor.findFirst.mock.calls[0][0].where;
    expect(where).toEqual({
      AND: [{ id: 'v-1' }, { agencyId: AGENCY }, {}],
    });
    expect(JSON.stringify(where)).not.toContain('archivedAt');
  });

  it.each([true, false])(
    'a missing or out-of-scope vendor is a 404 with the shared sentence (live %s)',
    async (live) => {
      vendor.findFirst.mockResolvedValue(null);
      await expect(
        findVendorInScope(prisma, manager, 'v-9', { id: true }, live),
      ).rejects.toThrow(new NotFoundException(VENDOR_NOT_FOUND));
      expect(VENDOR_NOT_FOUND).toBe('This vendor was not found.');
    },
  );

  it('binds the owner of another agency to its own agency, so a vendor of ours is a 404 there', async () => {
    vendor.findFirst.mockResolvedValue(null);
    await expect(
      findVendorInScope(prisma, bossOfOther, 'v-1', { id: true }, true),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(vendor.findFirst.mock.calls[0][0].where.AND[1]).toEqual({
      agencyId: OTHER_AGENCY,
    });
  });

  it('a Recruiter has no vendor in scope: the where matches nothing', async () => {
    vendor.findFirst.mockResolvedValue(null);
    await expect(
      findVendorInScope(prisma, recruiter, 'v-1', { id: true }, true),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(vendor.findFirst.mock.calls[0][0].where.AND[1]).toEqual({
      id: { in: [] },
    });
  });
});
