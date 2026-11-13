import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import type { PrismaService } from '../prisma/prisma.service.js';
import type { VendorVisibilityService } from '../vendor-visibility/vendor-visibility.service.js';
import { VendorBroadcastsService } from './vendor-broadcasts.service.js';

const AGENCY = '00000000-0000-4000-8000-0000000000aa';
const boss = { id: 'boss', role: 'BOSS' as const, reportsToId: null, agencyId: AGENCY };
const tl = { id: 'tl', role: 'TL' as const, reportsToId: 'mgr', agencyId: AGENCY };
const NOW = new Date('2026-11-13T06:00:00Z');

const job = (over: Record<string, unknown> = {}) => ({
  id: 'j1', title: 'Java Developer', status: 'OPEN', approvalStatus: 'APPROVED', archivedAt: null,
  client: { archivedAt: null }, publishedToVendors: false, vendorAssignments: [{ vendorId: 'v1' }], ...over,
});
const vendor = (over: Record<string, unknown> = {}) => ({
  id: 'v1', agencyId: AGENCY, name: 'Vend One', status: 'ACTIVE', verificationStatus: 'APPROVED', ...over,
});
const summaryRow = (over: Record<string, unknown> = {}) => ({
  id: 'b1', requirementId: 'j1', jobTitle: 'Java Developer', kind: 'JOB_OPEN', message: null,
  createdAt: NOW, sentBy: { name: 'Deepa' }, ...over,
});

function setup() {
  const tx = {
    vendorBroadcast: { findMany: vi.fn().mockResolvedValue([]), count: vi.fn().mockResolvedValue(0) },
    vendorBroadcastRecipient: { groupBy: vi.fn().mockResolvedValue([]) },
  };
  const db = {
    $transaction: vi.fn(async (arg: unknown) =>
      typeof arg === 'function' ? (arg as (t: unknown) => unknown)(tx) : Promise.all(arg as Promise<unknown>[]),
    ),
    requirement: { findFirst: vi.fn().mockResolvedValue(job()) },
    vendor: { findMany: vi.fn().mockResolvedValue([vendor()]) },
    vendorBroadcast: { create: vi.fn().mockResolvedValue(summaryRow()), findFirst: vi.fn() },
    vendorBroadcastRecipient: { count: vi.fn().mockResolvedValue(0), findMany: vi.fn().mockResolvedValue([]) },
  };
  const visibility = { cannotSee: vi.fn().mockResolvedValue(new Set<string>()) };
  const service = new VendorBroadcastsService(
    db as unknown as PrismaService,
    visibility as unknown as VendorVisibilityService,
  );
  return { service, db, tx, visibility };
}

const dto = (over: Record<string, unknown> = {}) => ({ requirementId: 'j1', vendorIds: ['v1'], kind: 'JOB_OPEN', ...over }) as never;

describe('create', () => {
  it('is 404 when the job is not in the caller requirement scope', async () => {
    const { service, db } = setup();
    db.requirement.findFirst.mockResolvedValue(null);
    await expect(service.create(tl, dto())).rejects.toThrow('This requirement was not found.');
    expect(db.requirement.findFirst.mock.calls[0][0].where.AND[0]).toEqual({ id: 'j1' });
  });

  it('announces a closed job only when it is closed and not archived', async () => {
    const a = setup();
    a.db.requirement.findFirst.mockResolvedValue(job({ status: 'OPEN' }));
    await expect(a.service.create(boss, dto({ kind: 'JOB_CLOSED' }))).rejects.toThrow('closed, unarchived');
    const b = setup();
    b.db.requirement.findFirst.mockResolvedValue(job({ status: 'CLOSED', archivedAt: NOW }));
    await expect(b.service.create(boss, dto({ kind: 'JOB_CLOSED' }))).rejects.toBeInstanceOf(BadRequestException);
  });

  it.each([
    ['not open', { status: 'ON_HOLD' }],
    ['archived', { archivedAt: NOW }],
    ['of an archived client', { client: { archivedAt: NOW } }],
    ['not approved', { approvalStatus: 'PENDING' }],
  ])('refuses to announce a job that is %s', async (_n, over) => {
    const { service, db } = setup();
    db.requirement.findFirst.mockResolvedValue(job(over));
    await expect(service.create(boss, dto())).rejects.toThrow('open, approved job of an active client');
  });

  it('is 404 when a chosen vendor is outside the caller scope or archived', async () => {
    const { service, db } = setup();
    db.vendor.findMany.mockResolvedValue([]);
    await expect(service.create(boss, dto())).rejects.toThrow('A chosen vendor was not found.');
    const and = db.vendor.findMany.mock.calls[0][0].where.AND;
    expect(and[0]).toEqual({ id: { in: ['v1'] } });
    expect(and[2]).toEqual({ archivedAt: null });
  });

  it('names the vendors that are not active', async () => {
    const { service, db } = setup();
    db.vendor.findMany.mockResolvedValue([vendor({ status: 'INACTIVE' })]);
    await expect(service.create(boss, dto())).rejects.toThrow('Only active vendors can be sent a broadcast: Vend One.');
  });

  it('asks for the job to be shared with vendors that are neither assigned nor covered by publishing to all', async () => {
    const { service, db } = setup();
    db.requirement.findFirst.mockResolvedValue(job({ vendorAssignments: [] }));
    await expect(service.create(boss, dto())).rejects.toThrow('Share the job with these vendors first: Vend One.');
    db.requirement.findFirst.mockResolvedValue(job({ vendorAssignments: [], publishedToVendors: true }));
    await expect(service.create(boss, dto())).resolves.toBeDefined();
  });

  it('refuses vendors that cannot see the job yet, naming them', async () => {
    const { service, visibility } = setup();
    visibility.cannotSee.mockResolvedValue(new Set(['v1']));
    await expect(service.create(boss, dto())).rejects.toBeInstanceOf(ConflictException);
    await expect(service.create(boss, dto())).rejects.toThrow('Vend One');
  });

  it('does not hold a closure notice back for visibility', async () => {
    const { service, db, visibility } = setup();
    db.requirement.findFirst.mockResolvedValue(job({ status: 'CLOSED' }));
    await service.create(boss, dto({ kind: 'JOB_CLOSED' }));
    expect(visibility.cannotSee).not.toHaveBeenCalled();
  });

  it('writes one broadcast with a recipient row per vendor, the title copied and the sender from the session', async () => {
    const { service, db } = setup();
    db.vendor.findMany.mockResolvedValue([vendor(), vendor({ id: 'v2', name: 'Two' })]);
    db.requirement.findFirst.mockResolvedValue(job({ vendorAssignments: [{ vendorId: 'v1' }, { vendorId: 'v2' }] }));
    const out = await service.create(boss, dto({ vendorIds: ['v1', 'v2'], message: 'Hurry' }));
    const data = db.vendorBroadcast.create.mock.calls[0][0].data;
    expect(data).toEqual({
      requirementId: 'j1', kind: 'JOB_OPEN', jobTitle: 'Java Developer', message: 'Hurry', sentById: 'boss',
      recipients: { create: [{ vendorId: 'v1' }, { vendorId: 'v2' }] },
    });
    expect(out).toMatchObject({ sentByName: 'Deepa', recipientCount: 2, seenCount: 0 });
    expect(out).not.toHaveProperty('sentBy');
  });

  it('stores no message as null', async () => {
    const { service, db } = setup();
    await service.create(boss, dto());
    expect(db.vendorBroadcast.create.mock.calls[0][0].data.message).toBeNull();
  });
});

