import { ConflictException, NotFoundException } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { FeedbackService } from './feedback.service.js';

const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

describe('FeedbackService rules', () => {
  const RECRUITER = {
    agencyId: '00000000-0000-4000-8000-000000000001',
    id: id(1),
    role: 'RECRUITER' as const,
  };
  const TL = {
    agencyId: '00000000-0000-4000-8000-000000000001',
    id: id(2),
    role: 'TL' as const,
  };
  const MANAGER = {
    agencyId: '00000000-0000-4000-8000-000000000001',
    id: id(3),
    role: 'MANAGER' as const,
  };
  const row = {
    id: id(10),
    date: new Date('2026-10-09T00:00:00Z'),
    body: 'Called 40 candidates.',
    author: { id: id(1), name: 'Deepa' },
    reply: null,
    reviewedBy: null,
    reviewedAt: null,
    createdAt: new Date('2026-10-09T12:00:00Z'),
  };
  let findFirst: ReturnType<typeof vi.fn>;
  let findMany: ReturnType<typeof vi.fn>;
  let count: ReturnType<typeof vi.fn>;
  let create: ReturnType<typeof vi.fn>;
  let updateMany: ReturnType<typeof vi.fn>;
  let findUniqueOrThrow: ReturnType<typeof vi.fn>;
  let service: FeedbackService;

  beforeEach(() => {
    findFirst = vi.fn();
    findMany = vi.fn().mockResolvedValue([row]);
    count = vi.fn().mockResolvedValue(1);
    create = vi.fn().mockResolvedValue(row);
    updateMany = vi.fn().mockResolvedValue({ count: 1 });
    findUniqueOrThrow = vi.fn().mockResolvedValue(row);
    const prisma = {
      dailyFeedback: {
        findFirst,
        findMany,
        count,
        create,
        updateMany,
        findUniqueOrThrow,
      },
      $transaction: vi.fn(
        ([many, total]: [Promise<unknown>, Promise<unknown>]) =>
          Promise.all([many, total]),
      ),
    } as unknown as PrismaService;
    service = new FeedbackService(prisma);
  });

  it("stores the author from the session and today's date in India", async () => {
    findFirst.mockResolvedValueOnce(null);
    const res = await service.create(
      RECRUITER,
      { body: 'Called 40 candidates.' },
      new Date('2026-10-08T19:00:00Z'),
    );
    expect(create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: {
          authorId: RECRUITER.id,
          date: new Date('2026-10-09T00:00:00.000Z'),
          body: 'Called 40 candidates.',
        },
      }),
    );
    expect(res.date).toBe('2026-10-09');
  });

  it('allows one feedback a day (409)', async () => {
    findFirst.mockResolvedValueOnce({ id: id(9) });
    await expect(service.create(RECRUITER, { body: 'Again' })).rejects.toThrow(
      ConflictException,
    );
    expect(create).not.toHaveBeenCalled();
  });

  it('loses a race with a second send the same day with the same clear 409', async () => {
    findFirst.mockResolvedValueOnce(null);
    create.mockRejectedValueOnce(
      new Prisma.PrismaClientKnownRequestError('Unique constraint failed', {
        code: 'P2002',
        clientVersion: '7.10.0',
      }),
    );
    await expect(service.create(RECRUITER, { body: 'Again' })).rejects.toThrow(
      new ConflictException(
        "You have already sent today's feedback. Send the next one tomorrow.",
      ),
    );
  });

  it('passes on any other write error unchanged', async () => {
    findFirst.mockResolvedValueOnce(null);
    const failure = new Error('connection lost');
    create.mockRejectedValueOnce(failure);
    await expect(service.create(RECRUITER, { body: 'Again' })).rejects.toBe(
      failure,
    );
  });

  it("looks the feedback up inside the TL's team, never their own", async () => {
    findFirst.mockResolvedValueOnce(null);
    await expect(service.review(TL, id(10), {})).rejects.toThrow(
      NotFoundException,
    );
    expect(findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          AND: [
            { id: id(10) },
            { author: { OR: [{ id: TL.id }, { reportsToId: TL.id }] } },
            { authorId: { not: TL.id } },
          ],
        },
      }),
    );
    expect(updateMany).not.toHaveBeenCalled();
  });

  it('looks the feedback up inside the chain below a Manager, never their own', async () => {
    findFirst.mockResolvedValueOnce(null);
    await expect(service.review(MANAGER, id(10), {})).rejects.toThrow(
      NotFoundException,
    );
    expect(findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          AND: [
            { id: id(10) },
            {
              author: {
                OR: [
                  { reportsToId: MANAGER.id },
                  { reportsTo: { reportsToId: MANAGER.id } },
                ],
              },
            },
            { authorId: { not: MANAGER.id } },
          ],
        },
      }),
    );
    expect(updateMany).not.toHaveBeenCalled();
  });

  it('reviews only once (409)', async () => {
    findFirst.mockResolvedValueOnce({ reviewedAt: new Date() });
    await expect(service.review(TL, id(10), {})).rejects.toThrow(
      ConflictException,
    );
    expect(updateMany).not.toHaveBeenCalled();
  });

  it('records who reviewed it and the reply', async () => {
    findFirst.mockResolvedValueOnce({ reviewedAt: null });
    await service.review(TL, id(10), { reply: 'Good day, Deepa.' });
    expect(updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: id(10), reviewedAt: null },
        data: expect.objectContaining({
          reply: 'Good day, Deepa.',
          reviewedById: TL.id,
        }),
      }),
    );
  });

  it('loses a race with another review (409)', async () => {
    findFirst.mockResolvedValueOnce({ reviewedAt: null });
    updateMany.mockResolvedValueOnce({ count: 0 });
    await expect(service.review(TL, id(10), {})).rejects.toThrow(
      ConflictException,
    );
    expect(findUniqueOrThrow).not.toHaveBeenCalled();
  });

  it('reviews without reply storing null', async () => {
    findFirst.mockResolvedValueOnce({ reviewedAt: null });
    await service.review(TL, id(10), {});
    expect(updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          reply: null,
          reviewedById: TL.id,
        }),
      }),
    );
  });

  describe('FeedbackService.list and recipient visibility scope', () => {
    const BOSS = {
      agencyId: '00000000-0000-4000-8000-000000000001',
      id: id(99),
      role: 'BOSS' as const,
    };
    const ACCOUNTS = {
      agencyId: '00000000-0000-4000-8000-000000000001',
      id: id(98),
      role: 'ACCOUNTS' as const,
    };

    it('limits a recruiter to seeing only their own feedback', async () => {
      const res = await service.list(RECRUITER, { page: 1, pageSize: 20 });
      expect(res.total).toBe(1);
      expect(res.items[0]).toEqual({
        id: id(10),
        date: '2026-10-09',
        body: 'Called 40 candidates.',
        author: { id: id(1), name: 'Deepa' },
        reply: null,
        reviewedBy: null,
        reviewedAt: null,
        createdAt: '2026-10-09T12:00:00.000Z',
      });
      expect(findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            AND: [{ authorId: RECRUITER.id }],
          },
        }),
      );
    });

    it('limits a team lead to seeing feedback from their team', async () => {
      await service.list(TL, { page: 1, pageSize: 20 });
      expect(findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            AND: [{ author: { OR: [{ id: TL.id }, { reportsToId: TL.id }] } }],
          },
        }),
      );
    });

    it('limits a manager to seeing feedback from their chain of reports', async () => {
      await service.list(MANAGER, { page: 1, pageSize: 20 });
      expect(findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            AND: [
              {
                author: {
                  OR: [
                    { reportsToId: MANAGER.id },
                    { reportsTo: { reportsToId: MANAGER.id } },
                  ],
                },
              },
            ],
          },
        }),
      );
    });

    it('allows the boss to see all feedback across the company', async () => {
      await service.list(BOSS, { page: 1, pageSize: 20 });
      expect(findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            AND: [
              { author: { agencyId: '00000000-0000-4000-8000-000000000001' } },
            ],
          },
        }),
      );
    });

    it('blocks accounts role from seeing any feedback', async () => {
      await service.list(ACCOUNTS, { page: 1, pageSize: 20 });
      expect(findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            AND: [{ id: { in: [] } }],
          },
        }),
      );
    });

    it('filters by status PENDING (unreviewed feedback)', async () => {
      await service.list(BOSS, { page: 1, pageSize: 20, status: 'PENDING' });
      expect(findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            AND: [
              { author: { agencyId: '00000000-0000-4000-8000-000000000001' } },
              { reviewedAt: null },
            ],
          },
        }),
      );
    });

    it('filters by status REVIEWED', async () => {
      await service.list(BOSS, { page: 1, pageSize: 20, status: 'REVIEWED' });
      expect(findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            AND: [
              { author: { agencyId: '00000000-0000-4000-8000-000000000001' } },
              { reviewedAt: { not: null } },
            ],
          },
        }),
      );
    });

    it('filters by search query q in feedback body or author name', async () => {
      await service.list(BOSS, { page: 1, pageSize: 20, q: 'called' });
      expect(findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            AND: [
              { author: { agencyId: '00000000-0000-4000-8000-000000000001' } },
              {
                OR: [
                  { body: { contains: 'called', mode: 'insensitive' } },
                  {
                    author: {
                      name: { contains: 'called', mode: 'insensitive' },
                    },
                  },
                ],
              },
            ],
          },
        }),
      );
    });
  });
});
