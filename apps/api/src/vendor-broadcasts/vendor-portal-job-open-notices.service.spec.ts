import { NotFoundException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import type { VendorSession } from '../auth/vendor-session.js';
import { READ_TRANSACTION } from '../common/transaction-options.js';
import type { PaginationQuery } from '../common/pagination.query.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import type { VendorVisibilityService } from '../vendor-visibility/vendor-visibility.service.js';
import { VendorPortalJobOpenNoticesService } from './vendor-portal-job-open-notices.service.js';

const VENDOR = {
  id: 'v1',
  agencyId: '00000000-0000-4000-8000-000000000001',
  verificationStatus: 'APPROVED',
} as VendorSession;
const VISIBLE = { status: 'OPEN' };
const CUTOFF = new Date('2026-12-01T00:00:00Z');
const WEEK = 7 * 24 * 3_600_000;

function build(
  rule: { enabled: boolean; headStartHours: number } = {
    enabled: true,
    headStartHours: 24,
  },
  cutoff: Date | null = CUTOFF,
) {
  const calls: string[] = [];
  const prisma = {
    requirement: {
      findMany: vi.fn().mockImplementation(() => {
        calls.push('requirement.findMany');
        return Promise.resolve([]);
      }),
    },
    vendorJobOpenNotice: {
      createMany: vi.fn().mockImplementation(() => {
        calls.push('createMany');
        return Promise.resolve({ count: 0 });
      }),
      findMany: vi.fn().mockImplementation(() => {
        calls.push('findMany');
        return Promise.resolve([]);
      }),
      count: vi.fn().mockResolvedValue(0),
      findFirst: vi.fn().mockResolvedValue({ id: 'n1' }),
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
    },
    $transaction: vi.fn(),
  };
  prisma.$transaction.mockImplementation((fn: (tx: unknown) => unknown) =>
    fn(prisma),
  );
  const visibility = {
    visibleWhere: vi.fn().mockResolvedValue(VISIBLE),
    rule: vi.fn().mockResolvedValue(rule),
    accessFor: vi.fn().mockResolvedValue({ cutoff }),
  };
  return {
    prisma,
    visibility,
    calls,
    service: new VendorPortalJobOpenNoticesService(
      prisma as unknown as PrismaService,
      visibility as unknown as VendorVisibilityService,
    ),
  };
}
const query = (over: Partial<PaginationQuery> = {}) =>
  ({ page: 1, pageSize: 10, ...over }) as PaginationQuery;

describe('VendorPortalJobOpenNoticesService.list, materializing (T-1111, D-925)', () => {
  it('writes nothing when the head-start rule is off', async () => {
    const { prisma, service, visibility } = build({
      enabled: false,
      headStartHours: 24,
    });
    await service.list(VENDOR, query());
    expect(visibility.rule).toHaveBeenCalledWith(VENDOR.agencyId);
    expect(prisma.requirement.findMany).not.toHaveBeenCalled();
    expect(prisma.vendorJobOpenNotice.createMany).not.toHaveBeenCalled();
  });

  it('writes nothing when the head start is 0 hours', async () => {
    const { prisma, service } = build({ enabled: true, headStartHours: 0 });
    await service.list(VENDOR, query());
    expect(prisma.requirement.findMany).not.toHaveBeenCalled();
  });

  it('writes nothing for a priority vendor with no cutoff', async () => {
    const { prisma, service } = build(undefined, null);
    await service.list(VENDOR, query());
    expect(prisma.requirement.findMany).not.toHaveBeenCalled();
    expect(prisma.vendorJobOpenNotice.createMany).not.toHaveBeenCalled();
  });

  it('selects published, recent jobs the vendor can see now and is not assigned to', async () => {
    const { prisma, service } = build();
    await service.list(VENDOR, query());
    const arg = prisma.requirement.findMany.mock.calls[0]![0];
    expect(arg.where.AND[0]).toEqual(VISIBLE);
    expect(arg.where.AND[1]).toMatchObject({
      publishedToVendors: true,
      vendorAssignments: { none: { vendorId: 'v1' } },
    });
    expect(arg.take).toBe(200);
  });

  it('looks back 7 days before the cutoff, to the millisecond', async () => {
    const { prisma, service } = build();
    await service.list(VENDOR, query());
    const gte = prisma.requirement.findMany.mock.calls[0]![0].where.AND[1]
      .publishedAt.gte as Date;
    expect(gte.getTime()).toBe(CUTOFF.getTime() - WEEK);
    expect(gte.toISOString()).toBe('2026-11-24T00:00:00.000Z');
  });

  it('writes nothing when no job qualifies', async () => {
    const { prisma, service } = build();
    await service.list(VENDOR, query());
    expect(prisma.vendorJobOpenNotice.createMany).not.toHaveBeenCalled();
  });

  it('writes one notice per job for this vendor, with skipDuplicates', async () => {
    const { prisma, service } = build();
    prisma.requirement.findMany.mockResolvedValue([{ id: 'r1' }, { id: 'r2' }]);
    await service.list(VENDOR, query());
    expect(prisma.vendorJobOpenNotice.createMany).toHaveBeenCalledWith({
      data: [
        { vendorId: 'v1', requirementId: 'r1' },
        { vendorId: 'v1', requirementId: 'r2' },
      ],
      skipDuplicates: true,
    });
  });

  it('writes before it reads', async () => {
    const { prisma, service, calls } = build();
    prisma.requirement.findMany.mockImplementation(() => {
      calls.push('requirement.findMany');
      return Promise.resolve([{ id: 'r1' }]);
    });
    await service.list(VENDOR, query());
    expect(calls).toEqual(['requirement.findMany', 'createMany', 'findMany']);
  });

  it('skips jobs this vendor was already noticed of and takes the oldest first, so more than 200 eligible jobs are all reached', async () => {
    const { prisma, service } = build();
    await service.list(VENDOR, query());
    const arg = prisma.requirement.findMany.mock.calls[0]![0];
    expect(arg.where.AND[1]).toMatchObject({
      vendorJobOpenNotices: { none: { vendorId: 'v1' } },
    });
    expect(arg.orderBy).toEqual([{ publishedAt: 'asc' }, { id: 'asc' }]);
  });
});

describe('VendorPortalJobOpenNoticesService.list, reading (T-1111)', () => {
  it('shows only this vendor’s unseen notices of jobs it can still open, newest first', async () => {
    const { prisma, service } = build();
    await service.list(VENDOR, query());
    const where = {
      AND: [{ vendorId: 'v1', seenAt: null }, { requirement: VISIBLE }],
    };
    expect(prisma.vendorJobOpenNotice.findMany.mock.calls[0]![0]).toMatchObject(
      {
        where,
        orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
        skip: 0,
        take: 10,
      },
    );
    expect(prisma.vendorJobOpenNotice.count).toHaveBeenCalledWith({ where });
    expect(prisma.$transaction.mock.calls[0]![1]).toBe(READ_TRANSACTION);
  });

  it('maps the title and the time the job opened', async () => {
    const { prisma, service } = build();
    const created = new Date('2026-12-02T06:00:00Z');
    prisma.vendorJobOpenNotice.findMany.mockImplementation(() =>
      Promise.resolve([
        {
          id: 'n1',
          requirementId: 'r1',
          createdAt: created,
          requirement: { title: 'Telecaller' },
        },
      ]),
    );
    prisma.vendorJobOpenNotice.count.mockResolvedValue(1);
    expect(await service.list(VENDOR, query())).toEqual({
      items: [
        {
          id: 'n1',
          requirementId: 'r1',
          jobTitle: 'Telecaller',
          openedAt: created,
        },
      ],
      total: 1,
      page: 1,
      pageSize: 10,
    });
  });

  it('answers a page past the end with no items and the real total', async () => {
    const { prisma, service } = build();
    prisma.vendorJobOpenNotice.count.mockResolvedValue(7);
    expect(await service.list(VENDOR, query({ page: 5, pageSize: 2 }))).toEqual(
      {
        items: [],
        total: 7,
        page: 5,
        pageSize: 2,
      },
    );
    expect(prisma.vendorJobOpenNotice.findMany.mock.calls[0]![0]).toMatchObject(
      {
        skip: 8,
        take: 2,
      },
    );
  });
});

describe('VendorPortalJobOpenNoticesService.markSeen (T-1111)', () => {
  it('answers 404 for another vendor’s or a missing notice, and writes nothing', async () => {
    const { prisma, service } = build();
    prisma.vendorJobOpenNotice.findFirst.mockResolvedValue(null);
    await expect(service.markSeen(VENDOR, 'n9')).rejects.toThrow(
      new NotFoundException('This notice was not found.'),
    );
    expect(prisma.vendorJobOpenNotice.findFirst).toHaveBeenCalledWith({
      where: { id: 'n9', vendorId: 'v1' },
      select: { id: true },
    });
    expect(prisma.vendorJobOpenNotice.updateMany).not.toHaveBeenCalled();
  });

  it('sets the read time only on this vendor’s unseen row', async () => {
    const { prisma, service } = build();
    await service.markSeen(VENDOR, 'n1');
    const arg = prisma.vendorJobOpenNotice.updateMany.mock.calls[0]![0];
    expect(arg.where).toEqual({ id: 'n1', vendorId: 'v1', seenAt: null });
    expect(arg.data.seenAt).toBeInstanceOf(Date);
  });

  it('does not fail when the notice was already seen', async () => {
    const { prisma, service } = build();
    prisma.vendorJobOpenNotice.updateMany.mockResolvedValue({ count: 0 });
    await expect(service.markSeen(VENDOR, 'n1')).resolves.toBeUndefined();
  });
});

describe('VendorPortalJobOpenNoticesService, gaps (r2-11)', () => {
  it('writes nothing for a vendor whose cutoff is undefined, as for null', async () => {
    const { prisma, visibility, service } = build();
    visibility.accessFor.mockResolvedValue({ cutoff: undefined });
    await service.list(VENDOR, query());
    expect(prisma.requirement.findMany).not.toHaveBeenCalled();
    expect(prisma.vendorJobOpenNotice.createMany).not.toHaveBeenCalled();
    // The list itself still reads.
    expect(prisma.vendorJobOpenNotice.findMany).toHaveBeenCalledTimes(1);
  });

  it('includes a job published exactly at the lookback bound (gte, not gt)', async () => {
    const { prisma, service } = build();
    await service.list(VENDOR, query());
    const publishedAt = prisma.requirement.findMany.mock.calls[0]![0].where
      .AND[1].publishedAt as Record<string, Date>;
    expect(Object.keys(publishedAt)).toEqual(['gte']);
    expect(publishedAt.gte.getTime()).toBe(CUTOFF.getTime() - WEEK);
  });

  it('writes all 200 rows when 200 jobs qualify, and still lists', async () => {
    const { prisma, service } = build();
    const ids = Array.from({ length: 200 }, (_, i) => ({ id: `r${i}` }));
    prisma.requirement.findMany.mockResolvedValue(ids);
    await service.list(VENDOR, query());
    const arg = prisma.vendorJobOpenNotice.createMany.mock.calls[0]![0];
    expect(arg.data).toHaveLength(200);
    expect(
      arg.data.every((d: { vendorId: string }) => d.vendorId === 'v1'),
    ).toBe(true);
    expect(arg.skipDuplicates).toBe(true);
    expect(prisma.requirement.findMany.mock.calls[0]![0].take).toBe(200);
    expect(prisma.vendorJobOpenNotice.findMany).toHaveBeenCalledTimes(1);
    expect(prisma.vendorJobOpenNotice.count).toHaveBeenCalledTimes(1);
  });

  it('rejects and writes nothing when the visibility lookup fails', async () => {
    const { prisma, visibility, service } = build();
    visibility.visibleWhere.mockRejectedValue(new Error('rule failed'));
    await expect(service.list(VENDOR, query())).rejects.toThrow('rule failed');
    expect(visibility.rule).not.toHaveBeenCalled();
    expect(prisma.requirement.findMany).not.toHaveBeenCalled();
    expect(prisma.vendorJobOpenNotice.createMany).not.toHaveBeenCalled();
  });

  it('rejects and writes nothing when the head-start rule lookup fails', async () => {
    const { prisma, visibility, service } = build();
    visibility.rule.mockRejectedValue(new Error('no rule'));
    await expect(service.list(VENDOR, query())).rejects.toThrow('no rule');
    expect(visibility.accessFor).not.toHaveBeenCalled();
    expect(prisma.requirement.findMany).not.toHaveBeenCalled();
    expect(prisma.vendorJobOpenNotice.findMany).not.toHaveBeenCalled();
  });

  it('rejects when the notice write fails, and does not read the list', async () => {
    const { prisma, service } = build();
    prisma.requirement.findMany.mockResolvedValue([{ id: 'r1' }]);
    prisma.vendorJobOpenNotice.createMany.mockRejectedValue(
      new Error('write failed'),
    );
    await expect(service.list(VENDOR, query())).rejects.toThrow('write failed');
    expect(prisma.vendorJobOpenNotice.findMany).not.toHaveBeenCalled();
  });

  it('passes the visibility rule to the list where unchanged, so archived or closed jobs stay out', async () => {
    const { prisma, visibility, service } = build();
    const rule = { AND: [{ archivedAt: null }, { status: 'OPEN' }] };
    visibility.visibleWhere.mockResolvedValue(rule);
    await service.list(VENDOR, query());
    expect(visibility.visibleWhere).toHaveBeenCalledTimes(1);
    expect(prisma.vendorJobOpenNotice.findMany.mock.calls[0]![0].where).toEqual(
      {
        AND: [{ vendorId: 'v1', seenAt: null }, { requirement: rule }],
      },
    );
    expect(prisma.requirement.findMany.mock.calls[0]![0].where.AND[0]).toBe(
      rule,
    );
  });
});
