import { ConflictException, NotFoundException, UnprocessableEntityException } from '@nestjs/common';
import { REJECTION_REASONS_MAX } from '@fa/shared';
import { Prisma } from '../generated/prisma/client.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { DUPLICATE, NOT_FOUND, RejectionReasonsService } from './rejection-reasons.service.js';

const AGENCY = '00000000-0000-4000-8000-0000000000aa';
const boss = { id: 'boss', role: 'BOSS' as const, reportsToId: null, agencyId: AGENCY };
const recruiter = { id: 'rec', role: 'RECRUITER' as const, reportsToId: 'tl', agencyId: AGENCY };
const dup = () => new Prisma.PrismaClientKnownRequestError('dup', { code: 'P2002', clientVersion: 't' });

function setup() {
  const tx = { rejectionReason: { count: vi.fn().mockResolvedValue(0), create: vi.fn().mockResolvedValue({ id: 'r1', label: 'Salary' }) } };
  const db = {
    $transaction: vi.fn(async (arg: unknown) => (typeof arg === 'function' ? (arg as (t: unknown) => unknown)(tx) : Promise.all(arg as Promise<unknown>[]))),
    rejectionReason: {
      findMany: vi.fn().mockResolvedValue([]), count: vi.fn().mockResolvedValue(0), updateMany: vi.fn().mockResolvedValue({ count: 1 }),
      findUniqueOrThrow: vi.fn().mockResolvedValue({ id: 'r1', label: 'Salary', vendorFeedback: 'x' }),
    },
    submission: { groupBy: vi.fn().mockResolvedValue([]) },
  };
  return { service: new RejectionReasonsService(db as unknown as PrismaService), db, tx };
}

describe('list', () => {
  it('lists only live reasons of the caller agency by name', async () => {
    const { service, db } = setup();
    await service.list(boss, { page: 2, pageSize: 10 } as never);
    expect(db.rejectionReason.findMany.mock.calls[0][0]).toMatchObject({ where: { agencyId: AGENCY, archivedAt: null }, skip: 10, orderBy: [{ label: 'asc' }, { id: 'asc' }] });
  });
});

describe('create', () => {
  it('writes the reason for the caller agency and refuses past the cap with 422', async () => {
    const { service, tx } = setup();
    await service.create(boss, { label: 'Salary', vendorFeedback: 'Budget' } as never);
    expect(tx.rejectionReason.create.mock.calls[0][0].data).toEqual({ agencyId: AGENCY, label: 'Salary', vendorFeedback: 'Budget' });
    expect(tx.rejectionReason.count.mock.calls[0][0].where).toEqual({ agencyId: AGENCY, archivedAt: null });
    tx.rejectionReason.count.mockResolvedValue(REJECTION_REASONS_MAX);
    await expect(service.create(boss, { label: 'x', vendorFeedback: 'y' } as never)).rejects.toBeInstanceOf(UnprocessableEntityException);
  });

  it('answers a duplicate name with 409 and rethrows other errors', async () => {
    const a = setup();
    a.tx.rejectionReason.create.mockRejectedValue(dup());
    await expect(a.service.create(boss, { label: 'x', vendorFeedback: 'y' } as never)).rejects.toThrow(DUPLICATE);
    const b = setup();
    b.tx.rejectionReason.create.mockRejectedValue(new Error('db'));
    await expect(b.service.create(boss, { label: 'x', vendorFeedback: 'y' } as never)).rejects.toThrow('db');
  });
});

describe('update and archive', () => {
  it('only changes a live reason of the caller agency; another agency or an archived one is 404', async () => {
    const { service, db } = setup();
    await service.update(boss, 'r1', { label: 'New' } as never);
    expect(db.rejectionReason.updateMany.mock.calls[0][0].where).toEqual({ id: 'r1', agencyId: AGENCY, archivedAt: null });
    db.rejectionReason.updateMany.mockResolvedValue({ count: 0 });
    await expect(service.update(boss, 'r9', {} as never)).rejects.toThrow(NOT_FOUND);
    await expect(service.archive(boss, 'r9')).rejects.toBeInstanceOf(NotFoundException);
  });

  it('a rename onto an existing name is 409, other errors pass through', async () => {
    const a = setup();
    a.db.rejectionReason.updateMany.mockRejectedValue(dup());
    await expect(a.service.update(boss, 'r1', { label: 'Taken' } as never)).rejects.toBeInstanceOf(ConflictException);
    const b = setup();
    b.db.rejectionReason.updateMany.mockRejectedValue(new Error('db'));
    await expect(b.service.update(boss, 'r1', {} as never)).rejects.toThrow('db');
  });

  it('archiving stamps the time and never deletes', async () => {
    const { service, db } = setup();
    await service.archive(boss, 'r1');
    expect(db.rejectionReason.updateMany.mock.calls[0][0].data.archivedAt).toBeInstanceOf(Date);
  });
});

describe('analytics', () => {
  it('counts dropped live submissions in the caller scope by reason, most common first, keeping archived reasons and a null reason', async () => {
    const { service, db } = setup();
    db.submission.groupBy.mockResolvedValue([
      { rejectionReasonId: 'r1', _count: { _all: 2 } },
      { rejectionReasonId: null, _count: { _all: 1 } },
      { rejectionReasonId: 'gone', _count: { _all: 5 } },
    ]);
    db.rejectionReason.findMany.mockResolvedValue([{ id: 'r1', label: 'Salary' }]);
    const out = await service.analytics(recruiter, { vendorId: 'v1' } as never);
    const and = db.submission.groupBy.mock.calls[0][0].where.AND;
    expect(and).toContainEqual({ stage: 'DROPPED' });
    expect(and).toContainEqual({ candidate: { vendorId: 'v1' } });
    expect(db.rejectionReason.findMany.mock.calls[0][0].where).toEqual({ id: { in: ['r1', 'gone'] }, agencyId: AGENCY });
    expect(out.items.map((i) => [i.reasonId, i.label, i.count])).toEqual([['gone', null, 5], ['r1', 'Salary', 2], [null, null, 1]]);
    expect(out.total).toBe(8);
  });

  it('has no vendor filter by default and totals zero when nothing was dropped', async () => {
    const { service, db } = setup();
    const out = await service.analytics(boss, {} as never);
    expect(db.submission.groupBy.mock.calls[0][0].where.AND).toHaveLength(3);
    expect(out).toEqual({ items: [], total: 0 });
  });
});
