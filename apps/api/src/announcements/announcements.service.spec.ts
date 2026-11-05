import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import type { Role } from '@fa/shared';
import { Prisma } from '../generated/prisma/client.js';
import { announcementScope } from '../common/data-scope.js';
import type { ListAnnouncementsQuery } from './dto/list-announcements.query.js';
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
  it('the Owner may archive any announcement', () => {
    expect(archivableBy({ id: id(1), role: 'BOSS' })).toEqual({});
  });

  it.each<Role>(['MANAGER', 'TL'])('a %s only their own', (role) => {
    expect(archivableBy({ id: id(1), role })).toEqual({ createdById: id(1) });
  });
});

describe('seesPollResults', () => {
  it('the Owner sees the results of every poll', () => {
    expect(seesPollResults({ id: id(1), role: 'BOSS' }, id(2))).toBe(true);
  });

  it('the author sees their own poll results', () => {
    expect(seesPollResults({ id: id(2), role: 'TL' }, id(2))).toBe(true);
  });

  it.each<Role>(['MANAGER', 'TL', 'RECRUITER', 'ACCOUNTS'])(
    "a %s does not see someone else's",
    (role) => {
      expect(seesPollResults({ id: id(3), role }, id(2))).toBe(false);
    },
  );
});

describe('AnnouncementsService rules', () => {
  const TL = { id: id(2), role: 'TL' as const };
  const RECRUITER = { id: id(3), role: 'RECRUITER' as const };
  const row = {
    id: id(10),
    title: 'Office closed on Friday',
    body: 'Enjoy the long weekend.',
    createdBy: { id: id(2), name: 'Deepa', role: 'TL' as const },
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
  let service: AnnouncementsService;

  beforeEach(() => {
    findFirst = vi.fn();
    create = vi.fn().mockResolvedValue(row);
    update = vi.fn().mockResolvedValue(row);
    voteCreate = vi.fn().mockResolvedValue({ id: id(30) });
    groupBy = vi.fn().mockResolvedValue([]);
    const prisma = {
      announcement: { findFirst, create, update },
      announcementPollVote: { create: voteCreate, groupBy },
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

describe('AnnouncementsService: lists, poll counts and rare failures', () => {
  const TL = { id: id(2), role: 'TL' as const };
  const RECRUITER = { id: id(3), role: 'RECRUITER' as const };
  const OWNER = { id: id(1), role: 'BOSS' as const };
  const plain = {
    id: id(10),
    title: 'Office closed on Friday',
    body: 'Enjoy the long weekend.',
    createdBy: { id: id(2), name: 'Deepa', role: 'TL' as const },
    createdAt: new Date('2026-10-09T12:00:00Z'),
    archivedAt: null,
    pollOptions: [] as { id: string; label: string }[],
    pollVotes: [] as { optionId: string }[],
  };
  const poll = {
    ...plain,
    id: id(11),
    title: 'Team lunch on Friday or Saturday?',
    pollOptions: [
      { id: id(20), label: 'Friday' },
      { id: id(21), label: 'Saturday' },
    ],
    pollVotes: [{ optionId: id(21) }],
  };

  function build(rows: unknown[] = []) {
    const prisma = {
      $transaction: vi.fn((ops: Promise<unknown>[]) => Promise.all(ops)),
      announcement: {
        findMany: vi.fn().mockResolvedValue(rows),
        count: vi.fn().mockResolvedValue(rows.length),
        findFirst: vi.fn(),
        update: vi.fn().mockResolvedValue(plain),
      },
      announcementPollVote: {
        create: vi.fn().mockResolvedValue({ id: id(30) }),
        groupBy: vi
          .fn()
          .mockResolvedValue([{ optionId: id(20), _count: { _all: 3 } }]),
      },
    };
    return {
      prisma,
      service: new AnnouncementsService(prisma as unknown as PrismaService),
    };
  }

  it('lists the caller’s live announcements newest first, paged, with no poll counts when none exist', async () => {
    const { prisma, service } = build([plain]);
    const page = await service.list(TL, {
      page: 2,
      pageSize: 5,
    } as ListAnnouncementsQuery);
    expect(prisma.announcement.findMany.mock.calls[0][0]).toMatchObject({
      where: { AND: [announcementScope(TL), { archivedAt: null }] },
      orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
      skip: 5,
      take: 5,
    });
    expect(prisma.announcementPollVote.groupBy).not.toHaveBeenCalled();
    expect(page).toEqual({
      items: [
        {
          id: id(10),
          title: 'Office closed on Friday',
          body: 'Enjoy the long weekend.',
          createdBy: plain.createdBy,
          poll: null,
          createdAt: '2026-10-09T12:00:00.000Z',
          archivedAt: null,
        },
      ],
      total: 1,
      page: 2,
      pageSize: 5,
    });
  });

  it('searches the title and the body, ignoring case', async () => {
    const { prisma, service } = build();
    await service.list(TL, {
      page: 1,
      pageSize: 20,
      q: 'friday',
    } as ListAnnouncementsQuery);
    const contains = { contains: 'friday', mode: 'insensitive' };
    expect(prisma.announcement.findMany.mock.calls[0][0].where.AND[2]).toEqual({
      OR: [{ title: contains }, { body: contains }],
    });
  });

  it('shows a poll’s counts and total to its author', async () => {
    const { prisma, service } = build([poll]);
    const page = await service.list(TL, {
      page: 1,
      pageSize: 20,
    } as ListAnnouncementsQuery);
    expect(prisma.announcementPollVote.groupBy).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { announcementId: { in: [id(11)] } },
      }),
    );
    expect(page.items[0].poll).toEqual({
      options: [
        { id: id(20), label: 'Friday', votes: 3 },
        { id: id(21), label: 'Saturday', votes: 0 },
      ],
      myVoteOptionId: id(21),
      totalVotes: 3,
    });
  });

  it('hides a poll’s counts from a recruiter who is not its author, but shows their own vote', async () => {
    // The query reads only the caller's own vote rows, so this recruiter has voted for Friday.
    const { prisma, service } = build([
      { ...poll, pollVotes: [{ optionId: id(20) }] },
    ]);
    const page = await service.list(RECRUITER, {
      page: 1,
      pageSize: 20,
    } as ListAnnouncementsQuery);
    expect(prisma.announcementPollVote.groupBy).not.toHaveBeenCalled();
    expect(page.items[0].poll).toEqual({
      options: [
        { id: id(20), label: 'Friday', votes: null },
        { id: id(21), label: 'Saturday', votes: null },
      ],
      myVoteOptionId: id(20),
      totalVotes: null,
    });
  });

  it('shows the Owner the counts of a poll someone else wrote', async () => {
    const { prisma, service } = build([poll]);
    const page = await service.list(OWNER, {
      page: 1,
      pageSize: 20,
    } as ListAnnouncementsQuery);
    expect(prisma.announcementPollVote.groupBy).toHaveBeenCalledTimes(1);
    expect(page.items[0].poll?.totalVotes).toBe(3);
  });

  it('a vote that fails for a reason other than a repeat is rethrown, not called a 409', async () => {
    const { prisma, service } = build();
    prisma.announcement.findFirst.mockResolvedValueOnce({
      pollOptions: [{ id: id(20) }],
      pollVotes: [],
    });
    prisma.announcementPollVote.create.mockRejectedValueOnce(
      new Error('connection reset'),
    );
    await expect(
      service.vote(RECRUITER, id(11), { optionId: id(20) }),
    ).rejects.toThrow('connection reset');
  });

  it('is 404 when the announcement is gone when the vote is read back', async () => {
    const { prisma, service } = build();
    prisma.announcement.findFirst
      .mockResolvedValueOnce({ pollOptions: [{ id: id(20) }], pollVotes: [] })
      .mockResolvedValueOnce(null);
    await expect(
      service.vote(RECRUITER, id(11), { optionId: id(20) }),
    ).rejects.toThrow(
      new NotFoundException('This announcement was not found.'),
    );
  });

  it('archiving returns the poll with counts for the Owner, and no poll for a plain notice', async () => {
    const { prisma, service } = build();
    prisma.announcement.findFirst.mockResolvedValue({ id: id(11) });
    prisma.announcement.update.mockResolvedValueOnce(poll);
    const withPoll = await service.archive(OWNER, id(11));
    expect(withPoll.poll?.totalVotes).toBe(3);
    prisma.announcement.update.mockResolvedValueOnce(plain);
    const notice = await service.archive(OWNER, id(10));
    expect(notice.poll).toBeNull();
  });
});
