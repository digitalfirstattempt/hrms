import { Prisma } from '../generated/prisma/client.js';
import { ConflictException, NotFoundException } from '@nestjs/common';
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
