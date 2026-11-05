import { ConflictException, NotFoundException } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client.js';
import { dailyFeedbackScope } from '../common/data-scope.js';
import type { ListFeedbackQuery } from './dto/list-feedback.query.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { FeedbackService } from './feedback.service.js';

const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

describe('FeedbackService rules', () => {
  const RECRUITER = { id: id(1), role: 'RECRUITER' as const };
  const TL = { id: id(2), role: 'TL' as const };
  const MANAGER = { id: id(3), role: 'MANAGER' as const };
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
  let create: ReturnType<typeof vi.fn>;
  let updateMany: ReturnType<typeof vi.fn>;
  let findUniqueOrThrow: ReturnType<typeof vi.fn>;
  let service: FeedbackService;

  beforeEach(() => {
    findFirst = vi.fn();
    create = vi.fn().mockResolvedValue(row);
    updateMany = vi.fn().mockResolvedValue({ count: 1 });
    findUniqueOrThrow = vi.fn().mockResolvedValue(row);
    const prisma = {
      dailyFeedback: { findFirst, create, updateMany, findUniqueOrThrow },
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
});

describe('FeedbackService: lists, review results and reply edges', () => {
  const RECRUITER = { id: id(1), role: 'RECRUITER' as const };
  const TL = { id: id(2), role: 'TL' as const };
  const pending = {
    id: id(10),
    date: new Date('2026-10-09T00:00:00Z'),
    body: 'Called 40 candidates.',
    author: { id: id(1), name: 'Deepa' },
    reply: null,
    reviewedBy: null,
    reviewedAt: null,
    createdAt: new Date('2026-10-09T12:00:00Z'),
  };
  const reviewed = {
    ...pending,
    id: id(11),
    reply: 'Good day, Deepa.',
    reviewedBy: { id: id(2), name: 'Asha' },
    reviewedAt: new Date('2026-10-10T08:00:00Z'),
  };

  function build(rows: unknown[] = []) {
    const dailyFeedback = {
      findMany: vi.fn().mockResolvedValue(rows),
      count: vi.fn().mockResolvedValue(rows.length),
      findFirst: vi.fn(),
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
      findUniqueOrThrow: vi.fn().mockResolvedValue(reviewed),
    };
    const prisma = {
      dailyFeedback,
      $transaction: vi.fn((ops: Promise<unknown>[]) => Promise.all(ops)),
    };
    return {
      dailyFeedback,
      service: new FeedbackService(prisma as unknown as PrismaService),
    };
  }

  it('lists what the caller may see, newest day first, paged', async () => {
    const { dailyFeedback, service } = build([pending]);
    const page = await service.list(TL, {
      page: 2,
      pageSize: 10,
      status: undefined,
    } as ListFeedbackQuery);
    expect(dailyFeedback.findMany.mock.calls[0][0]).toMatchObject({
      where: { AND: [dailyFeedbackScope(TL)] },
      orderBy: [{ date: 'desc' }, { createdAt: 'desc' }, { id: 'asc' }],
      skip: 10,
      take: 10,
    });
    expect(page).toEqual({
      items: [
        {
          ...pending,
          date: '2026-10-09',
          reviewedAt: null,
          createdAt: '2026-10-09T12:00:00.000Z',
        },
      ],
      total: 1,
      page: 2,
      pageSize: 10,
    });
  });

  it('filters to pending feedback', async () => {
    const { dailyFeedback, service } = build();
    await service.list(TL, {
      page: 1,
      pageSize: 20,
      status: 'PENDING',
    } as ListFeedbackQuery);
    expect(dailyFeedback.findMany.mock.calls[0][0].where.AND[1]).toEqual({
      reviewedAt: null,
    });
  });

  it('filters to reviewed feedback', async () => {
    const { dailyFeedback, service } = build();
    await service.list(TL, {
      page: 1,
      pageSize: 20,
      status: 'REVIEWED',
    } as ListFeedbackQuery);
    expect(dailyFeedback.findMany.mock.calls[0][0].where.AND[1]).toEqual({
      reviewedAt: { not: null },
    });
  });

  it('searches the body and the author name, ignoring case', async () => {
    const { dailyFeedback, service } = build();
    await service.list(RECRUITER, {
      page: 1,
      pageSize: 20,
      q: 'deepa',
    } as ListFeedbackQuery);
    const contains = { contains: 'deepa', mode: 'insensitive' };
    expect(dailyFeedback.findMany.mock.calls[0][0].where.AND[1]).toEqual({
      OR: [{ body: contains }, { author: { name: contains } }],
    });
  });

  it('returns the reviewer and reply and the review time once reviewed', async () => {
    const { dailyFeedback, service } = build();
    dailyFeedback.findFirst.mockResolvedValueOnce({ reviewedAt: null });
    const res = await service.review(TL, id(11), { reply: 'Good day, Deepa.' });
    expect(res).toMatchObject({
      reply: 'Good day, Deepa.',
      reviewedBy: { id: id(2), name: 'Asha' },
      reviewedAt: '2026-10-10T08:00:00.000Z',
    });
  });

  it('stores a null reply when the reviewer gives none', async () => {
    const { dailyFeedback, service } = build();
    dailyFeedback.findFirst.mockResolvedValueOnce({ reviewedAt: null });
    await service.review(TL, id(11), {});
    expect(dailyFeedback.updateMany.mock.calls[0][0].data.reply).toBeNull();
  });
});
