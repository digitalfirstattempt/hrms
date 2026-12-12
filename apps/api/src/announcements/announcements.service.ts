import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { isOwner } from '@fa/shared';
import type { SessionUser } from '../auth/dto/session-user.response.js';
import { createNotifications } from '../common/create-notifications.js';
import { inAgency } from '../common/agency.js';
import { announcementScope, reportingAudience } from '../common/data-scope.js';
import { audienceIds } from '../common/notification-audience.js';
import { pageArgs } from '../common/pagination.query.js';
import { isUniqueViolation } from '../common/prisma-errors.js';
import type { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type {
  AnnouncementPage,
  AnnouncementPoll,
  AnnouncementResponse,
} from './dto/announcement.response.js';
import type { CreateAnnouncementDto } from './dto/create-announcement.dto.js';
import type { ListAnnouncementsQuery } from './dto/list-announcements.query.js';
import type { VoteAnnouncementDto } from './dto/vote-announcement.dto.js';

type Caller = Pick<SessionUser, 'id' | 'role' | 'agencyId'>;
type Author = Caller & Pick<SessionUser, 'name'>;

const NOT_FOUND = 'This announcement was not found.';
const ALREADY_VOTED = 'You have already voted in this poll.';

/** The fields of `AnnouncementResponse`; the poll part carries only the caller's own vote. */
function announcementSelect(user: Caller) {
  return {
    id: true,
    title: true,
    body: true,
    createdBy: { select: { id: true, name: true, role: true } },
    createdAt: true,
    archivedAt: true,
    pollOptions: {
      select: { id: true, label: true },
      orderBy: { position: 'asc' },
    },
    pollVotes: { where: { userId: user.id }, select: { optionId: true } },
  } satisfies Prisma.AnnouncementSelect;
}

type AnnouncementRow = Prisma.AnnouncementGetPayload<{
  select: ReturnType<typeof announcementSelect>;
}>;

/** Votes per option id, for the polls whose results the caller may see. */
type VoteCounts = Map<string, number>;

/**
 * Who may archive an announcement: its author, or the Owner for any in their own agency (T-1632). Not a read scope, so it
 * lives here rather than in `data-scope.ts`.
 */
export function archivableBy(user: Caller): Prisma.AnnouncementWhereInput {
  return isOwner(user.role)
    ? { createdBy: inAgency(user) }
    : { createdById: user.id };
}

/** Poll results (vote counts) are for the author and the Owner only (D-026). */
export function seesPollResults(user: Caller, authorId: string): boolean {
  return isOwner(user.role) || authorId === user.id;
}

function toPoll(
  row: AnnouncementRow,
  counts: VoteCounts | null,
): AnnouncementPoll | null {
  if (row.pollOptions.length === 0) return null;
  const options = row.pollOptions.map((option) => ({
    ...option,
    votes: counts ? (counts.get(option.id) ?? 0) : null,
  }));
  return {
    options,
    myVoteOptionId: row.pollVotes[0]?.optionId ?? null,
    totalVotes: counts
      ? options.reduce((sum, option) => sum + (option.votes ?? 0), 0)
      : null,
  };
}

function toResponse(
  user: Caller,
  row: AnnouncementRow,
  counts: VoteCounts,
): AnnouncementResponse {
  return {
    id: row.id,
    title: row.title,
    body: row.body,
    createdBy: row.createdBy,
    poll: toPoll(row, seesPollResults(user, row.createdBy.id) ? counts : null),
    createdAt: row.createdAt.toISOString(),
    archivedAt: row.archivedAt?.toISOString() ?? null,
  };
}

@Injectable()
export class AnnouncementsService {
  constructor(private readonly prisma: PrismaService) {}

  /** Announcements the caller can read (`announcementScope`), newest first. */
  async list(
    user: Caller,
    query: ListAnnouncementsQuery,
  ): Promise<AnnouncementPage> {
    const filters: Prisma.AnnouncementWhereInput[] = [
      announcementScope(user),
      { archivedAt: null },
    ];
    if (query.q) {
      const contains = { contains: query.q, mode: 'insensitive' } as const;
      filters.push({ OR: [{ title: contains }, { body: contains }] });
    }
    const where: Prisma.AnnouncementWhereInput = { AND: filters };
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.announcement.findMany({
        where,
        select: announcementSelect(user),
        orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
        ...pageArgs(query),
      }),
      this.prisma.announcement.count({ where }),
    ]);
    const counts = await this.voteCounts(user, rows);
    return {
      items: rows.map((row) => toResponse(user, row, counts)),
      total,
      page: query.page,
      pageSize: query.pageSize,
    };
  }

  /**
   * Posts an announcement by the caller, with a poll when it has options. Its audience follows
   * the caller's place (D-018).
   */
  async create(
    user: Author,
    dto: CreateAnnouncementDto,
  ): Promise<AnnouncementResponse> {
    const data: Prisma.AnnouncementUncheckedCreateInput = {
      title: dto.title,
      body: dto.body,
      createdById: user.id,
    };
    if (dto.pollOptions) {
      data.pollOptions = {
        create: dto.pollOptions.map((label, position) => ({ label, position })),
      };
    }
    const row = await this.prisma.$transaction(async (tx) => {
      const created = await tx.announcement.create({
        data,
        select: announcementSelect(user),
      });
      const recipients = await audienceIds(tx, user, reportingAudience(user));
      await createNotifications(
        tx,
        recipients.map((userId) => ({
          userId,
          kind: 'ANNOUNCEMENT_POSTED' as const,
          message: `${user.name} posted an announcement: ${dto.title}`,
        })),
      );
      return created;
    });
    return toResponse(user, row, new Map());
  }

  /**
   * Records the caller's vote in an announcement's poll. One vote per person, final: a second is a
   * 409, also when two arrive at once (the unique index on announcement and user decides).
   */
  async vote(
    user: Caller,
    id: string,
    dto: VoteAnnouncementDto,
  ): Promise<AnnouncementResponse> {
    const found = await this.prisma.announcement.findFirst({
      where: { AND: [{ id }, announcementScope(user), { archivedAt: null }] },
      select: {
        pollOptions: { select: { id: true } },
        pollVotes: { where: { userId: user.id }, select: { id: true } },
      },
    });
    if (!found) throw new NotFoundException(NOT_FOUND);
    if (found.pollOptions.length === 0) {
      throw new BadRequestException('This announcement has no poll.');
    }
    if (!found.pollOptions.some((option) => option.id === dto.optionId)) {
      throw new BadRequestException("Choose one of the poll's options.");
    }
    if (found.pollVotes.length > 0) throw new ConflictException(ALREADY_VOTED);
    try {
      await this.prisma.announcementPollVote.create({
        data: { announcementId: id, optionId: dto.optionId, userId: user.id },
        select: { id: true },
      });
    } catch (error) {
      if (isUniqueViolation(error)) throw new ConflictException(ALREADY_VOTED);
      throw error;
    }
    const row = await this.prisma.announcement.findFirst({
      where: { AND: [{ id }, announcementScope(user)] },
      select: announcementSelect(user),
    });
    if (!row) throw new NotFoundException(NOT_FOUND);
    return toResponse(user, row, await this.voteCounts(user, [row]));
  }

  /** Hides an announcement from every list (never deletes). Someone else's is a 404. */
  async archive(user: Caller, id: string): Promise<AnnouncementResponse> {
    const found = await this.prisma.announcement.findFirst({
      where: { AND: [{ id }, { archivedAt: null }, archivableBy(user)] },
      select: { id: true },
    });
    if (!found) {
      throw new NotFoundException(NOT_FOUND);
    }
    // `archivedAt: null` again, so an archive racing this one keeps the first time; the loser
    // matches no row and gets the same 404 as the pre-check.
    const { count } = await this.prisma.announcement.updateMany({
      where: { id, archivedAt: null },
      data: { archivedAt: new Date() },
    });
    if (count === 0) throw new NotFoundException(NOT_FOUND);
    const row = await this.prisma.announcement.findFirst({
      where: { id },
      select: announcementSelect(user),
    });
    if (!row) throw new NotFoundException(NOT_FOUND);
    return toResponse(user, row, await this.voteCounts(user, [row]));
  }

  /**
   * Counts votes only for the polls whose results the caller may see (`seesPollResults`), so other
   * readers' counts are never read.
   */
  private async voteCounts(
    user: Caller,
    rows: AnnouncementRow[],
  ): Promise<VoteCounts> {
    const ids = rows
      .filter(
        (row) =>
          row.pollOptions.length > 0 && seesPollResults(user, row.createdBy.id),
      )
      .map((row) => row.id);
    if (ids.length === 0) return new Map();
    const groups = await this.prisma.announcementPollVote.groupBy({
      by: ['optionId'],
      where: { announcementId: { in: ids } },
      _count: { _all: true },
    });
    return new Map(groups.map((group) => [group.optionId, group._count._all]));
  }
}
