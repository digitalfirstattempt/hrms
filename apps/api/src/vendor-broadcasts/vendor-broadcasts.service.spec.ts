import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import type { Role } from '@fa/shared';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  requirementScope,
  vendorBroadcastScope,
  vendorScope,
} from '../common/data-scope.js';
import { READ_TRANSACTION } from '../common/transaction-options.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import type { VendorVisibilityService } from '../vendor-visibility/vendor-visibility.service.js';
import type { CreateVendorBroadcastDto } from './dto/create-vendor-broadcast.dto.js';
import type {
  ListBroadcastRecipientsQuery,
  ListVendorBroadcastsQuery,
} from './dto/list-vendor-broadcasts.query.js';
import { VendorBroadcastsService } from './vendor-broadcasts.service.js';

const AGENCY = '00000000-0000-4000-8000-000000000001';
const as = (role: Role, id = 'u1') => ({
  id,
  role,
  reportsToId: null,
  agencyId: AGENCY,
});
const OWNER = as('BOSS');
const MANAGER = as('MANAGER', 'mgr');

const job = (over: Record<string, unknown> = {}) => ({
  id: 'job1',
  title: 'Telecaller',
  status: 'OPEN',
  approvalStatus: 'APPROVED',
  archivedAt: null,
  client: { archivedAt: null },
  publishedToVendors: true,
  vendorAssignments: [],
  ...over,
});
const vendor = (
  id: string,
  name: string,
  over: Record<string, unknown> = {},
) => ({
  id,
  agencyId: AGENCY,
  name,
  status: 'ACTIVE',
  verificationStatus: 'APPROVED',
  ...over,
});
const dto = (over: Partial<CreateVendorBroadcastDto> = {}) =>
  ({
    requirementId: 'job1',
    kind: 'NEW_JOB',
    vendorIds: ['v1', 'v2'],
    ...over,
  }) as CreateVendorBroadcastDto;
const summaryRow = (over: Record<string, unknown> = {}) => ({
  id: 'b1',
  requirementId: 'job1',
  jobTitle: 'Telecaller',
  kind: 'NEW_JOB',
  message: null,
  createdAt: new Date('2026-12-01T05:00:00Z'),
  sentBy: { name: 'Deepa' },
  ...over,
});

function build() {
  const prisma = {
    requirement: { findFirst: vi.fn().mockResolvedValue(job()) },
    vendor: {
      findMany: vi
        .fn()
        .mockResolvedValue([vendor('v1', 'Acme'), vendor('v2', 'Beta')]),
    },
    vendorBroadcast: {
      create: vi.fn().mockResolvedValue(summaryRow()),
      findMany: vi.fn().mockResolvedValue([]),
      findFirst: vi.fn().mockResolvedValue(summaryRow()),
      count: vi.fn().mockResolvedValue(0),
    },
    vendorBroadcastRecipient: {
      groupBy: vi.fn().mockResolvedValue([]),
      count: vi.fn().mockResolvedValue(0),
      findMany: vi.fn().mockResolvedValue([]),
    },
    $queryRaw: vi.fn(),
    $transaction: vi.fn(),
  };
  // The locked reads echo the unlocked ones unless a test overrides them (T-890 audit).
  prisma.$queryRaw.mockImplementation(async (strings: string[]) => {
    if (strings.join('?').includes('"requirements"')) {
      const j = (await prisma.requirement.findFirst()) as ReturnType<
        typeof job
      > | null;
      return j
        ? [
            {
              status: j.status,
              approvalStatus: j.approvalStatus,
              archivedAt: j.archivedAt,
              clientArchivedAt: j.client.archivedAt,
            },
          ]
        : [];
    }
    return prisma.vendor.findMany();
  });
  prisma.$transaction.mockImplementation((arg: unknown) =>
    typeof arg === 'function'
      ? (arg as (tx: unknown) => unknown)(prisma)
      : Promise.all(arg as Promise<unknown>[]),
  );
  const visibility = { cannotSee: vi.fn().mockResolvedValue(new Set()) };
  const service = new VendorBroadcastsService(
    prisma as unknown as PrismaService,
    visibility as unknown as VendorVisibilityService,
  );
  return { prisma, visibility, service };
}

