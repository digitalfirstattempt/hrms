import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { isOwner } from '@fa/shared';
import type { SessionUser } from '../auth/dto/session-user.response.js';
import { meetingScope, peopleScope } from '../common/data-scope.js';
import { pageArgs } from '../common/pagination.query.js';
import { PERSON_SELECT } from '../common/person-summary.response.js';
import type { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import {
  MAX_ATTENDEES,
  type CreateMeetingDto,
} from './dto/create-meeting.dto.js';
import type { ListMeetingsQuery } from './dto/list-meetings.query.js';
import type { MeetingPage, MeetingResponse } from './dto/meeting.response.js';
import type { UpdateMeetingDto } from './dto/update-meeting.dto.js';

type Caller = Pick<SessionUser, 'id' | 'name' | 'role'>;

const MEETING_SELECT = {
  id: true,
  title: true,
  startsAt: true,
  endsAt: true,
  location: true,
  notes: true,
  organizer: { select: PERSON_SELECT },
  attendees: {
    select: { user: { select: PERSON_SELECT } },
    orderBy: { user: { name: 'asc' } },
    take: MAX_ATTENDEES,
  },
  archivedAt: true,
} satisfies Prisma.MeetingSelect;

type MeetingRow = Prisma.MeetingGetPayload<{ select: typeof MEETING_SELECT }>;

const KOLKATA_TIME = new Intl.DateTimeFormat('en-IN', {
  timeZone: 'Asia/Kolkata',
  day: 'numeric',
  month: 'short',
  hour: 'numeric',
  minute: '2-digit',
});

/** The notification sentence for a new attendee, with the start time in Asia/Kolkata. */
export function invitedMessage(by: string, title: string, startsAt: Date) {
  return `${by} invited you to ${title} on ${KOLKATA_TIME.format(startsAt)}`;
}

/** Attendee ids without the organiser, or a 400 when nobody else is left. */
export function otherAttendees(
  attendeeIds: readonly string[],
  organizerId: string,
): string[] {
  const ids = [...new Set(attendeeIds)].filter((id) => id !== organizerId);
  if (ids.length === 0) {
    throw new BadRequestException(
      'Invite at least one person other than yourself.',
    );
  }
  return ids;
}

function assertEndsAfterStart(startsAt: Date, endsAt: Date) {
  if (endsAt <= startsAt) {
    throw new BadRequestException('The meeting must end after it starts.');
  }
}

function toResponse(row: MeetingRow): MeetingResponse {
  return {
    ...row,
    startsAt: row.startsAt.toISOString(),
    endsAt: row.endsAt.toISOString(),
    attendees: row.attendees.map((a) => a.user),
    archivedAt: row.archivedAt?.toISOString() ?? null,
  };
}

/**
 * Team meetings (T-403, D-019). Visibility is `meetingScope`; attendees must be in the organiser's
 * `peopleScope`. Each newly invited person gets an in-app notification in the same transaction,
 * except the caller: nobody is notified of their own action (T-030).
 * Only the organiser (or the Owner) changes or cancels a meeting.
 */
@Injectable()
export class MeetingsService {
  constructor(private readonly prisma: PrismaService) {}

  async list(caller: Caller, query: ListMeetingsQuery): Promise<MeetingPage> {
    const now = new Date();
    const filters: Prisma.MeetingWhereInput[] = [
      meetingScope(caller),
      { archivedAt: null },
      query.when === 'PAST'
        ? { endsAt: { lt: now } }
        : { endsAt: { gte: now } },
    ];
    if (query.q) {
      filters.push({ title: { contains: query.q, mode: 'insensitive' } });
    }
    const where: Prisma.MeetingWhereInput = { AND: filters };
    const sort = query.when === 'PAST' ? 'desc' : 'asc';
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.meeting.findMany({
        where,
        select: MEETING_SELECT,
        orderBy: [{ startsAt: sort }, { id: 'asc' }],
        ...pageArgs(query),
      }),
      this.prisma.meeting.count({ where }),
    ]);
    return {
      items: rows.map(toResponse),
      total,
      page: query.page,
      pageSize: query.pageSize,
    };
  }

  async create(
    caller: Caller,
    dto: CreateMeetingDto,
  ): Promise<MeetingResponse> {
    const startsAt = new Date(dto.startsAt);
    const endsAt = new Date(dto.endsAt);
    assertEndsAfterStart(startsAt, endsAt);
    const attendeeIds = otherAttendees(dto.attendeeIds, caller.id);
    await this.assertInvitable(caller, attendeeIds);
    return this.prisma.$transaction(async (tx) => {
      const row = await tx.meeting.create({
        data: {
          title: dto.title,
          startsAt,
          endsAt,
          location: dto.location ?? null,
          notes: dto.notes ?? null,
          organizerId: caller.id,
          attendees: {
            createMany: { data: attendeeIds.map((userId) => ({ userId })) },
          },
        },
        select: MEETING_SELECT,
      });
      await this.notifyInvited(tx, caller, row, attendeeIds);
      return toResponse(row);
    });
  }

  async update(
    caller: Caller,
    id: string,
    dto: UpdateMeetingDto,
  ): Promise<MeetingResponse> {
    const meeting = await this.ownMeeting(caller, id);
    const startsAt = dto.startsAt ? new Date(dto.startsAt) : meeting.startsAt;
    const endsAt = dto.endsAt ? new Date(dto.endsAt) : meeting.endsAt;
    assertEndsAfterStart(startsAt, endsAt);

    const current = meeting.attendees.map((a) => a.userId);
    let added: string[] = [];
    let removed: string[] = [];
    if (dto.attendeeIds) {
      const next = otherAttendees(dto.attendeeIds, meeting.organizerId);
      added = next.filter((userId) => !current.includes(userId));
      removed = current.filter((userId) => !next.includes(userId));
      await this.assertInvitable(caller, added);
    }

    return this.prisma.$transaction(async (tx) => {
      if (removed.length > 0) {
        await tx.meetingAttendee.deleteMany({
          where: { meetingId: id, userId: { in: removed } },
        });
      }
      const row = await tx.meeting.update({
        where: { id },
        data: {
          title: dto.title,
          startsAt: dto.startsAt ? startsAt : undefined,
          endsAt: dto.endsAt ? endsAt : undefined,
          location: dto.location,
          notes: dto.notes,
          attendees: added.length
            ? { createMany: { data: added.map((userId) => ({ userId })) } }
            : undefined,
        },
        select: MEETING_SELECT,
      });
      await this.notifyInvited(tx, caller, row, added);
      return toResponse(row);
    });
  }

  /** Cancels a meeting: archives it, so it leaves every list. */
  async archive(caller: Caller, id: string): Promise<MeetingResponse> {
    await this.ownMeeting(caller, id);
    const row = await this.prisma.meeting.update({
      where: { id },
      data: { archivedAt: new Date() },
      select: MEETING_SELECT,
    });
    return toResponse(row);
  }

  /** An active meeting the caller can see (else 404) and organises (else 403; the Owner always may). */
  private async ownMeeting(caller: Caller, id: string) {
    const meeting = await this.prisma.meeting.findFirst({
      where: { AND: [{ id }, { archivedAt: null }, meetingScope(caller)] },
      select: {
        id: true,
        organizerId: true,
        startsAt: true,
        endsAt: true,
        attendees: { select: { userId: true } },
      },
    });
    if (!meeting) throw new NotFoundException('This meeting was not found.');
    if (!isOwner(caller.role) && meeting.organizerId !== caller.id) {
      throw new ForbiddenException(
        'Only the person who set up this meeting can change it.',
      );
    }
    return meeting;
  }

  /** 400 unless every person is active and in the caller's `peopleScope`. */
  private async assertInvitable(caller: Caller, userIds: readonly string[]) {
    if (userIds.length === 0) return;
    const found = await this.prisma.user.count({
      where: {
        AND: [
          { id: { in: [...userIds] } },
          { archivedAt: null },
          peopleScope(caller),
        ],
      },
    });
    if (found !== userIds.length) {
      throw new BadRequestException('You can invite only people in your team.');
    }
  }

  private async notifyInvited(
    tx: Prisma.TransactionClient,
    caller: Caller,
    meeting: MeetingRow,
    userIds: readonly string[],
  ) {
    const recipients = userIds.filter((userId) => userId !== caller.id);
    if (recipients.length === 0) return;
    const message = invitedMessage(
      caller.name,
      meeting.title,
      meeting.startsAt,
    );
    await tx.notification.createMany({
      data: recipients.map((userId) => ({
        userId,
        kind: 'MEETING_INVITED' as const,
        message,
        meetingId: meeting.id,
      })),
    });
  }
}
