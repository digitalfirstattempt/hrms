import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import type { Role } from '@fa/shared';
import { announcementScope } from '../common/data-scope.js';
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
  let updateMany: ReturnType<typeof vi.fn>;
  let voteCreate: ReturnType<typeof vi.fn>;
  let groupBy: ReturnType<typeof vi.fn>;
  let userFindMany: ReturnType<typeof vi.fn>;
  let notificationCreateMany: ReturnType<typeof vi.fn>;
  let service: AnnouncementsService;

  beforeEach(() => {
    findFirst = vi.fn();
    create = vi.fn().mockResolvedValue(row);
    update = vi.fn().mockResolvedValue(row);
    updateMany = vi.fn().mockResolvedValue({ count: 1 });
    voteCreate = vi.fn().mockResolvedValue({ id: id(30) });
    groupBy = vi.fn().mockResolvedValue([]);
    userFindMany = vi.fn().mockResolvedValue([]);
    notificationCreateMany = vi.fn().mockResolvedValue({ count: 0 });
    const prisma = {
      announcement: { findFirst, create, update, updateMany },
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
    findFirst
      .mockResolvedValueOnce({ id: id(10) })
      .mockResolvedValueOnce(pollRow);
    groupBy.mockResolvedValueOnce([{ optionId: id(20), _count: { _all: 3 } }]);
    const res = await service.archive(TL, id(10));
    expect(groupBy).toHaveBeenCalledWith(
      expect.objectContaining({ where: { announcementId: { in: [id(10)] } } }),
    );
    expect(res.poll?.options.map((o) => o.votes)).toEqual([3, 0]);
    expect(res.poll?.totalVotes).toBe(3);
  });
});