describe('VendorBroadcastsService.create (T-890)', () => {
  let ctx: ReturnType<typeof build>;
  beforeEach(() => {
    ctx = build();
  });

  describe('re-check under lock', () => {
    it('locks the job and the vendors in one transaction and writes inside it', async () => {
      await ctx.service.create(OWNER, dto());
      expect(ctx.prisma.$transaction).toHaveBeenCalledTimes(1);
      expect(ctx.prisma.$queryRaw).toHaveBeenCalledTimes(2);
      const sql = (i: number) =>
        (ctx.prisma.$queryRaw.mock.calls[i]![0] as string[]).join('?');
      expect(sql(0)).toContain('FOR SHARE OF r');
      expect(sql(1)).toContain('FOR SHARE');
      expect(ctx.prisma.vendorBroadcast.create).toHaveBeenCalledTimes(1);
    });

    it('refuses a notice when the job was closed after the first check', async () => {
      ctx.prisma.$queryRaw.mockReset();
      ctx.prisma.$queryRaw.mockResolvedValueOnce([
        {
          status: 'CLOSED',
          approvalStatus: 'APPROVED',
          archivedAt: null,
          clientArchivedAt: null,
        },
      ]);
      await expect(ctx.service.create(OWNER, dto())).rejects.toThrow(
        new BadRequestException(
          'Only an open, approved job of an active client can be announced to vendors.',
        ),
      );
      expect(ctx.prisma.vendorBroadcast.create).not.toHaveBeenCalled();
    });

    it('refuses a JOB_CLOSED notice when the job was reopened after the first check', async () => {
      ctx.prisma.requirement.findFirst.mockResolvedValue(
        job({ status: 'CLOSED' }),
      );
      ctx.prisma.$queryRaw.mockReset();
      ctx.prisma.$queryRaw.mockResolvedValueOnce([
        {
          status: 'OPEN',
          approvalStatus: 'APPROVED',
          archivedAt: null,
          clientArchivedAt: null,
        },
      ]);
      await expect(
        ctx.service.create(OWNER, dto({ kind: 'JOB_CLOSED' })),
      ).rejects.toThrow(
        new BadRequestException(
          'Only a closed, unarchived job can be announced as closed.',
        ),
      );
      expect(ctx.prisma.vendorBroadcast.create).not.toHaveBeenCalled();
    });

    it('refuses when the client was archived after the first check', async () => {
      ctx.prisma.$queryRaw.mockReset();
      ctx.prisma.$queryRaw.mockResolvedValueOnce([
        {
          status: 'OPEN',
          approvalStatus: 'APPROVED',
          archivedAt: null,
          clientArchivedAt: new Date(),
        },
      ]);
      await expect(ctx.service.create(OWNER, dto())).rejects.toBeInstanceOf(
        BadRequestException,
      );
      expect(ctx.prisma.vendorBroadcast.create).not.toHaveBeenCalled();
    });

    it('answers 404 when the job vanished before the lock', async () => {
      ctx.prisma.$queryRaw.mockReset();
      ctx.prisma.$queryRaw.mockResolvedValueOnce([]);
      await expect(ctx.service.create(OWNER, dto())).rejects.toThrow(
        new NotFoundException('This requirement was not found.'),
      );
      expect(ctx.prisma.vendorBroadcast.create).not.toHaveBeenCalled();
    });

    it('refuses when a vendor was suspended after the first check', async () => {
      ctx.prisma.$queryRaw.mockReset();
      ctx.prisma.$queryRaw
        .mockResolvedValueOnce([
          {
            status: 'OPEN',
            approvalStatus: 'APPROVED',
            archivedAt: null,
            clientArchivedAt: null,
          },
        ])
        .mockResolvedValueOnce([
          { id: 'v1', name: 'Acme', status: 'ACTIVE' },
          { id: 'v2', name: 'Beta', status: 'SUSPENDED' },
        ]);
      await expect(ctx.service.create(OWNER, dto())).rejects.toThrow(
        new BadRequestException(
          'Only active vendors can be sent a broadcast: Beta.',
        ),
      );
      expect(ctx.prisma.vendorBroadcast.create).not.toHaveBeenCalled();
    });

    it('answers 404 when a vendor was archived after the first check', async () => {
      ctx.prisma.$queryRaw.mockReset();
      ctx.prisma.$queryRaw
        .mockResolvedValueOnce([
          {
            status: 'OPEN',
            approvalStatus: 'APPROVED',
            archivedAt: null,
            clientArchivedAt: null,
          },
        ])
        .mockResolvedValueOnce([{ id: 'v1', name: 'Acme', status: 'ACTIVE' }]);
      await expect(ctx.service.create(OWNER, dto())).rejects.toThrow(
        new NotFoundException('A chosen vendor was not found.'),
      );
      expect(ctx.prisma.vendorBroadcast.create).not.toHaveBeenCalled();
    });
  });

  it('looks the job up through requirementScope and answers 404 when it is out of scope', async () => {
    ctx.prisma.requirement.findFirst.mockResolvedValue(null);
    await expect(ctx.service.create(MANAGER, dto())).rejects.toThrow(
      new NotFoundException('This requirement was not found.'),
    );
    expect(ctx.prisma.requirement.findFirst.mock.calls[0]![0].where).toEqual({
      AND: [{ id: 'job1' }, requirementScope(MANAGER)],
    });
    expect(ctx.prisma.vendor.findMany).not.toHaveBeenCalled();
    expect(ctx.prisma.vendorBroadcast.create).not.toHaveBeenCalled();
  });

  it('reads only the chosen vendors’ assignments on the job', async () => {
    await ctx.service.create(OWNER, dto());
    expect(
      ctx.prisma.requirement.findFirst.mock.calls[0]![0].select
        .vendorAssignments,
    ).toEqual({
      where: { vendorId: { in: ['v1', 'v2'] } },
      select: { vendorId: true },
    });
  });

  describe('JOB_CLOSED', () => {
    const closed = dto({ kind: 'JOB_CLOSED' });
    it('is refused for an open job', async () => {
      ctx.prisma.requirement.findFirst.mockResolvedValue(job());
      await expect(ctx.service.create(OWNER, closed)).rejects.toThrow(
        new BadRequestException(
          'Only a closed, unarchived job can be announced as closed.',
        ),
      );
    });
    it('is refused for a closed but archived job', async () => {
      ctx.prisma.requirement.findFirst.mockResolvedValue(
        job({ status: 'CLOSED', archivedAt: new Date() }),
      );
      await expect(ctx.service.create(OWNER, closed)).rejects.toThrow(
        'Only a closed, unarchived job can be announced as closed.',
      );
    });
    it('ignores the client archive and the approval, and skips the visibility check', async () => {
      ctx.prisma.requirement.findFirst.mockResolvedValue(
        job({
          status: 'CLOSED',
          approvalStatus: 'PENDING',
          client: { archivedAt: new Date() },
        }),
      );
      ctx.visibility.cannotSee.mockResolvedValue(new Set(['v1']));
      await ctx.service.create(OWNER, closed);
      expect(ctx.visibility.cannotSee).not.toHaveBeenCalled();
      expect(ctx.prisma.vendorBroadcast.create).toHaveBeenCalledTimes(1);
    });
  });

  describe('the other kinds', () => {
    const REFUSAL =
      'Only an open, approved job of an active client can be announced to vendors.';
    it.each([
      ['a closed job', { status: 'CLOSED' }],
      ['an archived job', { archivedAt: new Date() }],
      ['an archived client', { client: { archivedAt: new Date() } }],
      ['an unapproved job', { approvalStatus: 'PENDING' }],
    ])('refuse %s', async (_name, over) => {
      ctx.prisma.requirement.findFirst.mockResolvedValue(job(over));
      for (const kind of ['NEW_JOB', 'JOB_UPDATED'] as const) {
        await expect(ctx.service.create(OWNER, dto({ kind }))).rejects.toThrow(
          new BadRequestException(REFUSAL),
        );
      }
      expect(ctx.prisma.vendor.findMany).not.toHaveBeenCalled();
    });
  });

  describe('the vendors', () => {
    it('are looked up in vendorScope, not archived, and a missing one is a 404', async () => {
      ctx.prisma.vendor.findMany.mockResolvedValue([vendor('v1', 'Acme')]);
      await expect(ctx.service.create(MANAGER, dto())).rejects.toThrow(
        new NotFoundException('A chosen vendor was not found.'),
      );
      expect(ctx.prisma.vendor.findMany.mock.calls[0]![0].where).toEqual({
        AND: [
          { id: { in: ['v1', 'v2'] } },
          vendorScope(MANAGER),
          { archivedAt: null },
        ],
      });
      expect(ctx.prisma.vendorBroadcast.create).not.toHaveBeenCalled();
    });

    it('names every inactive vendor in the refusal', async () => {
      ctx.prisma.vendor.findMany.mockResolvedValue([
        vendor('v1', 'Acme', { status: 'SUSPENDED' }),
        vendor('v2', 'Beta', { status: 'INACTIVE' }),
      ]);
      await expect(ctx.service.create(OWNER, dto())).rejects.toThrow(
        new BadRequestException(
          'Only active vendors can be sent a broadcast: Acme, Beta.',
        ),
      );
    });

    it('refuses an unassigned vendor on an unpublished job, naming it', async () => {
      ctx.prisma.requirement.findFirst.mockResolvedValue(
        job({
          publishedToVendors: false,
          vendorAssignments: [{ vendorId: 'v1' }],
        }),
      );
      await expect(ctx.service.create(OWNER, dto())).rejects.toThrow(
        new BadRequestException(
          'Share the job with these vendors first: Beta.',
        ),
      );
    });

    it('accepts assigned vendors on an unpublished job', async () => {
      ctx.prisma.requirement.findFirst.mockResolvedValue(
        job({
          publishedToVendors: false,
          vendorAssignments: [{ vendorId: 'v1' }, { vendorId: 'v2' }],
        }),
      );
      await ctx.service.create(OWNER, dto());
      expect(ctx.prisma.vendorBroadcast.create).toHaveBeenCalledTimes(1);
    });

    it('skips the share check for a job published to every vendor', async () => {
      ctx.prisma.requirement.findFirst.mockResolvedValue(
        job({ publishedToVendors: true, vendorAssignments: [] }),
      );
      await ctx.service.create(OWNER, dto());
      expect(ctx.prisma.vendorBroadcast.create).toHaveBeenCalledTimes(1);
    });

    it('answers 409 naming the vendors who cannot see the job yet, and writes nothing', async () => {
      ctx.visibility.cannotSee.mockResolvedValue(new Set(['v2']));
      const error = await ctx.service.create(OWNER, dto()).catch((e) => e);
      expect(error).toBeInstanceOf(ConflictException);
      expect((error as ConflictException).message).toContain(': Beta.');
      expect((error as ConflictException).message).not.toContain('Acme');
      expect((error as ConflictException).message).toContain(
        'Priority access section',
      );
      expect(ctx.visibility.cannotSee).toHaveBeenCalledWith(
        'job1',
        expect.arrayContaining([expect.objectContaining({ id: 'v1' })]),
      );
      expect(ctx.prisma.vendorBroadcast.create).not.toHaveBeenCalled();
    });
  });

  describe('the write', () => {
    it('stores the job title as sent, the sender from the caller and one recipient per vendor', async () => {
      const result = await ctx.service.create(MANAGER, dto());
      expect(ctx.prisma.vendorBroadcast.create.mock.calls[0]![0].data).toEqual({
        requirementId: 'job1',
        kind: 'NEW_JOB',
        jobTitle: 'Telecaller',
        message: null,
        sentById: 'mgr',
        recipients: { create: [{ vendorId: 'v1' }, { vendorId: 'v2' }] },
      });
      expect(result).toEqual({
        id: 'b1',
        requirementId: 'job1',
        jobTitle: 'Telecaller',
        kind: 'NEW_JOB',
        message: null,
        createdAt: new Date('2026-12-01T05:00:00Z'),
        sentByName: 'Deepa',
        recipientCount: 2,
        seenCount: 0,
      });
    });

    it('stores the message as sent', async () => {
      await ctx.service.create(OWNER, dto({ message: 'Please respond' }));
      expect(
        ctx.prisma.vendorBroadcast.create.mock.calls[0]![0].data.message,
      ).toBe('Please respond');
    });

    it('never takes the sender from the request', async () => {
      const sneaky = {
        ...dto(),
        sentById: 'someone-else',
      } as CreateVendorBroadcastDto;
      await ctx.service.create(OWNER, sneaky);
      expect(
        ctx.prisma.vendorBroadcast.create.mock.calls[0]![0].data.sentById,
      ).toBe('u1');
    });
  });
});

