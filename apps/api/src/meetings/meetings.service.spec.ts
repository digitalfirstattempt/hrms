import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '../generated/prisma/client.js';
import type { Role } from '@fa/shared';
import type { PrismaService } from '../prisma/prisma.service.js';
import {
  cancelledMessage,
  invitedMessage,
  MeetingsService,
  otherAttendees,
  removedMessage,
  rescheduledMessage,
} from './meetings.service.js';

const ME = '6f1c2a4e-0b7d-4c1e-9a55-2d3f4b5c6d7e';
const A = '0b2e5f1a-3c4d-4e6f-8a9b-1c2d3e4f5a6b';
const B = '1c3f6a2b-4d5e-4f70-9bac-2d3e4f5a6b7c';
const C = '2d4a7b3c-5e6f-4a81-8bcd-3e4f5a6b7c8d';
const MEETING = '3e5b8c4d-6f70-4b92-9cde-4f5a6b7c8d9e';

describe('otherAttendees', () => {
  it('drops the organiser and duplicates', () => {
    expect(otherAttendees([A, ME, B, A], ME)).toEqual([A, B]);
  });

  it('needs someone other than the organiser', () => {
    expect(() => otherAttendees([ME], ME)).toThrow(
      new BadRequestException(
        'Invite at least one person other than yourself.',
      ),
    );
  });
});

describe('invitedMessage', () => {
  it('shows the start in Asia/Kolkata time', () => {
    // 04:30 UTC is 10:00 in India.
    expect(
      invitedMessage(
        'Deepa',
        'Weekly review',
        new Date('2026-10-09T04:30:00Z'),
      ),
    ).toBe('Deepa invited you to Weekly review on 9 Oct, 10:00 am');
  });
});

describe('rescheduledMessage and cancelledMessage', () => {
  // 04:30 UTC is 10:00 in India.
  const startsAt = new Date('2026-10-09T04:30:00Z');

  it('names the new start in Asia/Kolkata time', () => {
    expect(rescheduledMessage('Deepa', 'Weekly review', startsAt)).toBe(
      'Deepa moved Weekly review to 9 Oct, 10:00 am',
    );
  });

  it('names the start the meeting had', () => {
    expect(cancelledMessage('Deepa', 'Weekly review', startsAt)).toBe(
      'Deepa cancelled Weekly review on 9 Oct, 10:00 am',
    );
  });
});

