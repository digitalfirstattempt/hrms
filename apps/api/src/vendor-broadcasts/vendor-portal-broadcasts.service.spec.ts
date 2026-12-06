import { NotFoundException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import type { VendorSession } from '../auth/vendor-session.js';
import { READ_TRANSACTION } from '../common/transaction-options.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import type { VendorVisibilityService } from '../vendor-visibility/vendor-visibility.service.js';
import type { ListPortalBroadcastsQuery } from './dto/list-vendor-broadcasts.query.js';
import { VendorPortalBroadcastsService } from './vendor-portal-broadcasts.service.js';

const VENDOR = {
  id: 'v1',
  agencyId: '00000000-0000-4000-8000-000000000001',
  verificationStatus: 'APPROVED',
} as VendorSession;
const VISIBLE = { publishedToVendors: true };
const HELD_TITLE = 'A job that is not open to you yet';

const recipient = (id: string, over: Record<string, unknown> = {}) => ({
  broadcastId: id,
  seenAt: null,
  broadcast: {
    kind: 'NEW_JOB',
    jobTitle: 'Telecaller',
    message: 'Please respond',
    createdAt: new Date('2026-12-01T05:00:00Z'),
    requirementId: `job-${id}`,
  },
  ...over,
});

function build() {
  const prisma = {
    vendorBroadcastRecipient: {
      findMany: vi.fn().mockResolvedValue([]),
      count: vi.fn().mockResolvedValue(0),
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
      findFirst: vi.fn().mockResolvedValue(recipient('b1')),
    },
    requirement: {
      findMany: vi.fn().mockResolvedValue([]),
      findFirst: vi.fn().mockResolvedValue(null),
    },
    $transaction: vi.fn(),
  };
  prisma.$transaction.mockImplementation((fn: (tx: unknown) => unknown) =>
    fn(prisma),
  );
  const visibility = {
    visibleWhere: vi.fn().mockResolvedValue(VISIBLE),
    heldJobIds: vi.fn().mockResolvedValue(new Set<string>()),
  };
  return {
    prisma,
    visibility,
    service: new VendorPortalBroadcastsService(
      prisma as unknown as PrismaService,
      visibility as unknown as VendorVisibilityService,
    ),
  };
}
const query = (over: Partial<ListPortalBroadcastsQuery> = {}) =>
  ({ page: 1, pageSize: 10, ...over }) as ListPortalBroadcastsQuery;

describe('VendorPortalBroadcastsService.list (T-890)', () => {
  it('reads only the signed-in vendor’s rows, in a read transaction, newest first', async () => {
    const { prisma, service } = build();
    await service.list(VENDOR, query());
    expect(
      prisma.vendorBroadcastRecipient.findMany.mock.calls[0]![0],
    ).toMatchObject({
      where: { vendorId: 'v1' },
      orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
      skip: 0,
      take: 10,
    });
    expect(prisma.vendorBroadcastRecipient.count.mock.calls[0]![0]).toEqual({
      where: { vendorId: 'v1' },
    });
    expect(prisma.$transaction.mock.calls[0]![1]).toBe(READ_TRANSACTION);
  });

  it('with unread, filters rows and total to unseen but counts unread over every unseen row', async () => {
    const { prisma, service } = build();
    prisma.vendorBroadcastRecipient.count
      .mockResolvedValueOnce(2)
      .mockResolvedValueOnce(7);
    const page = await service.list(VENDOR, query({ unread: true }));
    expect(
      prisma.vendorBroadcastRecipient.findMany.mock.calls[0]![0].where,
    ).toEqual({
      vendorId: 'v1',
      seenAt: null,
    });
    expect(prisma.vendorBroadcastRecipient.count.mock.calls).toEqual([
      [{ where: { vendorId: 'v1', seenAt: null } }],
      [{ where: { vendorId: 'v1', seenAt: null } }],
    ]);
    expect(page.total).toBe(2);
    expect(page.unread).toBe(7);
  });

  it('with unread false or missing, filters nothing, and still counts the unseen', async () => {
    for (const unread of [undefined, false]) {
      const { prisma, service } = build();
      prisma.vendorBroadcastRecipient.count
        .mockResolvedValueOnce(9)
        .mockResolvedValueOnce(3);
      const page = await service.list(VENDOR, query({ unread }));
      expect(
        prisma.vendorBroadcastRecipient.findMany.mock.calls[0]![0].where,
      ).toEqual({ vendorId: 'v1' });
      expect(page).toMatchObject({
        total: 9,
        unread: 3,
        page: 1,
        pageSize: 10,
      });
    }
  });

  it('answers an empty list with no rows, looking up no jobs', async () => {
    const { prisma, visibility, service } = build();
    const page = await service.list(VENDOR, query());
    expect(page).toEqual({
      items: [],
      total: 0,
      page: 1,
      pageSize: 10,
      unread: 0,
    });
    expect(prisma.requirement.findMany).toHaveBeenCalledWith({
      where: { AND: [{ id: { in: [] } }, VISIBLE] },
      select: { id: true },
    });
    expect(visibility.heldJobIds).toHaveBeenCalledWith(VENDOR, []);
  });

  it('blanks the title and message of a held job, and shows the others as sent', async () => {
    const { prisma, visibility, service } = build();
    prisma.vendorBroadcastRecipient.findMany.mockResolvedValue([
      recipient('b1'),
      recipient('b2'),
    ]);
    visibility.heldJobIds.mockResolvedValue(new Set(['job-b1']));
    const page = await service.list(VENDOR, query());
    expect(page.items[0]).toMatchObject({
      id: 'b1',
      jobTitle: HELD_TITLE,
      message: null,
    });
    expect(page.items[1]).toMatchObject({
      id: 'b2',
      jobTitle: 'Telecaller',
      message: 'Please respond',
    });
    expect(visibility.heldJobIds).toHaveBeenCalledWith(VENDOR, [
      'job-b1',
      'job-b2',
    ]);
  });

  it('gives a requirementId only for a job the vendor can open now, and still shows the message otherwise', async () => {
    const { prisma, service } = build();
    prisma.vendorBroadcastRecipient.findMany.mockResolvedValue([
      recipient('b1'),
      recipient('b2'),
    ]);
    prisma.requirement.findMany.mockResolvedValue([{ id: 'job-b2' }]);
    const page = await service.list(VENDOR, query());
    expect(prisma.requirement.findMany.mock.calls[0]![0].where).toEqual({
      AND: [{ id: { in: ['job-b1', 'job-b2'] } }, VISIBLE],
    });
    expect(page.items.map((i) => i.requirementId)).toEqual([null, 'job-b2']);
    // A job that is merely not open (closed, say) still shows the notice as sent: only a held job is blanked.
    expect(page.items[0]!.message).toBe('Please respond');
  });

  it('shows what a vendor may read of a notice: no staff name, sent time and own read time', async () => {
    const { prisma, service } = build();
    const seen = new Date('2026-12-02T05:00:00Z');
    prisma.vendorBroadcastRecipient.findMany.mockResolvedValue([
      recipient('b1', { seenAt: seen }),
    ]);
    const page = await service.list(VENDOR, query());
    expect(page.items[0]).toEqual({
      id: 'b1',
      kind: 'NEW_JOB',
      jobTitle: 'Telecaller',
      message: 'Please respond',
      sentAt: new Date('2026-12-01T05:00:00Z'),
      seenAt: seen,
      requirementId: null,
    });
  });

  it('answers a page past the end with the real total', async () => {
    const { prisma, service } = build();
    prisma.vendorBroadcastRecipient.count
      .mockResolvedValueOnce(12)
      .mockResolvedValueOnce(0);
    const page = await service.list(VENDOR, query({ page: 9 }));
    expect(page).toMatchObject({ items: [], total: 12, page: 9 });
    expect(
      prisma.vendorBroadcastRecipient.findMany.mock.calls[0]![0],
    ).toMatchObject({
      skip: 80,
    });
  });
});

describe('VendorPortalBroadcastsService.markSeen (T-890)', () => {
  it('sets the read time once, only on the vendor’s own unseen copy', async () => {
    const { prisma, service } = build();
    const before = Date.now();
    await service.markSeen(VENDOR, 'b1');
    const arg = prisma.vendorBroadcastRecipient.updateMany.mock.calls[0]![0];
    expect(arg.where).toEqual({
      broadcastId: 'b1',
      vendorId: 'v1',
      seenAt: null,
    });
    expect(arg.data.seenAt).toBeInstanceOf(Date);
    expect(arg.data.seenAt.getTime()).toBeGreaterThanOrEqual(before);
    expect(
      prisma.vendorBroadcastRecipient.findFirst.mock.calls[0]![0].where,
    ).toEqual({
      broadcastId: 'b1',
      vendorId: 'v1',
    });
  });

  it('changes nothing for a copy already seen, and returns the first read time', async () => {
    const { prisma, service } = build();
    const first = new Date('2026-12-01T09:00:00Z');
    prisma.vendorBroadcastRecipient.updateMany.mockResolvedValue({ count: 0 });
    prisma.vendorBroadcastRecipient.findFirst.mockResolvedValue(
      recipient('b1', { seenAt: first }),
    );
    const result = await service.markSeen(VENDOR, 'b1');
    expect(result.seenAt).toBe(first);
  });

  it('answers 404 for a broadcast not sent to this vendor', async () => {
    const { prisma, service } = build();
    prisma.vendorBroadcastRecipient.updateMany.mockResolvedValue({ count: 0 });
    prisma.vendorBroadcastRecipient.findFirst.mockResolvedValue(null);
    await expect(service.markSeen(VENDOR, 'other')).rejects.toThrow(
      new NotFoundException('This broadcast was not found.'),
    );
    expect(prisma.requirement.findFirst).not.toHaveBeenCalled();
  });

  it('returns the job id only when the vendor can open the job now', async () => {
    const { prisma, service } = build();
    prisma.requirement.findFirst.mockResolvedValue({ id: 'job-b1' });
    expect((await service.markSeen(VENDOR, 'b1')).requirementId).toBe('job-b1');
    expect(prisma.requirement.findFirst.mock.calls[0]![0].where).toEqual({
      AND: [{ id: 'job-b1' }, VISIBLE],
    });
    prisma.requirement.findFirst.mockResolvedValue(null);
    expect((await service.markSeen(VENDOR, 'b1')).requirementId).toBeNull();
  });

  it('blanks a held job’s title and message', async () => {
    const { visibility, service } = build();
    visibility.heldJobIds.mockResolvedValue(new Set(['job-b1']));
    const result = await service.markSeen(VENDOR, 'b1');
    expect(result).toMatchObject({ jobTitle: HELD_TITLE, message: null });
    expect(visibility.heldJobIds).toHaveBeenCalledWith(VENDOR, ['job-b1']);
  });

  it('keeps a null message as null when the job is not held', async () => {
    const { prisma, service } = build();
    prisma.vendorBroadcastRecipient.findFirst.mockResolvedValue(
      recipient('b1', {
        broadcast: { ...recipient('b1').broadcast, message: null },
      }),
    );
    const result = await service.markSeen(VENDOR, 'b1');
    expect(result.message).toBeNull();
    expect(result.jobTitle).toBe('Telecaller');
  });
});

describe('VendorPortalBroadcastsService, gaps (r2-11)', () => {
  it('answers unread with nothing unseen as no items and unread 0', async () => {
    const { prisma, service } = build();
    const page = await service.list(VENDOR, query({ unread: true }));
    expect(page).toEqual({
      items: [],
      total: 0,
      page: 1,
      pageSize: 10,
      unread: 0,
    });
    expect(prisma.vendorBroadcastRecipient.count).toHaveBeenCalledTimes(2);
  });

  it('looks the visibility rule and the jobs up once for the whole page', async () => {
    const { prisma, visibility, service } = build();
    prisma.vendorBroadcastRecipient.findMany.mockResolvedValue([
      recipient('b1'),
      recipient('b2'),
      recipient('b3'),
    ]);
    await service.list(VENDOR, query());
    expect(visibility.visibleWhere).toHaveBeenCalledTimes(1);
    expect(visibility.visibleWhere).toHaveBeenCalledWith(VENDOR);
    expect(prisma.requirement.findMany).toHaveBeenCalledTimes(1);
    expect(prisma.requirement.findMany.mock.calls[0]![0].where).toEqual({
      AND: [{ id: { in: ['job-b1', 'job-b2', 'job-b3'] } }, VISIBLE],
    });
    expect(visibility.heldJobIds).toHaveBeenCalledTimes(1);
  });

  it('keeps a null message null in the list for a job that is not held', async () => {
    const { prisma, service } = build();
    prisma.vendorBroadcastRecipient.findMany.mockResolvedValue([
      recipient('b1', {
        broadcast: { ...recipient('b1').broadcast, message: null },
      }),
    ]);
    const page = await service.list(VENDOR, query());
    expect(page.items[0]!.message).toBeNull();
    expect(page.items[0]!.jobTitle).toBe('Telecaller');
  });

  it('keeps total and unread apart on a page past the end with unread on', async () => {
    const { prisma, service } = build();
    prisma.vendorBroadcastRecipient.count
      .mockResolvedValueOnce(12)
      .mockResolvedValueOnce(3);
    const page = await service.list(VENDOR, query({ page: 9, unread: true }));
    expect(page).toEqual({
      items: [],
      total: 12,
      page: 9,
      pageSize: 10,
      unread: 3,
    });
    expect(
      prisma.vendorBroadcastRecipient.findMany.mock.calls[0]![0],
    ).toMatchObject({
      where: { vendorId: 'v1', seenAt: null },
      skip: 80,
    });
  });

  it('blanks a held job on a copy that was already seen and returns the first read time', async () => {
    const { prisma, visibility, service } = build();
    const first = new Date('2026-12-01T09:00:00Z');
    prisma.vendorBroadcastRecipient.updateMany.mockResolvedValue({ count: 0 });
    prisma.vendorBroadcastRecipient.findFirst.mockResolvedValue(
      recipient('b1', { seenAt: first }),
    );
    visibility.heldJobIds.mockResolvedValue(new Set(['job-b1']));
    const result = await service.markSeen(VENDOR, 'b1');
    expect(result).toMatchObject({
      seenAt: first,
      jobTitle: HELD_TITLE,
      message: null,
    });
  });

  it('writes and reads only the signed-in vendor’s copy, whoever that is', async () => {
    const { prisma, service } = build();
    const other = { ...VENDOR, id: 'v2' } as VendorSession;
    await service.markSeen(other, 'b1');
    expect(
      prisma.vendorBroadcastRecipient.updateMany.mock.calls[0]![0].where,
    ).toEqual({ broadcastId: 'b1', vendorId: 'v2', seenAt: null });
    expect(
      prisma.vendorBroadcastRecipient.findFirst.mock.calls[0]![0].where,
    ).toEqual({ broadcastId: 'b1', vendorId: 'v2' });
  });
});