describe('VendorBroadcastsService.list (T-890)', () => {
  const query = (over: Partial<ListVendorBroadcastsQuery> = {}) =>
    ({ page: 1, pageSize: 10, ...over }) as ListVendorBroadcastsQuery;

  it('scopes only, with one where for rows and count, in a read transaction', async () => {
    const { prisma, service } = build();
    await service.list(MANAGER, query());
    const where = { AND: [vendorBroadcastScope(MANAGER)] };
    expect(prisma.vendorBroadcast.findMany.mock.calls[0]![0]).toMatchObject({
      where,
      orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
      skip: 0,
      take: 10,
    });
    expect(prisma.vendorBroadcast.count).toHaveBeenCalledWith({ where });
    expect(prisma.$transaction.mock.calls[0]![1]).toBe(READ_TRANSACTION);
  });

  it('adds one term for each filter', async () => {
    const { prisma, service } = build();
    await service.list(
      OWNER,
      query({ kind: 'JOB_CLOSED', requirementId: 'job1', q: 'tele' }),
    );
    expect(prisma.vendorBroadcast.findMany.mock.calls[0]![0].where).toEqual({
      AND: [
        vendorBroadcastScope(OWNER),
        { kind: 'JOB_CLOSED' },
        { requirementId: 'job1' },
        { jobTitle: { contains: 'tele', mode: 'insensitive' } },
      ],
    });
  });

  it('gives a TL and a Recruiter a where that matches nothing', async () => {
    for (const role of ['TL', 'RECRUITER', 'ACCOUNTS'] as const) {
      const { prisma, service } = build();
      await service.list(as(role), query());
      expect(prisma.vendorBroadcast.findMany.mock.calls[0]![0].where).toEqual({
        AND: [{ id: { in: [] } }],
      });
    }
  });

  it('counts recipients and seen, and defaults to 0 for a broadcast with none', async () => {
    const { prisma, service } = build();
    prisma.vendorBroadcast.findMany.mockResolvedValue([
      summaryRow({ id: 'b1' }),
      summaryRow({ id: 'b2' }),
    ]);
    prisma.vendorBroadcast.count.mockResolvedValue(2);
    prisma.vendorBroadcastRecipient.groupBy.mockResolvedValue([
      { broadcastId: 'b1', _count: { _all: 5, seenAt: 2 } },
    ]);
    const page = await service.list(OWNER, query());
    expect(page.total).toBe(2);
    expect(
      page.items.map((i) => [i.id, i.recipientCount, i.seenCount]),
    ).toEqual([
      ['b1', 5, 2],
      ['b2', 0, 0],
    ]);
    expect(page.items[0]!.sentByName).toBe('Deepa');
    expect(page.items[0]).not.toHaveProperty('sentBy');
    expect(
      prisma.vendorBroadcastRecipient.groupBy.mock.calls[0]![0].where,
    ).toEqual({ broadcastId: { in: ['b1', 'b2'] } });
  });

  it('answers a page past the end with no items and the real total', async () => {
    const { prisma, service } = build();
    prisma.vendorBroadcast.count.mockResolvedValue(12);
    const page = await service.list(OWNER, query({ page: 9 }));
    expect(page).toEqual({ items: [], total: 12, page: 9, pageSize: 10 });
    expect(prisma.vendorBroadcast.findMany.mock.calls[0]![0]).toMatchObject({
      skip: 80,
      take: 10,
    });
    expect(
      prisma.vendorBroadcastRecipient.groupBy.mock.calls[0]![0].where,
    ).toEqual({ broadcastId: { in: [] } });
  });
});

