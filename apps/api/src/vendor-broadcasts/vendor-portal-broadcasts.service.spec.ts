import { NotFoundException } from '@nestjs/common';
import type { PrismaService } from '../prisma/prisma.service.js';
import type { VendorVisibilityService } from '../vendor-visibility/vendor-visibility.service.js';
import { VendorPortalBroadcastsService } from './vendor-portal-broadcasts.service.js';
import { VendorPortalJobOpenNoticesService } from './vendor-portal-job-open-notices.service.js';

const vendor = { id: 'v1', agencyId: 'ag-1', userId: 'vu', isMain: true } as never;
const NOW = new Date('2026-11-13T06:00:00Z');
const VISIBLE = { visible: true };

const recipient = (over: Record<string, unknown> = {}) => ({
  broadcastId: 'b1',
  seenAt: null,
  broadcast: { kind: 'JOB_OPEN', jobTitle: 'Java Developer', message: 'Hello', createdAt: NOW, requirementId: 'j1' },
  ...over,
});

function setupBroadcasts() {
  const tx = {
    vendorBroadcastRecipient: { findMany: vi.fn().mockResolvedValue([recipient()]), count: vi.fn().mockResolvedValue(1) },
    requirement: { findMany: vi.fn().mockResolvedValue([{ id: 'j1' }]) },
  };
  const db = {
    $transaction: vi.fn(async (fn: (t: typeof tx) => unknown) => fn(tx)),
    vendorBroadcastRecipient: { updateMany: vi.fn(), findFirst: vi.fn().mockResolvedValue(recipient()) },
    requirement: { findFirst: vi.fn().mockResolvedValue({ id: 'j1' }) },
  };
  const visibility = {
    visibleWhere: vi.fn().mockResolvedValue(VISIBLE),
    heldJobIds: vi.fn().mockResolvedValue(new Set<string>()),
  };
  const service = new VendorPortalBroadcastsService(db as unknown as PrismaService, visibility as unknown as VendorVisibilityService);
  return { service, db, tx, visibility };
}

describe('VendorPortalBroadcastsService.list', () => {
  it('reads only the vendor own recipient rows and counts the unread ones', async () => {
    const { service, tx } = setupBroadcasts();
    tx.vendorBroadcastRecipient.count.mockResolvedValueOnce(5).mockResolvedValueOnce(2);
    const out = await service.list(vendor, { page: 1, pageSize: 10 } as never);
    expect(tx.vendorBroadcastRecipient.findMany.mock.calls[0][0].where).toEqual({ vendorId: 'v1' });
    expect(tx.vendorBroadcastRecipient.count.mock.calls[1][0].where).toEqual({ vendorId: 'v1', seenAt: null });
    expect(out).toMatchObject({ total: 5, unread: 2 });
    expect(out.items[0]).toMatchObject({ id: 'b1', jobTitle: 'Java Developer', requirementId: 'j1', seenAt: null });
    expect(out.items[0]).not.toHaveProperty('sentBy');
  });

  it('shows only the unread ones when asked', async () => {
    const { service, tx } = setupBroadcasts();
    await service.list(vendor, { page: 1, pageSize: 10, unread: true } as never);
    expect(tx.vendorBroadcastRecipient.findMany.mock.calls[0][0].where).toEqual({ vendorId: 'v1', seenAt: null });
  });

  it('blanks the title and message of a job the visibility rule now hides, and gives no link to a job the vendor cannot open', async () => {
    const { service, tx, visibility } = setupBroadcasts();
    visibility.heldJobIds.mockResolvedValue(new Set(['j1']));
    tx.requirement.findMany.mockResolvedValue([]);
    const out = await service.list(vendor, { page: 1, pageSize: 10 } as never);
    expect(out.items[0]).toMatchObject({ jobTitle: 'A job that is not open to you yet', message: null, requirementId: null });
    expect(tx.requirement.findMany.mock.calls[0][0].where.AND[1]).toBe(VISIBLE);
  });
});

describe('VendorPortalBroadcastsService.markSeen', () => {
  it('stamps only the vendor own unseen row, then returns it', async () => {
    const { service, db } = setupBroadcasts();
    const out = await service.markSeen(vendor, 'b1');
    expect(db.vendorBroadcastRecipient.updateMany.mock.calls[0][0].where).toEqual({ broadcastId: 'b1', vendorId: 'v1', seenAt: null });
    expect(db.vendorBroadcastRecipient.findFirst.mock.calls[0][0].where).toEqual({ broadcastId: 'b1', vendorId: 'v1' });
    expect(out.requirementId).toBe('j1');
  });

  it("is the same 404 for another vendor's broadcast as for a missing one", async () => {
    const { service, db } = setupBroadcasts();
    db.vendorBroadcastRecipient.findFirst.mockResolvedValue(null);
    await expect(service.markSeen(vendor, 'b9')).rejects.toBeInstanceOf(NotFoundException);
  });

  it('gives no job link when the job is not visible to the vendor', async () => {
    const { service, db } = setupBroadcasts();
    db.requirement.findFirst.mockResolvedValue(null);
    expect((await service.markSeen(vendor, 'b1')).requirementId).toBeNull();
  });
});

