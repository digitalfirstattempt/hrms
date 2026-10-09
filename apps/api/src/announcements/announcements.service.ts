import { Injectable, NotFoundException } from '@nestjs/common';
import type { SessionUser } from '../auth/dto/session-user.response.js';
import { announcementScope } from '../common/data-scope.js';
import { pageArgs } from '../common/pagination.query.js';
import type { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type {
  AnnouncementPage,
  AnnouncementResponse,
} from './dto/announcement.response.js';
import type { CreateAnnouncementDto } from './dto/create-announcement.dto.js';
import type { ListAnnouncementsQuery } from './dto/list-announcements.query.js';

type Caller = Pick<SessionUser, 'id' | 'role'>;

/** The fields of `AnnouncementResponse`. */
const ANNOUNCEMENT_SELECT = {
  id: true,
  title: true,
  body: true,
  createdBy: { select: { id: true, name: true, role: true } },
  createdAt: true,
  archivedAt: true,
} satisfies Prisma.AnnouncementSelect;

type AnnouncementRow = Prisma.AnnouncementGetPayload<{
  select: typeof ANNOUNCEMENT_SELECT;
}>;

function toResponse(row: AnnouncementRow): AnnouncementResponse {
  return {
    ...row,
    createdAt: row.createdAt.toISOString(),
    archivedAt: row.archivedAt?.toISOString() ?? null,
  };
}

/**
 * Who may archive an announcement: its author, or the Owner for any. Not a read scope, so it
 * lives here rather than in `data-scope.ts`.
 */
export function archivableBy(user: Caller): Prisma.AnnouncementWhereInput {
  return user.role === 'BOSS' ? {} : { createdById: user.id };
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
        select: ANNOUNCEMENT_SELECT,
        orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
        ...pageArgs(query),
      }),
      this.prisma.announcement.count({ where }),
    ]);
    return {
      items: rows.map(toResponse),
      total,
      page: query.page,
      pageSize: query.pageSize,
    };
  }

  /** Posts an announcement by the caller. Its audience follows the caller's place (D-018). */
  async create(
    user: Caller,
    dto: CreateAnnouncementDto,
  ): Promise<AnnouncementResponse> {
    const row = await this.prisma.announcement.create({
      data: { title: dto.title, body: dto.body, createdById: user.id },
      select: ANNOUNCEMENT_SELECT,
    });
    return toResponse(row);
  }

  /** Hides an announcement from every list (never deletes). Someone else's is a 404. */
  async archive(user: Caller, id: string): Promise<AnnouncementResponse> {
    const found = await this.prisma.announcement.findFirst({
      where: { AND: [{ id }, { archivedAt: null }, archivableBy(user)] },
      select: { id: true },
    });
    if (!found) {
      throw new NotFoundException('This announcement was not found.');
    }
    const row = await this.prisma.announcement.update({
      // `archivedAt: null` again, so an archive racing this one keeps the first time.
      where: { id, archivedAt: null },
      data: { archivedAt: new Date() },
      select: ANNOUNCEMENT_SELECT,
    });
    return toResponse(row);
  }
}
