import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import type { Role } from '@fa/shared';
import { Prisma } from '../generated/prisma/client.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import {
  AnnouncementsService,
  archivableBy,
  seesPollResults,
} from './announcements.service.js';

const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

const uniqueViolation = () =>
  new Prisma.PrismaClientKnownRequestError('Unique constraint failed', {
    code: 'P2002',
    clientVersion: '7.10.0',
  });

describe('archivableBy', () => {
  it('the Owner may archive any announcement of their own agency', () => {
    expect(
      archivableBy({
        agencyId: '00000000-0000-4000-8000-000000000001',
        id: id(1),
        role: 'BOSS',
      }),
    ).toEqual({
      createdBy: { agencyId: '00000000-0000-4000-8000-000000000001' },
    });
  });

  it.each<Role>(['MANAGER', 'TL'])('a %s only their own', (role) => {
    expect(
      archivableBy({
        agencyId: '00000000-0000-4000-8000-000000000001',
        id: id(1),
        role,
      }),
    ).toEqual({ createdById: id(1) });
  });
});

describe('seesPollResults', () => {
  it('the Owner sees the results of every poll', () => {
    expect(
      seesPollResults(
        {
          agencyId: '00000000-0000-4000-8000-000000000001',
          id: id(1),
          role: 'BOSS',
        },
        id(2),
      ),
    ).toBe(true);
  });

  it('the author sees their own poll results', () => {
    expect(
      seesPollResults(
        {
          agencyId: '00000000-0000-4000-8000-000000000001',
          id: id(2),
          role: 'TL',
        },
        id(2),
      ),
    ).toBe(true);
  });

  it.each<Role>(['MANAGER', 'TL', 'RECRUITER', 'ACCOUNTS'])(
    "a %s does not see someone else's",
    (role) => {
      expect(
        seesPollResults(
          { agencyId: '00000000-0000-4000-8000-000000000001', id: id(3), role },
          id(2),
        ),
      ).toBe(false);
    },
  );
});