function setupNotices(rule: Record<string, unknown>, cutoff: Date | null) {
  const tx = {
    vendorJobOpenNotice: { findMany: vi.fn().mockResolvedValue([]), count: vi.fn().mockResolvedValue(0) },
  };
  const db = {
    $transaction: vi.fn(async (fn: (t: typeof tx) => unknown) => fn(tx)),
    requirement: { findMany: vi.fn().mockResolvedValue([{ id: 'j1' }, { id: 'j2' }]) },
    vendorJobOpenNotice: { createMany: vi.fn(), findFirst: vi.fn(), updateMany: vi.fn() },
  };
  const visibility = {
    visibleWhere: vi.fn().mockResolvedValue(VISIBLE),
    rule: vi.fn().mockResolvedValue(rule),
    accessFor: vi.fn().mockResolvedValue({ cutoff }),
  };
  const service = new VendorPortalJobOpenNoticesService(db as unknown as PrismaService, visibility as unknown as VendorVisibilityService);
  return { service, db, tx, visibility };
}

describe('VendorPortalJobOpenNoticesService', () => {
  const q = { page: 1, pageSize: 10 } as never;

  it('writes nothing when the head start is off or zero', async () => {
    const off = setupNotices({ enabled: false, headStartHours: 24 }, NOW);
    await off.service.list(vendor, q);
    const zero = setupNotices({ enabled: true, headStartHours: 0 }, NOW);
    await zero.service.list(vendor, q);
    expect(off.db.vendorJobOpenNotice.createMany).not.toHaveBeenCalled();
    expect(zero.db.vendorJobOpenNotice.createMany).not.toHaveBeenCalled();
  });

  it('writes nothing for a priority vendor that has no head-start window', async () => {
    const { service, db } = setupNotices({ enabled: true, headStartHours: 24 }, null);
    await service.list(vendor, q);
    expect(db.requirement.findMany).not.toHaveBeenCalled();
  });

  it('writes nothing when no job was published to everyone recently enough', async () => {
    const { service, db } = setupNotices({ enabled: true, headStartHours: 24 }, NOW);
    db.requirement.findMany.mockResolvedValue([]);
    await service.list(vendor, q);
    expect(db.vendorJobOpenNotice.createMany).not.toHaveBeenCalled();
  });

  it('writes one notice per vendor and job, once, for visible jobs published to all in the last 7 days and not already assigned', async () => {
    const { service, db } = setupNotices({ enabled: true, headStartHours: 24 }, NOW);
    await service.list(vendor, q);
    const and = db.requirement.findMany.mock.calls[0][0].where.AND;
    expect(and[0]).toBe(VISIBLE);
    expect(and[1]).toMatchObject({
      publishedToVendors: true,
      publishedAt: { gte: new Date(NOW.getTime() - 7 * 24 * 3_600_000) },
      vendorAssignments: { none: { vendorId: 'v1' } },
    });
    expect(db.vendorJobOpenNotice.createMany).toHaveBeenCalledWith({
      data: [{ vendorId: 'v1', requirementId: 'j1' }, { vendorId: 'v1', requirementId: 'j2' }],
      skipDuplicates: true,
    });
  });

  it('lists only the vendor own unseen notices of jobs it can see now', async () => {
    const { service, tx } = setupNotices({ enabled: false, headStartHours: 0 }, null);
    tx.vendorJobOpenNotice.findMany.mockResolvedValue([
      { id: 'n1', requirementId: 'j1', createdAt: NOW, requirement: { title: 'Java Developer' } },
    ]);
    tx.vendorJobOpenNotice.count.mockResolvedValue(1);
    const out = await service.list(vendor, q);
    expect(tx.vendorJobOpenNotice.findMany.mock.calls[0][0].where.AND).toEqual([
      { vendorId: 'v1', seenAt: null },
      { requirement: VISIBLE },
    ]);
    expect(out.items).toEqual([{ id: 'n1', requirementId: 'j1', jobTitle: 'Java Developer', openedAt: NOW }]);
  });

  it('marks a notice seen once, and another vendor notice is the same 404', async () => {
    const { service, db } = setupNotices({}, null);
    db.vendorJobOpenNotice.findFirst.mockResolvedValue(null);
    await expect(service.markSeen(vendor, 'n9')).rejects.toThrow('This notice was not found.');
    expect(db.vendorJobOpenNotice.findFirst.mock.calls[0][0].where).toEqual({ id: 'n9', vendorId: 'v1' });
    db.vendorJobOpenNotice.findFirst.mockResolvedValue({ id: 'n1' });
    await service.markSeen(vendor, 'n1');
    expect(db.vendorJobOpenNotice.updateMany.mock.calls[0][0].where).toEqual({ id: 'n1', vendorId: 'v1', seenAt: null });
  });
});