describe('MeetingsService', () => {
  const NOW = new Date('2026-10-09T04:30:00Z');
  const START = '2026-10-10T04:30:00.000Z';
  const END = '2026-10-10T05:30:00.000Z';
  const as = (role: Role) => ({
    agencyId: '00000000-0000-4000-8000-000000000001',
    id: ME,
    name: 'Deepa',
    role,
  });
  const person = (id: string) => ({ id, name: 'Deepa', role: 'RECRUITER' });
  const row = (attendees: string[] = [A]) => ({
    id: MEETING,
    title: 'Weekly review',
    startsAt: new Date(START),
    endsAt: new Date(END),
    location: null,
    notes: null,
    organizer: person(ME),
    attendees: attendees.map((userId) => ({ user: person(userId) })),
    archivedAt: null,
  });
  /** `meetingScope` for a Recruiter: meetings they attend or organise. */
  const recruiterScope = {
    OR: [{ attendees: { some: { userId: ME } } }, { organizer: { id: ME } }],
  };

  let prisma: {
    meeting: Record<
      'findMany' | 'count' | 'findFirst' | 'update',
      ReturnType<typeof vi.fn>
    >;
    user: { count: ReturnType<typeof vi.fn> };
    $transaction: ReturnType<typeof vi.fn>;
  };
  let tx: {
    meeting: Record<
      'create' | 'update' | 'updateMany' | 'findUniqueOrThrow',
      ReturnType<typeof vi.fn>
    >;
    meetingAttendee: { deleteMany: ReturnType<typeof vi.fn> };
    notification: { createMany: ReturnType<typeof vi.fn> };
    platformNotificationEvent: { findMany: ReturnType<typeof vi.fn> };
    notificationEventSetting: { findMany: ReturnType<typeof vi.fn> };
    user: { findMany: ReturnType<typeof vi.fn> };
  };
  let service: MeetingsService;

  /** `ownMeeting` finds this meeting, organised by `organizerId`. */
  const existing = (organizerId = ME, attendees: string[] = [A]) => {
    prisma.meeting.findFirst.mockResolvedValueOnce({
      id: MEETING,
      title: 'Weekly review',
      organizerId,
      startsAt: new Date(START),
      endsAt: new Date(END),
      attendees: attendees.map((userId) => ({ userId })),
    });
  };

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    tx = {
      meeting: {
        create: vi.fn().mockResolvedValue(row()),
        update: vi.fn().mockResolvedValue(row()),
        updateMany: vi.fn().mockResolvedValue({ count: 1 }),
        findUniqueOrThrow: vi.fn().mockResolvedValue(row()),
      },
      meetingAttendee: { deleteMany: vi.fn() },
      notification: { createMany: vi.fn().mockResolvedValue({ count: 1 }) },
      platformNotificationEvent: { findMany: vi.fn().mockResolvedValue([]) },
      notificationEventSetting: { findMany: vi.fn().mockResolvedValue([]) },
      user: { findMany: vi.fn().mockResolvedValue([]) },
    };
    prisma = {
      meeting: {
        findMany: vi.fn().mockResolvedValue([row()]),
        count: vi.fn().mockResolvedValue(1),
        findFirst: vi.fn(),
        update: vi.fn().mockResolvedValue(row()),
      },
      user: { count: vi.fn() },
      $transaction: vi.fn((arg: unknown) =>
        Array.isArray(arg)
          ? Promise.all(arg)
          : (arg as (client: typeof tx) => Promise<unknown>)(tx),
      ),
    };
    service = new MeetingsService(prisma as unknown as PrismaService);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  describe('list', () => {
    it('pages upcoming meetings in scope, soonest first', async () => {
      const page = await service.list(as('RECRUITER'), {
        when: 'UPCOMING',
        page: 3,
        pageSize: 5,
      });
      const where = {
        AND: [recruiterScope, { archivedAt: null }, { endsAt: { gte: NOW } }],
      };
      expect(prisma.meeting.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where,
          orderBy: [{ startsAt: 'asc' }, { id: 'asc' }],
          skip: 10,
          take: 5,
        }),
      );
      expect(prisma.meeting.count).toHaveBeenCalledWith({ where });
      expect(page).toEqual({
        items: [
          {
            ...row(),
            startsAt: START,
            endsAt: END,
            attendees: [person(A)],
            archivedAt: null,
          },
        ],
        total: 1,
        page: 3,
        pageSize: 5,
      });
    });

    it('past meetings are newest first and search the title', async () => {
      await service.list(as('BOSS'), {
        when: 'PAST',
        q: 'review',
        page: 1,
        pageSize: 20,
      });
      expect(prisma.meeting.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            AND: [
              {
                organizer: { agencyId: '00000000-0000-4000-8000-000000000001' },
              },
              { archivedAt: null },
              { endsAt: { lt: NOW } },
              { title: { contains: 'review', mode: 'insensitive' } },
            ],
          },
          orderBy: [{ startsAt: 'desc' }, { id: 'asc' }],
        }),
      );
    });

    it('Accounts sees no meetings', async () => {
      await service.list(as('ACCOUNTS'), {
        when: 'UPCOMING',
        page: 1,
        pageSize: 20,
      });
      expect(prisma.meeting.count).toHaveBeenCalledWith({
        where: {
          AND: [
            { id: { in: [] } },
            { archivedAt: null },
            { endsAt: { gte: NOW } },
          ],
        },
      });
    });
  });

  describe('create', () => {
    const dto = {
      title: 'Weekly review',
      startsAt: START,
      endsAt: END,
      attendeeIds: [A, ME, A],
    };

    it('must end after it starts', async () => {
      await expect(
        service.create(as('TL'), { ...dto, endsAt: START }),
      ).rejects.toThrow(
        new BadRequestException('The meeting must end after it starts.'),
      );
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });

    it("may invite only active people in the organiser's scope", async () => {
      prisma.user.count.mockResolvedValueOnce(0);
      await expect(service.create(as('TL'), dto)).rejects.toThrow(
        new BadRequestException('You can invite only people in your team.'),
      );
      expect(prisma.user.count).toHaveBeenCalledWith({
        where: {
          AND: [
            { id: { in: [A] } },
            { archivedAt: null },
            { OR: [{ id: ME }, { reportsToId: ME }] },
          ],
        },
      });
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });

    it('creates it for the caller and notifies each invitee in the same transaction', async () => {
      prisma.user.count.mockResolvedValueOnce(1);
      const res = await service.create(as('TL'), {
        ...dto,
        location: 'Room 1',
      });
      expect(tx.meeting.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: {
            title: 'Weekly review',
            startsAt: new Date(START),
            endsAt: new Date(END),
            location: 'Room 1',
            notes: null,
            organizerId: ME,
            attendees: { createMany: { data: [{ userId: A }] } },
          },
        }),
      );
      expect(tx.notification.createMany).toHaveBeenCalledWith({
        data: [
          {
            userId: A,
            kind: 'MEETING_INVITED',
            message: invitedMessage('Deepa', 'Weekly review', new Date(START)),
            meetingId: MEETING,
          },
        ],
      });
      expect(res.attendees).toEqual([person(A)]);
    });
  });

  describe('update', () => {
    it('tells people taken off the meeting that they were removed', async () => {
      existing(ME, [A, B]);
      await service.update(as('TL'), MEETING, { attendeeIds: [A] });
      expect(tx.meetingAttendee.deleteMany).toHaveBeenCalledWith({
        where: { meetingId: MEETING, userId: { in: [B] } },
      });
      expect(tx.notification.createMany).toHaveBeenCalledWith({
        data: [
          {
            userId: B,
            kind: 'MEETING_CANCELLED',
            message: removedMessage('Deepa', 'Weekly review', new Date(START)),
            meetingId: MEETING,
          },
        ],
      });
    });

    it('a concurrent add of the same attendee is a plain 409', async () => {
      existing(ME, [A]);
      prisma.user.count.mockResolvedValueOnce(1);
      tx.meeting.update.mockRejectedValueOnce(
        new Prisma.PrismaClientKnownRequestError('Unique constraint failed', {
          code: 'P2002',
          clientVersion: 'test',
        }),
      );
      await expect(
        service.update(as('TL'), MEETING, { attendeeIds: [A, B] }),
      ).rejects.toThrow(
        new ConflictException(
          'Someone changed this meeting at the same time. Reload it and try again.',
        ),
      );
    });

    it('rethrows errors that are not unique violations', async () => {
      existing();
      tx.meeting.update.mockRejectedValueOnce(new Error('boom'));
      await expect(
        service.update(as('TL'), MEETING, { title: 'Deepa sync' }),
      ).rejects.toThrow('boom');
    });

    it('a meeting outside the scope is a 404', async () => {
      prisma.meeting.findFirst.mockResolvedValueOnce(null);
      await expect(
        service.update(as('RECRUITER'), MEETING, { title: 'Deepa sync' }),
      ).rejects.toThrow(new NotFoundException('This meeting was not found.'));
      expect(prisma.meeting.findFirst).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            AND: [{ id: MEETING }, { archivedAt: null }, recruiterScope],
          },
        }),
      );
    });

    it('only the organiser may change it', async () => {
      existing(A);
      await expect(
        service.update(as('MANAGER'), MEETING, { title: 'Deepa sync' }),
      ).rejects.toThrow(
        new ForbiddenException(
          'Only the person who set up this meeting can change it.',
        ),
      );
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });

    it("the Owner may change anyone's meeting", async () => {
      existing(A, [B]);
      await service.update(as('BOSS'), MEETING, { title: 'Deepa sync' });
      expect(tx.meeting.update).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: MEETING },
          data: expect.objectContaining({ title: 'Deepa sync' }) as unknown,
        }),
      );
    });

    it('a new end must still be after the kept start', async () => {
      existing();
      await expect(
        service.update(as('TL'), MEETING, {
          endsAt: '2026-10-10T04:00:00.000Z',
        }),
      ).rejects.toThrow(
        new BadRequestException('The meeting must end after it starts.'),
      );
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });

    it('leaves out what it was not given and notifies nobody', async () => {
      existing();
      await service.update(as('TL'), MEETING, { notes: 'Bring the CVs' });
      expect(tx.meeting.update).toHaveBeenCalledWith(
        expect.objectContaining({
          data: {
            title: undefined,
            startsAt: undefined,
            endsAt: undefined,
            location: undefined,
            notes: 'Bring the CVs',
            attendees: undefined,
          },
        }),
      );
      expect(prisma.user.count).not.toHaveBeenCalled();
      expect(tx.meetingAttendee.deleteMany).not.toHaveBeenCalled();
      expect(tx.notification.createMany).not.toHaveBeenCalled();
    });

    it('writes a new start and end when given', async () => {
      existing();
      const startsAt = '2026-10-11T04:30:00.000Z';
      const endsAt = '2026-10-11T05:30:00.000Z';
      await service.update(as('TL'), MEETING, { startsAt, endsAt });
      expect(tx.meeting.update).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            startsAt: new Date(startsAt),
            endsAt: new Date(endsAt),
          }) as unknown,
        }),
      );
    });

    it('tells every attendee when the time moves (T-411)', async () => {
      existing(ME, [A, B]);
      const startsAt = '2026-10-11T04:30:00.000Z';
      const endsAt = '2026-10-11T05:30:00.000Z';
      tx.meeting.update.mockResolvedValueOnce({
        ...row([A, B]),
        startsAt: new Date(startsAt),
      });
      await service.update(as('TL'), MEETING, { startsAt, endsAt });
      expect(tx.notification.createMany).toHaveBeenCalledTimes(1);
      expect(tx.notification.createMany).toHaveBeenCalledWith({
        data: [A, B].map((userId) => ({
          userId,
          kind: 'MEETING_RESCHEDULED',
          message: rescheduledMessage(
            'Deepa',
            'Weekly review',
            new Date(startsAt),
          ),
          meetingId: MEETING,
        })),
      });
    });

    it('a new end alone is a time change too', async () => {
      existing(ME, [A]);
      await service.update(as('TL'), MEETING, {
        endsAt: '2026-10-10T06:30:00.000Z',
      });
      expect(tx.notification.createMany).toHaveBeenCalledWith({
        data: [
          expect.objectContaining({ userId: A, kind: 'MEETING_RESCHEDULED' }),
        ],
      });
    });

    it('sending the same times again notifies nobody', async () => {
      existing(ME, [A]);
      await service.update(as('TL'), MEETING, { startsAt: START, endsAt: END });
      expect(tx.notification.createMany).not.toHaveBeenCalled();
    });

    it('a time change notifies the people who stay and invites the people added', async () => {
      existing(ME, [A, B]);
      prisma.user.count.mockResolvedValueOnce(1);
      const startsAt = '2026-10-11T04:30:00.000Z';
      const endsAt = '2026-10-11T05:30:00.000Z';
      tx.meeting.update.mockResolvedValueOnce({
        ...row([A, C]),
        startsAt: new Date(startsAt),
      });
      await service.update(as('TL'), MEETING, {
        startsAt,
        endsAt,
        attendeeIds: [A, C],
      });
      const calls = tx.notification.createMany.mock.calls.map(
        ([arg]) => (arg as { data: { userId: string; kind: string }[] }).data,
      );
      expect(calls).toEqual([
        [expect.objectContaining({ userId: C, kind: 'MEETING_INVITED' })],
        [expect.objectContaining({ userId: B, kind: 'MEETING_CANCELLED' })],
        [expect.objectContaining({ userId: A, kind: 'MEETING_RESCHEDULED' })],
      ]);
    });

    it('does not notify the Owner who moves a meeting they also attend', async () => {
      existing(A, [ME, B]);
      const startsAt = '2026-10-11T04:30:00.000Z';
      const endsAt = '2026-10-11T05:30:00.000Z';
      await service.update(as('BOSS'), MEETING, { startsAt, endsAt });
      expect(tx.notification.createMany).toHaveBeenCalledWith({
        data: [
          expect.objectContaining({ userId: B }),
          expect.objectContaining({ userId: A }),
        ],
      });
    });

    it('tells the organiser when the Owner moves their meeting (T-425)', async () => {
      existing(A, [B]);
      const startsAt = '2026-10-11T04:30:00.000Z';
      const endsAt = '2026-10-11T05:30:00.000Z';
      tx.meeting.update.mockResolvedValueOnce({
        ...row([B]),
        startsAt: new Date(startsAt),
      });
      await service.update(as('BOSS'), MEETING, { startsAt, endsAt });
      const message = rescheduledMessage(
        'Deepa',
        'Weekly review',
        new Date(startsAt),
      );
      expect(tx.notification.createMany).toHaveBeenCalledWith({
        data: [B, A].map((userId) => ({
          userId,
          kind: 'MEETING_RESCHEDULED',
          message,
          meetingId: MEETING,
        })),
      });
    });

    it('the Owner changing only the attendees does not tell the organiser', async () => {
      existing(A, [B]);
      prisma.user.count.mockResolvedValueOnce(1);
      tx.meeting.update.mockResolvedValueOnce(row([B, C]));
      await service.update(as('BOSS'), MEETING, { attendeeIds: [B, C] });
      expect(tx.notification.createMany).toHaveBeenCalledTimes(1);
      expect(tx.notification.createMany).toHaveBeenCalledWith({
        data: [expect.objectContaining({ userId: C, kind: 'MEETING_INVITED' })],
      });
    });

    it('replaces the attendees and notifies only the people added', async () => {
      existing(ME, [A, B]);
      prisma.user.count.mockResolvedValueOnce(1);
      tx.meeting.update.mockResolvedValueOnce(row([A, C]));
      await service.update(as('TL'), MEETING, { attendeeIds: [A, C] });
      expect(prisma.user.count).toHaveBeenCalledWith({
        where: {
          AND: [
            { id: { in: [C] } },
            { archivedAt: null },
            { OR: [{ id: ME }, { reportsToId: ME }] },
          ],
        },
      });
      expect(tx.meetingAttendee.deleteMany).toHaveBeenCalledWith({
        where: { meetingId: MEETING, userId: { in: [B] } },
      });
      expect(tx.meeting.update).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            attendees: { createMany: { data: [{ userId: C }] } },
          }) as unknown,
        }),
      );
      expect(tx.notification.createMany).toHaveBeenCalledWith({
        data: [
          {
            userId: C,
            kind: 'MEETING_INVITED',
            message: invitedMessage('Deepa', 'Weekly review', new Date(START)),
            meetingId: MEETING,
          },
        ],
      });
    });

    it("the Owner adding themselves to someone else's meeting is not notified", async () => {
      existing(A, [B]);
      prisma.user.count.mockResolvedValueOnce(2);
      tx.meeting.update.mockResolvedValueOnce(row([B, C, ME]));
      await service.update(as('BOSS'), MEETING, { attendeeIds: [B, C, ME] });
      expect(tx.meeting.update).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            attendees: {
              createMany: { data: [{ userId: C }, { userId: ME }] },
            },
          }) as unknown,
        }),
      );
      expect(tx.notification.createMany).toHaveBeenCalledWith({
        data: [
          {
            userId: C,
            kind: 'MEETING_INVITED',
            message: invitedMessage('Deepa', 'Weekly review', new Date(START)),
            meetingId: MEETING,
          },
        ],
      });
    });

    it('writes no notification when the Owner adds only themselves', async () => {
      existing(A, [B]);
      prisma.user.count.mockResolvedValueOnce(1);
      tx.meeting.update.mockResolvedValueOnce(row([B, ME]));
      await service.update(as('BOSS'), MEETING, { attendeeIds: [B, ME] });
      expect(tx.notification.createMany).not.toHaveBeenCalled();
    });

    it('rejects an added person outside the scope before writing', async () => {
      existing(ME, [A]);
      prisma.user.count.mockResolvedValueOnce(0);
      await expect(
        service.update(as('TL'), MEETING, { attendeeIds: [A, B] }),
      ).rejects.toThrow(
        new BadRequestException('You can invite only people in your team.'),
      );
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });
  });

  describe('archive', () => {
    it("archives the organiser's meeting", async () => {
      existing();
      const res = await service.archive(as('TL'), MEETING);
      expect(tx.meeting.updateMany).toHaveBeenCalledWith({
        where: { id: MEETING, archivedAt: null },
        data: { archivedAt: NOW },
      });
      expect(res.id).toBe(MEETING);
    });

    it('a second cancel that lost the race is a 404 and sends no notice', async () => {
      existing();
      tx.meeting.updateMany.mockResolvedValueOnce({ count: 0 });
      await expect(service.archive(as('TL'), MEETING)).rejects.toThrow(
        new NotFoundException('This meeting was not found.'),
      );
      expect(tx.notification.createMany).not.toHaveBeenCalled();
    });

    it('tells every attendee except the caller that it is cancelled (T-411)', async () => {
      existing(A, [B, C, ME]);
      await service.archive(as('BOSS'), MEETING);
      const message = cancelledMessage(
        'Deepa',
        'Weekly review',
        new Date(START),
      );
      expect(tx.notification.createMany).toHaveBeenCalledWith({
        data: [B, C, A].map((userId) => ({
          userId,
          kind: 'MEETING_CANCELLED',
          message,
          meetingId: MEETING,
        })),
      });
    });

    it('tells only the organiser when the Owner cancels a meeting they alone attend (T-425)', async () => {
      existing(A, [ME]);
      await service.archive(as('BOSS'), MEETING);
      expect(tx.notification.createMany).toHaveBeenCalledWith({
        data: [
          expect.objectContaining({ userId: A, kind: 'MEETING_CANCELLED' }),
        ],
      });
    });

    it('the organiser cancelling their own meeting is not told', async () => {
      existing(ME, [A]);
      await service.archive(as('TL'), MEETING);
      expect(tx.notification.createMany).toHaveBeenCalledWith({
        data: [expect.objectContaining({ userId: A })],
      });
    });

    it('nobody else may cancel it', async () => {
      existing(A);
      await expect(service.archive(as('TL'), MEETING)).rejects.toThrow(
        ForbiddenException,
      );
      expect(tx.meeting.updateMany).not.toHaveBeenCalled();
      expect(tx.notification.createMany).not.toHaveBeenCalled();
    });

    it('a meeting outside the scope is a 404', async () => {
      prisma.meeting.findFirst.mockResolvedValueOnce(null);
      await expect(service.archive(as('TL'), MEETING)).rejects.toThrow(
        NotFoundException,
      );
      expect(tx.meeting.updateMany).not.toHaveBeenCalled();
    });
  });
});