describe('AnnouncementsService list, archive and polls (r2-23)', () => {
  const AGENCY = '00000000-0000-4000-8000-000000000001';
  const OWNER = {
    agencyId: AGENCY,
    id: id(1),
    name: 'Deepa',
    role: 'BOSS' as const,
  };
  const TL = {
    agencyId: AGENCY,
    id: id(2),
    name: 'Deepa',
    role: 'TL' as const,
  };
  const MANAGER = {
    agencyId: AGENCY,
    id: id(4),
    name: 'Deepa',
    role: 'MANAGER' as const,
  };
  const RECRUITER = {
    agencyId: AGENCY,
    id: id(3),
    name: 'Deepa',
    role: 'RECRUITER' as const,
  };
  const author = { id: id(2), name: 'Deepa', role: 'TL' as const };
  const base = {
    id: id(10),
    title: 'Office closed on Friday',
    body: 'Enjoy the long weekend.',
    createdBy: author,
    createdAt: new Date('2026-10-09T12:00:00Z'),
    archivedAt: null as Date | null,
    pollOptions: [] as { id: string; label: string }[],
    pollVotes: [] as { optionId: string }[],
  };
  const poll = {
    ...base,
    id: id(11),
    pollOptions: [
      { id: id(20), label: 'Friday' },
      { id: id(21), label: 'Saturday' },
    ],
  };

  function build() {
    const announcement = {
      findMany: vi.fn().mockResolvedValue([]),
      count: vi.fn().mockResolvedValue(0),
      findFirst: vi.fn(),
      create: vi.fn().mockResolvedValue(base),
      update: vi.fn().mockResolvedValue(base),
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
    };
    const announcementPollVote = {
      create: vi.fn().mockResolvedValue({ id: id(30) }),
      groupBy: vi.fn().mockResolvedValue([]),
    };
    const prisma = {
      announcement,
      announcementPollVote,
      user: { findMany: vi.fn().mockResolvedValue([]) },
      notification: { createMany: vi.fn().mockResolvedValue({ count: 0 }) },
      platformNotificationEvent: { findMany: vi.fn().mockResolvedValue([]) },
      notificationEventSetting: { findMany: vi.fn().mockResolvedValue([]) },
      $transaction: vi.fn((arg: unknown) =>
        Array.isArray(arg)
          ? Promise.all(arg)
          : (arg as (c: unknown) => unknown)(prisma),
      ),
    };
    return {
      announcement,
      announcementPollVote,
      service: new AnnouncementsService(prisma as unknown as PrismaService),
    };
  }

  describe('list', () => {
    it('reads the scope and unarchived rows only, newest first, with one where for rows and count', async () => {
      const { service, announcement } = build();
      announcement.findMany.mockResolvedValue([base]);
      announcement.count.mockResolvedValue(1);
      const page = await service.list(TL, { page: 2, pageSize: 5 });
      const args = announcement.findMany.mock.calls[0][0];
      expect(args.where).toEqual({
        AND: [announcementScope(TL), { archivedAt: null }],
      });
      expect(args.orderBy).toEqual([{ createdAt: 'desc' }, { id: 'asc' }]);
      expect(args.skip).toBe(5);
      expect(args.take).toBe(5);
      expect(announcement.count).toHaveBeenCalledWith({ where: args.where });
      expect(page).toMatchObject({ total: 1, page: 2, pageSize: 5 });
      expect(page.items[0]).toMatchObject({
        id: base.id,
        poll: null,
        archivedAt: null,
        createdAt: '2026-10-09T12:00:00.000Z',
      });
    });

    it('searches title or body without regard to case', async () => {
      const { service, announcement } = build();
      await service.list(TL, { page: 1, pageSize: 20, q: 'Diwali' });
      const and = announcement.findMany.mock.calls[0][0].where.AND;
      expect(and).toContainEqual({
        OR: [
          { title: { contains: 'Diwali', mode: 'insensitive' } },
          { body: { contains: 'Diwali', mode: 'insensitive' } },
        ],
      });
      expect(and).toHaveLength(3);
    });

    it('returns an empty page past the end and reads no votes', async () => {
      const { service, announcement, announcementPollVote } = build();
      announcement.count.mockResolvedValue(4);
      const page = await service.list(TL, { page: 9, pageSize: 20 });
      expect(page).toEqual({ items: [], total: 4, page: 9, pageSize: 20 });
      expect(announcementPollVote.groupBy).not.toHaveBeenCalled();
    });

    it('does not count votes when no poll is one the caller may see the results of', async () => {
      const { service, announcement, announcementPollVote } = build();
      announcement.findMany.mockResolvedValue([
        { ...poll, pollVotes: [{ optionId: id(20) }] },
        base,
      ]);
      const page = await service.list(RECRUITER, { page: 1, pageSize: 20 });
      expect(announcementPollVote.groupBy).not.toHaveBeenCalled();
      expect(page.items[0].poll).toEqual({
        options: [
          { id: id(20), label: 'Friday', votes: null },
          { id: id(21), label: 'Saturday', votes: null },
        ],
        myVoteOptionId: id(20),
        totalVotes: null,
      });
      expect(page.items[1].poll).toBeNull();
    });

    it('shows zero per option to the author of a poll nobody voted in, and no vote of their own', async () => {
      const { service, announcement, announcementPollVote } = build();
      announcement.findMany.mockResolvedValue([poll]);
      const page = await service.list(TL, { page: 1, pageSize: 20 });
      expect(announcementPollVote.groupBy).toHaveBeenCalledWith({
        by: ['optionId'],
        where: { announcementId: { in: [poll.id] } },
        _count: { _all: true },
      });
      expect(page.items[0].poll).toEqual({
        options: [
          { id: id(20), label: 'Friday', votes: 0 },
          { id: id(21), label: 'Saturday', votes: 0 },
        ],
        myVoteOptionId: null,
        totalVotes: 0,
      });
    });

    it('counts only the polls of the rows the caller may see the results of', async () => {
      const { service, announcement, announcementPollVote } = build();
      const others = {
        ...poll,
        id: id(12),
        createdBy: { id: id(5), name: 'Deepa', role: 'TL' as const },
      };
      announcement.findMany.mockResolvedValue([poll, others]);
      await service.list(TL, { page: 1, pageSize: 20 });
      expect(announcementPollVote.groupBy.mock.calls[0][0].where).toEqual({
        announcementId: { in: [poll.id] },
      });
      announcementPollVote.groupBy.mockClear();
      await service.list(OWNER, { page: 1, pageSize: 20 });
      expect(announcementPollVote.groupBy.mock.calls[0][0].where).toEqual({
        announcementId: { in: [poll.id, others.id] },
      });
    });
  });

  describe('create', () => {
    it('writes no poll options when none are sent, and answers poll null', async () => {
      const { service, announcement } = build();
      const res = await service.create(TL, { title: 'T', body: 'B' });
      expect(announcement.create.mock.calls[0][0].data).toEqual({
        title: 'T',
        body: 'B',
        createdById: TL.id,
      });
      expect(res.poll).toBeNull();
    });

    it('stores no poll for an empty option list', async () => {
      const { service, announcement } = build();
      const res = await service.create(TL, {
        title: 'T',
        body: 'B',
        pollOptions: [],
      });
      expect(announcement.create.mock.calls[0][0].data.pollOptions).toEqual({
        create: [],
      });
      expect(res.poll).toBeNull();
    });

    it('numbers the options from zero in the order given', async () => {
      const { service, announcement } = build();
      await service.create(TL, {
        title: 'T',
        body: 'B',
        pollOptions: ['Friday', 'Saturday'],
      });
      expect(announcement.create.mock.calls[0][0].data.pollOptions).toEqual({
        create: [
          { label: 'Friday', position: 0 },
          { label: 'Saturday', position: 1 },
        ],
      });
    });
  });

  describe('archive', () => {
    it('limits a Manager to their own announcements (404 for another’s) and writes nothing', async () => {
      const { service, announcement } = build();
      announcement.findFirst.mockResolvedValue(null);
      await expect(service.archive(MANAGER, id(10))).rejects.toThrow(
        new NotFoundException('This announcement was not found.'),
      );
      expect(announcement.findFirst.mock.calls[0][0].where).toEqual({
        AND: [
          { id: id(10) },
          { archivedAt: null },
          { createdById: MANAGER.id },
        ],
      });
      expect(announcement.update).not.toHaveBeenCalled();
    });

    it('limits the Owner to their agency and to announcements not yet archived', async () => {
      const { service, announcement } = build();
      announcement.findFirst.mockResolvedValue(null);
      await expect(service.archive(OWNER, id(10))).rejects.toThrow(
        NotFoundException,
      );
      expect(announcement.findFirst.mock.calls[0][0].where).toEqual({
        AND: [{ id: id(10) }, { archivedAt: null }, archivableBy(OWNER)],
      });
      expect(announcement.update).not.toHaveBeenCalled();
    });

    it('sets archivedAt guarded by archivedAt null, and answers the archive time', async () => {
      const { service, announcement } = build();
      announcement.findFirst
        .mockResolvedValueOnce({ id: id(10) })
        .mockResolvedValueOnce({
          ...base,
          archivedAt: new Date('2026-10-10T01:00:00Z'),
        });
      const res = await service.archive(OWNER, id(10));
      const args = announcement.updateMany.mock.calls[0][0];
      expect(args.where).toEqual({ id: id(10), archivedAt: null });
      expect(args.data.archivedAt).toBeInstanceOf(Date);
      expect(announcement.update).not.toHaveBeenCalled();
      expect(res.archivedAt).toBe('2026-10-10T01:00:00.000Z');
    });

    it('answers 404 (not a raw P2025) when a racing archive won between the check and the write', async () => {
      const { service, announcement } = build();
      announcement.findFirst.mockResolvedValueOnce({ id: id(10) });
      announcement.updateMany.mockResolvedValue({ count: 0 });
      await expect(service.archive(OWNER, id(10))).rejects.toThrow(
        new NotFoundException('This announcement was not found.'),
      );
      expect(announcement.findFirst).toHaveBeenCalledTimes(1);
    });
  });

  describe('vote', () => {
    it('is a 404 when the announcement is gone by the second read', async () => {
      const { service, announcement, announcementPollVote } = build();
      announcement.findFirst
        .mockResolvedValueOnce({
          pollOptions: [{ id: id(20) }],
          pollVotes: [],
        })
        .mockResolvedValueOnce(null);
      await expect(
        service.vote(RECRUITER, id(11), { optionId: id(20) }),
      ).rejects.toThrow(
        new NotFoundException('This announcement was not found.'),
      );
      expect(announcementPollVote.create).toHaveBeenCalledTimes(1);
    });

    it('rethrows an error from the vote write that is not a unique violation', async () => {
      const { service, announcement, announcementPollVote } = build();
      announcement.findFirst.mockResolvedValueOnce({
        pollOptions: [{ id: id(20) }],
        pollVotes: [],
      });
      const boom = new Error('db down');
      announcementPollVote.create.mockRejectedValueOnce(boom);
      await expect(
        service.vote(RECRUITER, id(11), { optionId: id(20) }),
      ).rejects.toBe(boom);
    });

    it('checks the poll first in the caller’s scope, then writes the vote for the session user', async () => {
      const { service, announcement, announcementPollVote } = build();
      announcement.findFirst
        .mockResolvedValueOnce({
          pollOptions: poll.pollOptions.map(({ id: oid }) => ({ id: oid })),
          pollVotes: [],
        })
        .mockResolvedValueOnce({ ...poll, pollVotes: [{ optionId: id(21) }] });
      const res = await service.vote(RECRUITER, id(11), { optionId: id(21) });
      expect(announcement.findFirst.mock.calls[0][0].where).toEqual({
        AND: [
          { id: id(11) },
          announcementScope(RECRUITER),
          { archivedAt: null },
        ],
      });
      expect(announcementPollVote.create).toHaveBeenCalledWith({
        data: {
          announcementId: id(11),
          optionId: id(21),
          userId: RECRUITER.id,
        },
        select: { id: true },
      });
      expect(res.poll?.myVoteOptionId).toBe(id(21));
    });
  });
});