describe('AnnouncementsService rules', () => {
  const TL = {
    agencyId: '00000000-0000-4000-8000-000000000001',
    id: id(2),
    name: 'Deepa',
    role: 'TL' as const,
  };
  const RECRUITER = {
    agencyId: '00000000-0000-4000-8000-000000000001',
    id: id(3),
    name: 'Deepa',
    role: 'RECRUITER' as const,
  };
  const row = {
    id: id(10),
    title: 'Office closed on Friday',
    body: 'Enjoy the long weekend.',
    createdBy: {
      agencyId: '00000000-0000-4000-8000-000000000001',
      id: id(2),
      name: 'Deepa',
      role: 'TL' as const,
    },
    createdAt: new Date('2026-10-09T12:00:00Z'),
    archivedAt: null,
    pollOptions: [] as { id: string; label: string }[],
    pollVotes: [] as { optionId: string }[],
  };
  const pollRow = {
    ...row,
    title: 'Team lunch on Friday or Saturday?',
    pollOptions: [
      { id: id(20), label: 'Friday' },
      { id: id(21), label: 'Saturday' },
    ],
  };
  let findFirst: ReturnType<typeof vi.fn>;
  let create: ReturnType<typeof vi.fn>;
  let update: ReturnType<typeof vi.fn>;
  let voteCreate: ReturnType<typeof vi.fn>;
  let groupBy: ReturnType<typeof vi.fn>;
  let userFindMany: ReturnType<typeof vi.fn>;
  let notificationCreateMany: ReturnType<typeof vi.fn>;
  let service: AnnouncementsService;

  beforeEach(() => {
    findFirst = vi.fn();
    create = vi.fn().mockResolvedValue(row);
    update = vi.fn().mockResolvedValue(row);
    voteCreate = vi.fn().mockResolvedValue({ id: id(30) });
    groupBy = vi.fn().mockResolvedValue([]);
    userFindMany = vi.fn().mockResolvedValue([]);
    notificationCreateMany = vi.fn().mockResolvedValue({ count: 0 });
    const prisma = {
      announcement: { findFirst, create, update },
      announcementPollVote: { create: voteCreate, groupBy },
      user: { findMany: userFindMany },
      notification: { createMany: notificationCreateMany },
      platformNotificationEvent: { findMany: vi.fn().mockResolvedValue([]) },
      notificationEventSetting: { findMany: vi.fn().mockResolvedValue([]) },
      $transaction: vi.fn((run: (client: unknown) => Promise<unknown>) =>
        run(prisma),
      ),
    } as unknown as PrismaService;
    service = new AnnouncementsService(prisma);
  });

  it('sets the author from the session', async () => {
    const res = await service.create(TL, {
      title: row.title,
      body: row.body,
    });
    expect(create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: { title: row.title, body: row.body, createdById: TL.id },
      }),
    );
    expect(res.createdAt).toBe('2026-10-09T12:00:00.000Z');
    expect(res.poll).toBeNull();
  });

  it("tells the author's audience in the same transaction, never the author (T-804)", async () => {
    userFindMany.mockResolvedValue([{ id: id(3) }]);
    await service.create(TL, { title: row.title, body: row.body });
    expect(userFindMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          AND: [
            {
              OR: [
                { reportsToId: TL.id },
                { reportsTo: { reportsToId: TL.id } },
              ],
            },
            {
              agencyId: TL.agencyId,
              archivedAt: null,
              id: { not: TL.id },
            },
          ],
        },
      }),
    );
    expect(notificationCreateMany).toHaveBeenCalledWith({
      data: [
        {
          userId: id(3),
          kind: 'ANNOUNCEMENT_POSTED',
          message: `Deepa posted an announcement: ${row.title}`,
        },
      ],
      skipDuplicates: undefined,
    });
  });

  it('reaches three levels down when the Owner posts', async () => {
    await service.create(
      {
        agencyId: '00000000-0000-4000-8000-000000000001',
        id: id(1),
        role: 'BOSS',
        name: 'Deepa',
      },
      { title: row.title, body: row.body },
    );
    expect(userFindMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          AND: [
            {
              OR: [
                { reportsToId: id(1) },
                { reportsTo: { reportsToId: id(1) } },
                { reportsTo: { reportsTo: { reportsToId: id(1) } } },
              ],
            },
            {
              agencyId: '00000000-0000-4000-8000-000000000001',
              archivedAt: null,
              id: { not: id(1) },
            },
          ],
        },
      }),
    );
  });

  it('posts poll options in the order given, with zero votes for the author', async () => {
    create.mockResolvedValueOnce(pollRow);
    const res = await service.create(TL, {
      title: pollRow.title,
      body: row.body,
      pollOptions: ['Friday', 'Saturday'],
    });
    expect(create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          pollOptions: {
            create: [
              { label: 'Friday', position: 0 },
              { label: 'Saturday', position: 1 },
            ],
          },
        }),
      }),
    );
    expect(res.poll).toEqual({
      options: [
        { id: id(20), label: 'Friday', votes: 0 },
        { id: id(21), label: 'Saturday', votes: 0 },
      ],
      myVoteOptionId: null,
      totalVotes: 0,
    });
  });

  it("someone else's announcement is a 404 to archive", async () => {
    findFirst.mockResolvedValueOnce(null);
    await expect(service.archive(TL, id(10))).rejects.toThrow(
      NotFoundException,
    );
    expect(findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          AND: [{ id: id(10) }, { archivedAt: null }, { createdById: TL.id }],
        },
      }),
    );
    expect(update).not.toHaveBeenCalled();
  });

  describe('vote', () => {
    const options = { pollOptions: [{ id: id(20) }, { id: id(21) }] };

    it('records the vote for the session user; a voter sees no counts', async () => {
      findFirst
        .mockResolvedValueOnce({ ...options, pollVotes: [] })
        .mockResolvedValueOnce({
          ...pollRow,
          pollVotes: [{ optionId: id(21) }],
        });
      const res = await service.vote(RECRUITER, id(10), { optionId: id(21) });
      expect(voteCreate).toHaveBeenCalledWith(
        expect.objectContaining({
          data: { announcementId: id(10), optionId: id(21), userId: id(3) },
        }),
      );
      expect(groupBy).not.toHaveBeenCalled();
      expect(res.poll).toEqual({
        options: [
          { id: id(20), label: 'Friday', votes: null },
          { id: id(21), label: 'Saturday', votes: null },
        ],
        myVoteOptionId: id(21),
        totalVotes: null,
      });
    });

    it('a second vote is a 409 before writing', async () => {
      findFirst.mockResolvedValueOnce({
        ...options,
        pollVotes: [{ id: id(30) }],
      });
      await expect(
        service.vote(RECRUITER, id(10), { optionId: id(20) }),
      ).rejects.toThrow(
        new ConflictException('You have already voted in this poll.'),
      );
      expect(voteCreate).not.toHaveBeenCalled();
    });

    it('a vote racing another one gets the same 409 sentence', async () => {
      findFirst.mockResolvedValueOnce({ ...options, pollVotes: [] });
      voteCreate.mockRejectedValueOnce(uniqueViolation());
      await expect(
        service.vote(RECRUITER, id(10), { optionId: id(20) }),
      ).rejects.toThrow(
        new ConflictException('You have already voted in this poll.'),
      );
    });

    it('an option from another poll is a 400', async () => {
      findFirst.mockResolvedValueOnce({ ...options, pollVotes: [] });
      await expect(
        service.vote(RECRUITER, id(10), { optionId: id(99) }),
      ).rejects.toThrow(BadRequestException);
      expect(voteCreate).not.toHaveBeenCalled();
    });

    it('an announcement without a poll is a 400', async () => {
      findFirst.mockResolvedValueOnce({ pollOptions: [], pollVotes: [] });
      await expect(
        service.vote(RECRUITER, id(10), { optionId: id(20) }),
      ).rejects.toThrow(
        new BadRequestException('This announcement has no poll.'),
      );
    });

    it('an announcement outside the scope or archived is a 404', async () => {
      findFirst.mockResolvedValueOnce(null);
      await expect(
        service.vote(RECRUITER, id(10), { optionId: id(20) }),
      ).rejects.toThrow(NotFoundException);
      expect(findFirst).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            AND: [
              { id: id(10) },
              expect.objectContaining({ OR: expect.any(Array) }),
              { archivedAt: null },
            ],
          },
        }),
      );
    });
  });

  it('counts votes only for polls whose results the caller sees', async () => {
    findFirst.mockResolvedValueOnce({ id: id(10) });
    update.mockResolvedValueOnce(pollRow);
    groupBy.mockResolvedValueOnce([{ optionId: id(20), _count: { _all: 3 } }]);
    const res = await service.archive(TL, id(10));
    expect(groupBy).toHaveBeenCalledWith(
      expect.objectContaining({ where: { announcementId: { in: [id(10)] } } }),
    );
    expect(res.poll?.options.map((o) => o.votes)).toEqual([3, 0]);
    expect(res.poll?.totalVotes).toBe(3);
  });
});
