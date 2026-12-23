import { Prisma } from '../generated/prisma/client.js';
import {
  ConflictException,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { REJECTION_REASONS_MAX } from '@fa/shared';
import {
  DUPLICATE,
  NOT_FOUND,
  RejectionReasonsService,
} from './rejection-reasons.service.js';

const CALLER = {
  id: 'owner-1',
  role: 'BOSS' as const,
  agencyId: '00000000-0000-4000-8000-000000000001',
};

function setup() {
  const prisma = {
    rejectionReason: {
      updateMany: vi.fn(),
      findUniqueOrThrow: vi
        .fn()
        .mockResolvedValue({ id: 'r1', label: 'Deepa', vendorFeedback: 'x' }),
      findMany: vi.fn().mockResolvedValue([{ id: 'r1', label: 'Salary' }]),
    },
    submission: { groupBy: vi.fn() },
  };
  return { prisma, service: new RejectionReasonsService(prisma as never) };
}

describe('RejectionReasonsService', () => {
  it('update is a 404 when the reason is gone or archived', async () => {
    const { prisma, service } = setup();
    prisma.rejectionReason.updateMany.mockResolvedValue({ count: 0 });
    await expect(service.update(CALLER, 'r1', { label: 'x' })).rejects.toThrow(
      NotFoundException,
    );
    await expect(service.archive(CALLER, 'r1')).rejects.toThrow(NOT_FOUND);
  });

  it('a unique violation on the name is one 409 sentence', async () => {
    const { prisma, service } = setup();
    prisma.rejectionReason.updateMany.mockRejectedValue(
      new Prisma.PrismaClientKnownRequestError('x', {
        code: 'P2002',
        clientVersion: '7',
      }),
    );
    await expect(service.update(CALLER, 'r1', { label: 'x' })).rejects.toThrow(
      ConflictException,
    );
    await expect(service.update(CALLER, 'r1', { label: 'x' })).rejects.toThrow(
      DUPLICATE,
    );
  });

  it('analytics names each reason, keeps the no-reason row and orders by count', async () => {
    const { prisma, service } = setup();
    prisma.submission.groupBy.mockResolvedValue([
      { rejectionReasonId: null, _count: { _all: 5 } },
      { rejectionReasonId: 'r1', _count: { _all: 2 } },
    ]);
    const out = await service.analytics(
      {
        agencyId: '00000000-0000-4000-8000-000000000001',
        id: 'u',
        role: 'BOSS',
      },
      {},
    );
    expect(out).toEqual({
      items: [
        { reasonId: null, label: null, count: 5 },
        { reasonId: 'r1', label: 'Salary', count: 2 },
      ],
      total: 7,
    });
    expect(prisma.rejectionReason.findMany).toHaveBeenCalledWith({
      where: { id: { in: ['r1'] }, agencyId: CALLER.agencyId },
      select: { id: true, label: true },
    });
  });
});

describe('RejectionReasonsService create, list and archive (r2-23)', () => {
  const ROW = {
    id: 'r1',
    label: 'Salary too high',
    vendorFeedback: 'x',
    vendorStatus: 'REJECTED',
  };
  const SELECT = {
    id: true,
    label: true,
    vendorFeedback: true,
    vendorStatus: true,
  };

  function build(count = 3) {
    const tx = {
      $executeRaw: vi.fn().mockResolvedValue(1),
      rejectionReason: {
        count: vi.fn().mockResolvedValue(count),
        create: vi.fn().mockResolvedValue(ROW),
      },
    };
    const prisma = {
      $transaction: vi.fn((arg: unknown) =>
        Array.isArray(arg)
          ? Promise.all(arg)
          : (arg as (t: typeof tx) => unknown)(tx),
      ),
      rejectionReason: {
        updateMany: vi.fn(),
        findUniqueOrThrow: vi.fn().mockResolvedValue(ROW),
        findMany: vi.fn().mockResolvedValue([]),
        count: vi.fn().mockResolvedValue(0),
      },
      submission: { groupBy: vi.fn().mockResolvedValue([]) },
    };
    return {
      tx,
      prisma,
      service: new RejectionReasonsService(prisma as never),
    };
  }

  const DTO = {
    label: 'Salary too high',
    vendorFeedback: 'x',
    vendorStatus: 'REJECTED',
  } as const;

  it('creates a reason for the caller agency from the DTO fields only', async () => {
    const { tx, service } = build();
    const out = await service.create(CALLER, DTO);
    expect(out).toEqual(ROW);
    expect(tx.rejectionReason.count).toHaveBeenCalledWith({
      where: { agencyId: CALLER.agencyId, archivedAt: null },
    });
    expect(tx.rejectionReason.create).toHaveBeenCalledWith({
      data: {
        agencyId: CALLER.agencyId,
        label: DTO.label,
        vendorFeedback: DTO.vendorFeedback,
        vendorStatus: DTO.vendorStatus,
      },
      select: SELECT,
    });
  });

  it('takes a lock before counting, so two creates at the cap cannot both pass', async () => {
    const { tx, service } = build();
    await service.create(CALLER, DTO);
    expect(tx.$executeRaw).toHaveBeenCalledTimes(1);
    expect(String(tx.$executeRaw.mock.calls[0][0])).toContain(
      'pg_advisory_xact_lock',
    );
    expect(tx.$executeRaw.mock.invocationCallOrder[0]).toBeLessThan(
      tx.rejectionReason.count.mock.invocationCallOrder[0],
    );
  });

  it('refuses a create at the cap with 422 and writes nothing', async () => {
    const { tx, service } = build(REJECTION_REASONS_MAX);
    const err = await service.create(CALLER, DTO).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(UnprocessableEntityException);
    expect((err as Error).message).toContain(
      `at most ${REJECTION_REASONS_MAX} rejection reasons`,
    );
    expect((err as Error).message).toContain('Archive one');
    expect(tx.rejectionReason.create).not.toHaveBeenCalled();
  });

  it('allows a create one under the cap', async () => {
    const { tx, service } = build(REJECTION_REASONS_MAX - 1);
    await service.create(CALLER, DTO);
    expect(tx.rejectionReason.create).toHaveBeenCalledTimes(1);
  });

  it('maps a unique violation on create to the 409 sentence, and rethrows other errors', async () => {
    const { tx, service } = build();
    tx.rejectionReason.create.mockRejectedValue(
      new Prisma.PrismaClientKnownRequestError('x', {
        code: 'P2002',
        clientVersion: '7',
      }),
    );
    await expect(service.create(CALLER, DTO)).rejects.toThrow(
      new ConflictException(DUPLICATE),
    );
    const boom = new Error('db down');
    tx.rejectionReason.create.mockRejectedValue(boom);
    await expect(service.create(CALLER, DTO)).rejects.toBe(boom);
  });

  it('update scopes by agency and archive state, leaves vendorStatus alone for null, and re-reads', async () => {
    const { prisma, service } = build();
    prisma.rejectionReason.updateMany.mockResolvedValue({ count: 1 });
    const out = await service.update(CALLER, 'r1', {
      label: 'New',
      vendorStatus: null,
    } as never);
    expect(out).toEqual(ROW);
    const args = prisma.rejectionReason.updateMany.mock.calls[0][0];
    expect(args.where).toEqual({
      id: 'r1',
      agencyId: CALLER.agencyId,
      archivedAt: null,
    });
    expect(args.data.label).toBe('New');
    expect(args.data.vendorStatus).toBeUndefined();
    expect(prisma.rejectionReason.findUniqueOrThrow).toHaveBeenCalledWith({
      where: { id: 'r1' },
      select: SELECT,
    });
  });

  it('update 404 asserts the scoped where, and rethrows a non-unique error', async () => {
    const { prisma, service } = build();
    prisma.rejectionReason.updateMany.mockResolvedValue({ count: 0 });
    await expect(service.update(CALLER, 'r9', { label: 'x' })).rejects.toThrow(
      NOT_FOUND,
    );
    expect(prisma.rejectionReason.updateMany.mock.calls[0][0].where).toEqual({
      id: 'r9',
      agencyId: CALLER.agencyId,
      archivedAt: null,
    });
    const boom = new Error('db down');
    prisma.rejectionReason.updateMany.mockRejectedValue(boom);
    await expect(service.update(CALLER, 'r1', { label: 'x' })).rejects.toBe(
      boom,
    );
  });

  it('archives once with archivedAt set, then answers 404 for a second archive', async () => {
    const { prisma, service } = build();
    prisma.rejectionReason.updateMany
      .mockResolvedValueOnce({ count: 1 })
      .mockResolvedValueOnce({ count: 0 });
    const out = await service.archive(CALLER, 'r1');
    expect(out).toEqual(ROW);
    const args = prisma.rejectionReason.updateMany.mock.calls[0][0];
    expect(args.where).toEqual({
      id: 'r1',
      agencyId: CALLER.agencyId,
      archivedAt: null,
    });
    expect(args.data.archivedAt).toBeInstanceOf(Date);
    await expect(service.archive(CALLER, 'r1')).rejects.toThrow(
      new NotFoundException(NOT_FOUND),
    );
  });

  it('lists active reasons of the caller agency by name, paged, with one where for rows and count', async () => {
    const { prisma, service } = build();
    prisma.rejectionReason.findMany.mockResolvedValue([ROW]);
    prisma.rejectionReason.count.mockResolvedValue(3);
    const out = await service.list(CALLER, { page: 2, pageSize: 10 });
    expect(prisma.rejectionReason.findMany).toHaveBeenCalledWith({
      where: { agencyId: CALLER.agencyId, archivedAt: null },
      select: SELECT,
      orderBy: [{ label: 'asc' }, { id: 'asc' }],
      skip: 10,
      take: 10,
    });
    expect(prisma.rejectionReason.count).toHaveBeenCalledWith({
      where: { agencyId: CALLER.agencyId, archivedAt: null },
    });
    expect(out).toEqual({ items: [ROW], total: 3, page: 2, pageSize: 10 });
  });

  it('returns an empty page with the total for a page past the end', async () => {
    const { prisma, service } = build();
    prisma.rejectionReason.count.mockResolvedValue(3);
    const out = await service.list(CALLER, { page: 5, pageSize: 20 });
    expect(out).toEqual({ items: [], total: 3, page: 5, pageSize: 20 });
  });

  it('analytics narrows to one vendor and keeps the dropped, live and scope terms', async () => {
    const { prisma, service } = build();
    await service.analytics(CALLER, { vendorId: 'V1' });
    const and = prisma.submission.groupBy.mock.calls[0][0].where.AND;
    expect(and).toContainEqual({ stage: 'DROPPED' });
    expect(and).toContainEqual({ candidate: { vendorId: 'V1' } });
    expect(and).toHaveLength(4);
    await service.analytics(CALLER, {});
    const plain = prisma.submission.groupBy.mock.calls[1][0].where.AND;
    expect(plain).toHaveLength(3);
    expect(plain).not.toContainEqual({ candidate: { vendorId: 'V1' } });
  });

  it.each([
    ['TL', { owner: { OR: [{ id: 'u' }, { reportsToId: 'u' }] } }],
    ['RECRUITER', { ownerId: 'u' }],
  ] as const)(
    'analytics counts every row of a %s, a vendor’s included (T-2486a)',
    async (role, scope) => {
      const { prisma, service } = build();
      await service.analytics({ ...CALLER, id: 'u', role }, {});
      expect(prisma.submission.groupBy.mock.calls[0][0].where.AND[0]).toEqual(
        scope,
      );
    },
  );

  it('analytics with nothing dropped returns no items and total 0', async () => {
    const { prisma, service } = build();
    const out = await service.analytics(CALLER, {});
    expect(out).toEqual({ items: [], total: 0 });
    expect(prisma.rejectionReason.findMany.mock.calls[0][0].where).toEqual({
      id: { in: [] },
      agencyId: CALLER.agencyId,
    });
  });

  it('analytics leaves a reason of another agency unlabelled and sorts by count', async () => {
    const { prisma, service } = build();
    prisma.submission.groupBy.mockResolvedValue([
      { rejectionReasonId: 'R9', _count: { _all: 1 } },
      { rejectionReasonId: 'r1', _count: { _all: 5 } },
      { rejectionReasonId: null, _count: { _all: 2 } },
    ]);
    prisma.rejectionReason.findMany.mockResolvedValue([
      { id: 'r1', label: 'Salary' },
    ]);
    const out = await service.analytics(CALLER, {});
    expect(out.items).toEqual([
      { reasonId: 'r1', label: 'Salary', count: 5 },
      { reasonId: null, label: null, count: 2 },
      { reasonId: 'R9', label: null, count: 1 },
    ]);
    expect(out.total).toBe(8);
    expect(prisma.rejectionReason.findMany.mock.calls[0][0].where).toEqual({
      id: { in: ['R9', 'r1'] },
      agencyId: CALLER.agencyId,
    });
  });
});