describe('list', () => {
  it('filters by kind, job and title and adds the delivery counts of each broadcast', async () => {
    const { service, tx } = setup();
    tx.vendorBroadcast.findMany.mockResolvedValue([summaryRow(), summaryRow({ id: 'b2' })]);
    tx.vendorBroadcast.count.mockResolvedValue(2);
    tx.vendorBroadcastRecipient.groupBy.mockResolvedValue([{ broadcastId: 'b1', _count: { _all: 3, seenAt: 1 } }]);
    const out = await service.list(boss, { page: 1, pageSize: 10, kind: 'JOB_OPEN', requirementId: 'j1', q: 'java' } as never);
    const and = tx.vendorBroadcast.findMany.mock.calls[0][0].where.AND;
    expect(and).toContainEqual({ kind: 'JOB_OPEN' });
    expect(and).toContainEqual({ requirementId: 'j1' });
    expect(and).toContainEqual({ jobTitle: { contains: 'java', mode: 'insensitive' } });
    expect(out.items[0]).toMatchObject({ recipientCount: 3, seenCount: 1 });
    expect(out.items[1]).toMatchObject({ recipientCount: 0, seenCount: 0 });
    expect(out.total).toBe(2);
  });

  it('applies only the role scope when no filter is given', async () => {
    const { service, tx } = setup();
    await service.list(tl, { page: 1, pageSize: 10 } as never);
    expect(tx.vendorBroadcast.findMany.mock.calls[0][0].where.AND).toHaveLength(1);
  });
});

describe('findOne', () => {
  it('is 404 for a broadcast outside the caller scope and counts recipients and receipts for one inside', async () => {
    const { service, db } = setup();
    db.vendorBroadcast.findFirst.mockResolvedValue(null);
    await expect(service.findOne(tl, 'b1')).rejects.toThrow('This broadcast was not found.');
    db.vendorBroadcast.findFirst.mockResolvedValue(summaryRow());
    db.vendorBroadcastRecipient.count.mockResolvedValueOnce(4).mockResolvedValueOnce(2);
    expect(await service.findOne(boss, 'b1')).toMatchObject({ recipientCount: 4, seenCount: 2 });
    expect(db.vendorBroadcastRecipient.count.mock.calls[1][0].where).toEqual({ broadcastId: 'b1', seenAt: { not: null } });
  });
});

describe('recipients', () => {
  it('is 404 for a broadcast outside the caller scope', async () => {
    const { service, db } = setup();
    db.vendorBroadcast.findFirst.mockResolvedValue(null);
    await expect(service.recipients(tl, 'b1', { page: 1, pageSize: 10 } as never)).rejects.toBeInstanceOf(NotFoundException);
  });

  it.each([
    ['SEEN', { broadcastId: 'b1', seenAt: { not: null } }],
    ['SENT', { broadcastId: 'b1', seenAt: null }],
    [undefined, { broadcastId: 'b1' }],
  ])('filters recipients by delivery %s', async (delivery, where) => {
    const { service, db } = setup();
    db.vendorBroadcast.findFirst.mockResolvedValue({ id: 'b1' });
    db.vendorBroadcastRecipient.findMany.mockResolvedValue([
      { vendorId: 'v1', seenAt: NOW, vendor: { code: 4, name: 'Vend' } },
      { vendorId: 'v2', seenAt: null, vendor: { code: 5, name: 'Two' } },
    ]);
    const out = await service.recipients(boss, 'b1', { page: 1, pageSize: 10, delivery } as never);
    expect(db.vendorBroadcastRecipient.findMany.mock.calls[0][0].where).toEqual(where);
    expect(out.items.map((i) => i.delivery)).toEqual(['SEEN', 'SENT']);
    expect(out.items[0]).toMatchObject({ vendorCode: 4, vendorName: 'Vend' });
  });
});
