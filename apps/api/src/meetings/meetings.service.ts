import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { isOwner } from '@fa/shared';
import type { SessionUser } from '../auth/dto/session-user.response.js';
import { meetingScope, peopleScope } from '../common/data-scope.js';
import { isUniqueViolation } from '../common/prisma-errors.js';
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
import { createNotifications } from '../common/create-notifications.js';

type Caller = Pick<SessionUser, 'id' | 'name' | 'role' | 'agencyId'>;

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

/** A meeting's start as a notice reads it: day, month and time in Asia/Kolkata. */
export function meetingTimeLabel(startsAt: Date): string {
  return KOLKATA_TIME.format(startsAt);
}

/** The notification sentence for a new attendee, with the start time in Asia/Kolkata. */
export function invitedMessage(by: string, title: string, startsAt: Date) {
  return `${by} invited you to ${title} on ${KOLKATA_TIME.format(startsAt)}`;
}

/** The notification sentence when a meeting's time moves, with the new start time in Asia/Kolkata. */
export function rescheduledMessage(by: string, title: string, startsAt: Date) {
  return `${by} moved ${title} to ${KOLKATA_TIME.format(startsAt)}`;
}

/** The notification sentence for someone taken off a meeting, with the start time in Asia/Kolkata. */
export function removedMessage(by: string, title: string, startsAt: Date) {
  return `${by} removed you from ${title} on ${KOLKATA_TIME.format(startsAt)}`;
}

/** The notification sentence when a meeting is cancelled, with the start time it had in Asia/Kolkata. */
export function cancelledMessage(by: string, title: string, startsAt: Date) {
  return `${by} cancelled ${title} on ${KOLKATA_TIME.format(startsAt)}`;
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
 * `peopleScope`. Each newly invited person gets an in-app notification in the same transaction;
 * so do the people who stay on a meeting whose time moves, and every attendee of one that is
 * cancelled (T-411), plus the organiser when someone else (the Owner) moves or cancels it (T-425).
 * The caller is never notified of their own action (T-030).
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

    const timeMoved =
      startsAt.getTime() !== meeting.startsAt.getTime() ||
      endsAt.getTime() !== meeting.endsAt.getTime();
    const current = meeting.attendees.map((a) => a.userId);
    let added: string[] = [];
    let removed: string[] = [];
    let staying = current;
    if (dto.attendeeIds) {
      const next = otherAttendees(dto.attendeeIds, meeting.organizerId);
      added = next.filter((userId) => !current.includes(userId));
      removed = current.filter((userId) => !next.includes(userId));
      staying = current.filter((userId) => next.includes(userId));
      await this.assertInvitable(caller, added);
    }

    try {
      return await this.updateInTransaction(caller, meeting, {
        id,
        dto,
        startsAt,
        endsAt,
        timeMoved,
        added,
        removed,
        staying,
      });
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw new ConflictException(
          'Someone changed this meeting at the same time. Reload it and try again.',
        );
      }
      throw error;
    }
  }

  private updateInTransaction(
    caller: Caller,
    meeting: { organizerId: string },
    change: {
      id: string;
      dto: UpdateMeetingDto;
      startsAt: Date;
      endsAt: Date;
      timeMoved: boolean;
      added: string[];
      removed: string[];
      staying: string[];
    },
  ): Promise<MeetingResponse> {
    const { id, dto, startsAt, endsAt, timeMoved, added, removed, staying } =
      change;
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
      await this.notify(
        tx,
        caller,
        row.id,
        removed,
        'MEETING_CANCELLED',
        removedMessage(caller.name, row.title, row.startsAt),
      );
      if (timeMoved) {
        await this.notify(
          tx,
          caller,
          row.id,
          [...staying, meeting.organizerId],
          'MEETING_RESCHEDULED',
          rescheduledMessage(caller.name, row.title, row.startsAt),
        );
      }
      return toResponse(row);
    });
  }

  /** Cancels a meeting: archives it, so it leaves every list, and tells its attendees and organiser. */
  async archive(caller: Caller, id: string): Promise<MeetingResponse> {
    const meeting = await this.ownMeeting(caller, id);
    return this.prisma.$transaction(async (tx) => {
      const { count } = await tx.meeting.updateMany({
        where: { id, archivedAt: null },
        data: { archivedAt: new Date() },
      });
      if (count === 0) {
        throw new NotFoundException('This meeting was not found.');
      }
      const row = await tx.meeting.findUniqueOrThrow({
        where: { id },
        select: MEETING_SELECT,
      });
      await this.notify(
        tx,
        caller,
        id,
        [...meeting.attendees.map((a) => a.userId), meeting.organizerId],
        'MEETING_CANCELLED',
        cancelledMessage(caller.name, meeting.title, meeting.startsAt),
      );
      return toResponse(row);
    });
  }

  /** An active meeting the caller can see (else 404) and organises (else 403; the Owner always may). */
  private async ownMeeting(caller: Caller, id: string) {
    const meeting = await this.prisma.meeting.findFirst({
      where: { AND: [{ id }, { archivedAt: null }, meetingScope(caller)] },
      select: {
        id: true,
        title: true,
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
    await this.notify(
      tx,
      caller,
      meeting.id,
      userIds,
      'MEETING_INVITED',
      invitedMessage(caller.name, meeting.title, meeting.startsAt),
    );
  }

  /** One notification per person, never for the caller (T-030), in the caller's transaction. */
  private async notify(
    tx: Prisma.TransactionClient,
    caller: Caller,
    meetingId: string,
    userIds: readonly string[],
    kind: 'MEETING_INVITED' | 'MEETING_RESCHEDULED' | 'MEETING_CANCELLED',
    message: string,
  ) {
    const recipients = userIds.filter((userId) => userId !== caller.id);
    if (recipients.length === 0) return;
    await createNotifications(
      tx,
      recipients.map((userId) => ({ userId, kind, message, meetingId })),
    );
  }
}