describe('VendorBroadcastsService.findOne (T-890)', () => {
  it('answers 404 for an out-of-scope or missing broadcast, after scoping the lookup', async () => {
    const { prisma, service } = build();
    prisma.vendorBroadcast.findFirst.mockResolvedValue(null);
    await expect(service.findOne(MANAGER, 'b1')).rejects.toThrow(
      new NotFoundException('This broadcast was not found.'),
    );
    expect(prisma.vendorBroadcast.findFirst.mock.calls[0]![0].where).toEqual({
      AND: [{ id: 'b1' }, vendorBroadcastScope(MANAGER)],
    });
    expect(prisma.vendorBroadcastRecipient.count).not.toHaveBeenCalled();
  });

  it('counts the recipients, and those who have seen it', async () => {
    const { prisma, service } = build();
    prisma.vendorBroadcastRecipient.count
      .mockResolvedValueOnce(4)
      .mockResolvedValueOnce(1);
    const result = await service.findOne(OWNER, 'b1');
    expect(result).toMatchObject({ id: 'b1', recipientCount: 4, seenCount: 1 });
    expect(prisma.vendorBroadcastRecipient.count.mock.calls).toEqual([
      [{ where: { broadcastId: 'b1' } }],
      [{ where: { broadcastId: 'b1', seenAt: { not: null } } }],
    ]);
  });

  it('gives a TL and a Recruiter nothing, through a where that matches nothing', async () => {
    for (const role of ['TL', 'RECRUITER'] as const) {
      const { prisma, service } = build();
      prisma.vendorBroadcast.findFirst.mockResolvedValue(null);
      await expect(service.findOne(as(role), 'b1')).rejects.toBeInstanceOf(
        NotFoundException,
      );
      expect(prisma.vendorBroadcast.findFirst.mock.calls[0]![0].where).toEqual({
        AND: [{ id: 'b1' }, { id: { in: [] } }],
      });
    }
  });
});

describe('VendorBroadcastsService.recipients (T-890)', () => {
  const query = (over: Partial<ListBroadcastRecipientsQuery> = {}) =>
    ({ page: 1, pageSize: 20, ...over }) as ListBroadcastRecipientsQuery;
  const recipient = (id: string, seenAt: Date | null) => ({
    vendorId: id,
    seenAt,
    vendor: { code: 3, name: `Vendor ${id}` },
  });

  it('answers 404 for an out-of-scope broadcast and reads no recipients', async () => {
    const { prisma, service } = build();
    prisma.vendorBroadcast.findFirst.mockResolvedValue(null);
    await expect(service.recipients(MANAGER, 'b1', query())).rejects.toThrow(
      new NotFoundException('This broadcast was not found.'),
    );
    expect(prisma.vendorBroadcast.findFirst.mock.calls[0]![0].where).toEqual({
      AND: [{ id: 'b1' }, vendorBroadcastScope(MANAGER)],
    });
    expect(prisma.vendorBroadcastRecipient.findMany).not.toHaveBeenCalled();
  });

  it.each([
    [undefined, { broadcastId: 'b1' }],
    ['SEEN', { broadcastId: 'b1', seenAt: { not: null } }],
    ['SENT', { broadcastId: 'b1', seenAt: null }],
  ] as const)('filters delivery %s', async (delivery, expected) => {
    const { prisma, service } = build();
    await service.recipients(OWNER, 'b1', query({ delivery }));
    expect(
      prisma.vendorBroadcastRecipient.findMany.mock.calls[0]![0].where,
    ).toEqual(expected);
    expect(prisma.vendorBroadcastRecipient.count).toHaveBeenCalledWith({
      where: expected,
    });
  });

  it('orders by vendor name then id and maps each row to SEEN or SENT', async () => {
    const { prisma, service } = build();
    const seen = new Date('2026-12-02T05:00:00Z');
    prisma.vendorBroadcastRecipient.findMany.mockResolvedValue([
      recipient('v1', seen),
      recipient('v2', null),
    ]);
    prisma.vendorBroadcastRecipient.count.mockResolvedValue(2);
    const page = await service.recipients(OWNER, 'b1', query({ page: 2 }));
    expect(
      prisma.vendorBroadcastRecipient.findMany.mock.calls[0]![0],
    ).toMatchObject({
      orderBy: [{ vendor: { name: 'asc' } }, { vendorId: 'asc' }],
      skip: 20,
      take: 20,
    });
    expect(page).toEqual({
      items: [
        {
          vendorId: 'v1',
          vendorCode: 3,
          vendorName: 'Vendor v1',
          delivery: 'SEEN',
          seenAt: seen,
        },
        {
          vendorId: 'v2',
          vendorCode: 3,
          vendorName: 'Vendor v2',
          delivery: 'SENT',
          seenAt: null,
        },
      ],
      total: 2,
      page: 2,
      pageSize: 20,
    });
  });
});

describe('VendorBroadcastsService, gaps (r2-11)', () => {
  describe('create', () => {
    it('sends a JOB_UPDATED notice for an open, approved job and writes the job title as it is now', async () => {
      const { prisma, visibility, service } = build();
      await service.create(OWNER, dto({ kind: 'JOB_UPDATED' }));
      expect(visibility.cannotSee).toHaveBeenCalledTimes(1);
      expect(prisma.vendorBroadcast.create.mock.calls[0]![0].data).toEqual({
        requirementId: 'job1',
        kind: 'JOB_UPDATED',
        jobTitle: 'Telecaller',
        message: null,
        sentById: 'u1',
        recipients: { create: [{ vendorId: 'v1' }, { vendorId: 'v2' }] },
      });
    });

    it('refuses a rejected job for a new-job and an updated-job notice', async () => {
      const { prisma, service } = build();
      prisma.requirement.findFirst.mockResolvedValue(
        job({ approvalStatus: 'REJECTED' }),
      );
      for (const kind of ['NEW_JOB', 'JOB_UPDATED'] as const) {
        await expect(service.create(OWNER, dto({ kind }))).rejects.toThrow(
          new BadRequestException(
            'Only an open, approved job of an active client can be announced to vendors.',
          ),
        );
      }
      expect(prisma.vendor.findMany).not.toHaveBeenCalled();
      expect(prisma.vendorBroadcast.create).not.toHaveBeenCalled();
    });

    it('names only the inactive vendor when one of two is inactive', async () => {
      const { prisma, service } = build();
      prisma.vendor.findMany.mockResolvedValue([
        vendor('v1', 'Acme'),
        vendor('v2', 'Beta', { status: 'INACTIVE' }),
      ]);
      await expect(service.create(OWNER, dto())).rejects.toThrow(
        new BadRequestException(
          'Only active vendors can be sent a broadcast: Beta.',
        ),
      );
      expect(prisma.vendorBroadcast.create).not.toHaveBeenCalled();
    });

    it('sends to a single vendor', async () => {
      const { prisma, service } = build();
      prisma.vendor.findMany.mockResolvedValue([vendor('v1', 'Acme')]);
      const result = await service.create(OWNER, dto({ vendorIds: ['v1'] }));
      expect(result.recipientCount).toBe(1);
      expect(result.seenCount).toBe(0);
      expect(
        prisma.vendorBroadcast.create.mock.calls[0]![0].data.recipients,
      ).toEqual({ create: [{ vendorId: 'v1' }] });
    });

    it('returns the stored row with the sender name and no sentBy object', async () => {
      const { service } = build();
      const result = await service.create(OWNER, dto());
      expect(result).toMatchObject({
        id: 'b1',
        sentByName: 'Deepa',
        recipientCount: 2,
        seenCount: 0,
      });
      expect(result).not.toHaveProperty('sentBy');
    });
  });

  describe('list', () => {
    const query = (over: Partial<ListVendorBroadcastsQuery> = {}) =>
      ({ page: 1, pageSize: 10, ...over }) as ListVendorBroadcastsQuery;

    it('adds no title term for an empty q', async () => {
      const { prisma, service } = build();
      await service.list(OWNER, query({ q: '' }));
      expect(prisma.vendorBroadcast.findMany.mock.calls[0]![0].where).toEqual({
        AND: [vendorBroadcastScope(OWNER)],
      });
    });

    it('filters by job alone', async () => {
      const { prisma, service } = build();
      await service.list(OWNER, query({ requirementId: 'job1' }));
      const where = {
        AND: [vendorBroadcastScope(OWNER), { requirementId: 'job1' }],
      };
      expect(prisma.vendorBroadcast.findMany.mock.calls[0]![0].where).toEqual(
        where,
      );
      expect(prisma.vendorBroadcast.count).toHaveBeenCalledWith({ where });
    });

    it('filters by kind alone', async () => {
      const { prisma, service } = build();
      await service.list(MANAGER, query({ kind: 'NEW_JOB' }));
      expect(prisma.vendorBroadcast.findMany.mock.calls[0]![0].where).toEqual({
        AND: [vendorBroadcastScope(MANAGER), { kind: 'NEW_JOB' }],
      });
    });
  });

  describe('findOne', () => {
    it('returns zero counts for a broadcast with no recipients', async () => {
      const { prisma, service } = build();
      prisma.vendorBroadcastRecipient.count.mockResolvedValue(0);
      const result = await service.findOne(OWNER, 'b1');
      expect(result).toMatchObject({
        id: 'b1',
        sentByName: 'Deepa',
        recipientCount: 0,
        seenCount: 0,
      });
      expect(result).not.toHaveProperty('sentBy');
    });
  });

  describe('recipients', () => {
    const query = (over: Partial<ListBroadcastRecipientsQuery> = {}) =>
      ({ page: 1, pageSize: 20, ...over }) as ListBroadcastRecipientsQuery;

    it('answers a page past the end with no items and the real total', async () => {
      const { prisma, service } = build();
      prisma.vendorBroadcastRecipient.count.mockResolvedValue(12);
      const page = await service.recipients(
        OWNER,
        'b1',
        query({ page: 9, pageSize: 10, delivery: 'SEEN' }),
      );
      expect(page).toEqual({ items: [], total: 12, page: 9, pageSize: 10 });
      expect(
        prisma.vendorBroadcastRecipient.findMany.mock.calls[0]![0],
      ).toMatchObject({
        where: { broadcastId: 'b1', seenAt: { not: null } },
        skip: 80,
        take: 10,
      });
    });
  });
});
