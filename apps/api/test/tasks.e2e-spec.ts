import { BOOTSTRAP_AGENCY_ID } from './../src/common/agency.js';
import { randomInt, randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { ROLES } from '@fa/shared';
import request from 'supertest';
import { PrismaService } from './../src/prisma/prisma.service.js';
import {
  type TestUser,
  bootApp,
  changeBehindLock,
  createDeepa,
  sessionFor,
  userIds,
} from './helpers.js';

const DAY_MS = 24 * 60 * 60 * 1000;

/** `YYYY-MM-DD`, `days` from now. Far enough from today that the Kolkata/UTC offset never matters. */
const dateIn = (days: number) =>
  new Date(Date.now() + days * DAY_MS).toISOString().slice(0, 10);

describe('Tasks, meetings and notifications (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  const candidateIds: string[] = [];
  const cookies = new Map<string, string>();

  const http = () => request(app.getHttpServer());

  /** The cookie of a user `branch()` already signed in. */
  const cookieOf = (user: TestUser) => {
    const cookie = cookies.get(user.id);
    if (!cookie) throw new Error('Sign this user in with branch() first.');
    return cookie;
  };

  const get = (user: TestUser, url: string) =>
    http().get(`/api/v1${url}`).set('Cookie', cookieOf(user));

  const post = (user: TestUser, url: string, body?: object) =>
    http()
      .post(`/api/v1${url}`)
      .set('Cookie', cookieOf(user))
      .set('X-Requested-With', 'fetch')
      .send(body);

  const patch = (user: TestUser, url: string, body: object) =>
    http()
      .patch(`/api/v1${url}`)
      .set('Cookie', cookieOf(user))
      .set('X-Requested-With', 'fetch')
      .send(body);

  /** A Manager with two TLs, each with one recruiter, under a fresh Owner, plus an Accounts user. */
  async function branch() {
    const boss = await createDeepa('BOSS');
    const manager = await createDeepa('MANAGER', boss.id);
    const tlA = await createDeepa('TL', manager.id);
    const tlB = await createDeepa('TL', manager.id);
    const recA = await createDeepa('RECRUITER', tlA.id);
    const recB = await createDeepa('RECRUITER', tlB.id);
    const accounts = await createDeepa('ACCOUNTS', manager.id);
    const people = { boss, manager, tlA, tlB, recA, recB, accounts };
    for (const user of Object.values(people)) {
      cookies.set(user.id, await sessionFor(user));
    }
    return people;
  }

  /** A candidate owned by `owner`, written straight to the database (a valid 10-digit mobile number, D-025). */
  async function candidateOf(owner: TestUser) {
    const candidate = await prisma.candidate.create({
      data: {
        agencyId: BOOTSTRAP_AGENCY_ID,
        name: 'Deepa',
        phone: `9${String(randomInt(0, 1_000_000_000)).padStart(9, '0')}`,
        ownerId: owner.id,
      },
      select: { id: true, code: true, name: true },
    });
    candidateIds.push(candidate.id);
    return candidate;
  }

  /** A meeting body starting `days` from now, one hour long. */
  function newMeeting(attendeeIds: string[], days = 1) {
    const startsAt = new Date(Date.now() + days * DAY_MS);
    return {
      title: 'Weekly review',
      startsAt: startsAt.toISOString(),
      endsAt: new Date(startsAt.getTime() + 60 * 60 * 1000).toISOString(),
      location: 'Room 1',
      attendeeIds,
    };
  }

  beforeAll(async () => {
    ({ app, prisma } = await bootApp());
  });

  afterAll(async () => {
    const mine = { userId: { in: userIds } };
    await prisma.notification.deleteMany({ where: mine });
    await prisma.meetingAttendee.deleteMany({
      where: { meeting: { organizerId: { in: userIds } } },
    });
    await prisma.meeting.deleteMany({
      where: { organizerId: { in: userIds } },
    });
    await prisma.task.deleteMany({ where: { createdById: { in: userIds } } });
    await prisma.candidate.deleteMany({ where: { id: { in: candidateIds } } });
    // Lowest rung first: reportsToId restricts deletes.
    for (const role of [...ROLES].reverse()) {
      await prisma.user.deleteMany({
        where: { id: { in: userIds }, role, reportsToId: { not: null } },
      });
    }
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await app.close();
  });

  describe('assigning a task notifies the assignee (acceptance)', () => {
    it('a TL gives their recruiter a task; the recruiter sees it in their notifications', async () => {
      const { tlA, recA } = await branch();
      const created = await post(tlA, '/tasks', {
        title: 'Send three CVs to the client',
        dueDate: dateIn(2),
        assigneeId: recA.id,
      });
      expect(created.status).toBe(201);
      expect(created.body).toMatchObject({
        kind: 'TASK',
        title: 'Send three CVs to the client',
        status: 'TODO',
        assignee: { id: recA.id, role: 'RECRUITER' },
        createdBy: { id: tlA.id, role: 'TL' },
      });

      const count = await get(recA, '/notifications/unread-count').expect(200);
      expect(count.body).toEqual({ count: 1 });
      const list = await get(recA, '/notifications').expect(200);
      expect(list.body.total).toBe(1);
      expect(list.body.items[0]).toMatchObject({
        kind: 'TASK_ASSIGNED',
        message: 'Deepa gave you a task: Send three CVs to the client',
        taskId: created.body.id,
        meetingId: null,
        readAt: null,
      });

      const read = await post(
        recA,
        `/notifications/${list.body.items[0].id}/read`,
      ).expect(200);
      expect(read.body.readAt).not.toBeNull();
      expect((await get(recA, '/notifications/unread-count')).body).toEqual({
        count: 0,
      });
      expect((await get(recA, '/notifications?unread=true')).body.total).toBe(
        0,
      );

      // The creator gets no notification of their own.
      expect((await get(tlA, '/notifications')).body.total).toBe(0);
    });

    it('a personal to-do notifies no one', async () => {
      const { recA } = await branch();
      const res = await post(recA, '/tasks', { title: 'Update my tracker' });
      expect(res.status).toBe(201);
      expect(res.body.assignee.id).toBe(recA.id);
      expect((await get(recA, '/notifications')).body.total).toBe(0);
    });

    it('reassigning notifies the new assignee', async () => {
      const { manager, tlA, tlB } = await branch();
      const task = await post(manager, '/tasks', {
        title: 'Plan the hiring drive',
        assigneeId: tlA.id,
      });
      await patch(manager, `/tasks/${task.body.id}`, {
        assigneeId: tlB.id,
      }).expect(200);
      const list = await get(tlB, '/notifications');
      expect(list.body.items).toMatchObject([
        { kind: 'TASK_ASSIGNED', taskId: task.body.id },
      ]);
    });
  });

  describe('POST /tasks', () => {
    it('only to yourself or your team (400)', async () => {
      const { tlA, recA, recB } = await branch();
      const res = await post(tlA, '/tasks', {
        title: 'Call the client',
        assigneeId: recB.id,
      });
      expect(res.status).toBe(400);
      expect(res.body.message).toBe(
        'You can give tasks only to yourself or someone in your team.',
      );
      // A recruiter can only give tasks to themselves.
      await post(recA, '/tasks', {
        title: 'Call the client',
        assigneeId: tlA.id,
      }).expect(400);
    });

    it('validates the body (400)', async () => {
      const { tlA } = await branch();
      const blank = await post(tlA, '/tasks', { title: '  ' });
      expect(blank.status).toBe(400);
      expect(blank.body.message).toContain('Enter what needs to be done.');
      const followUp = await post(tlA, '/tasks', {
        kind: 'FOLLOW_UP',
        title: 'Call Deepa back',
      });
      expect(followUp.status).toBe(400);
      expect(followUp.body.message).toBe('Choose when to follow up.');
      const toLead = await post(tlA, '/tasks', {
        kind: 'FOLLOW_UP',
        title: 'Call Deepa back',
        dueDate: dateIn(1),
      });
      expect(toLead.status).toBe(400);
      expect(toLead.body.message).toBe(
        'Follow-ups can only go to a recruiter.',
      );
      await post(tlA, '/tasks', {
        title: 'x',
        dueDate: '2026-02-30',
      }).expect(400);
      await post(tlA, '/tasks', { title: 'x', ownerId: tlA.id }).expect(400);
    });

    it('Accounts has no tasks (403)', async () => {
      const { accounts } = await branch();
      await get(accounts, '/tasks').expect(403);
      await post(accounts, '/tasks', { title: 'x' }).expect(403);
      await get(accounts, '/tasks/assignees').expect(403);
    });
  });

  describe('GET /tasks', () => {
    it('lists by scope, view and due window', async () => {
      const { manager, tlA, recA, recB } = await branch();
      const overdue = await post(recA, '/tasks', {
        kind: 'FOLLOW_UP',
        title: 'Call Deepa about the offer',
        dueDate: dateIn(-3),
      });
      const later = await post(tlA, '/tasks', {
        title: 'Weekly report',
        dueDate: dateIn(5),
        assigneeId: recA.id,
      });

      const followUps = await get(
        recA,
        '/tasks?kind=FOLLOW_UP&due=OVERDUE&view=MINE',
      ).expect(200);
      expect(followUps.body.items.map((t: { id: string }) => t.id)).toEqual([
        overdue.body.id,
      ]);

      const created = await get(tlA, '/tasks?view=CREATED').expect(200);
      expect(created.body.items.map((t: { id: string }) => t.id)).toEqual([
        later.body.id,
      ]);

      // The Manager sees the whole chain; the other team's recruiter sees nothing.
      expect((await get(manager, '/tasks')).body.total).toBe(2);
      expect((await get(recB, '/tasks')).body.total).toBe(0);
      await patch(recB, `/tasks/${overdue.body.id}`, {
        status: 'DONE',
      }).expect(404);

      await get(recA, '/tasks?due=SOON').expect(400);
    });

    it('assignees are limited to the people scope', async () => {
      const { tlA, recA } = await branch();
      const res = await get(tlA, '/tasks/assignees').expect(200);
      expect(res.body.items.map((p: { id: string }) => p.id).sort()).toEqual(
        [tlA.id, recA.id].sort(),
      );
      const own = await get(recA, '/tasks/assignees').expect(200);
      expect(own.body.items).toMatchObject([{ id: recA.id }]);
    });
  });

  describe('PATCH /tasks/:id and archive', () => {
    it('the assignee moves the status; only the creator edits and removes', async () => {
      const { tlA, recA } = await branch();
      const task = await post(tlA, '/tasks', {
        title: 'Screen ten profiles',
        assigneeId: recA.id,
      });
      const done = await patch(recA, `/tasks/${task.body.id}`, {
        status: 'DONE',
      }).expect(200);
      expect(done.body.status).toBe('DONE');
      expect(done.body.completedAt).not.toBeNull();

      const reopened = await patch(recA, `/tasks/${task.body.id}`, {
        status: 'IN_PROGRESS',
      }).expect(200);
      expect(reopened.body.completedAt).toBeNull();

      const rename = await patch(recA, `/tasks/${task.body.id}`, {
        title: 'Screen two profiles',
      });
      expect(rename.status).toBe(403);
      expect(rename.body.message).toBe(
        'You can only change the status of a task given to you.',
      );
      await post(recA, `/tasks/${task.body.id}/archive`).expect(403);
      await patch(tlA, `/tasks/${task.body.id}`, { title: null }).expect(400);

      await post(tlA, `/tasks/${task.body.id}/archive`).expect(200);
      expect((await get(recA, '/tasks')).body.total).toBe(0);
      await patch(tlA, `/tasks/${task.body.id}`, { title: 'x' }).expect(404);
    });

    it('an archive that waits behind another archive is a 404 and keeps the first time', async () => {
      const { tlA, recA } = await branch();
      const task = await post(tlA, '/tasks', {
        title: 'Screen ten profiles',
        assigneeId: recA.id,
      }).expect(201);
      const first = new Date('2026-10-01T10:00:00.000Z');
      const res = await changeBehindLock(
        prisma,
        'tasks',
        task.body.id,
        (tx) =>
          tx.task.update({
            where: { id: task.body.id },
            data: { archivedAt: first },
          }),
        () => post(tlA, `/tasks/${task.body.id}/archive`),
      );
      expect(res.status, JSON.stringify(res.body)).toBe(404);
      const stored = await prisma.task.findUniqueOrThrow({
        where: { id: task.body.id },
        select: { archivedAt: true },
      });
      expect(stored.archivedAt).toEqual(first);
    });
  });

  describe('meetings', () => {
    it('a TL schedules a meeting; the invited recruiter is notified and sees it', async () => {
      const { tlA, recA, recB } = await branch();
      const res = await post(tlA, '/meetings', newMeeting([recA.id, tlA.id]));
      expect(res.status).toBe(201);
      expect(res.body).toMatchObject({
        title: 'Weekly review',
        location: 'Room 1',
        organizer: { id: tlA.id },
        attendees: [{ id: recA.id }],
      });

      const notes = await get(recA, '/notifications');
      expect(notes.body.items).toMatchObject([
        { kind: 'MEETING_INVITED', meetingId: res.body.id, taskId: null },
      ]);
      expect(notes.body.items[0].message).toMatch(
        /^Deepa invited you to Weekly review on /,
      );

      const upcoming = await get(recA, '/meetings').expect(200);
      expect(upcoming.body.items.map((m: { id: string }) => m.id)).toEqual([
        res.body.id,
      ]);
      expect((await get(recA, '/meetings?when=PAST')).body.total).toBe(0);
      expect((await get(recB, '/meetings')).body.total).toBe(0);
    });

    it('checks roles, times and attendees', async () => {
      const { tlA, tlB, recA, recB, accounts } = await branch();
      await post(recA, '/meetings', newMeeting([tlA.id])).expect(403);
      await get(accounts, '/meetings').expect(403);

      const backwards = newMeeting([recA.id]);
      const ends = await post(tlA, '/meetings', {
        ...backwards,
        endsAt: backwards.startsAt,
      });
      expect(ends.status).toBe(400);
      expect(ends.body.message).toBe('The meeting must end after it starts.');
      await post(tlA, '/meetings', {
        ...backwards,
        startsAt: '2030-01-01T10:00:00',
        endsAt: '2030-01-01T11:00:00',
      }).expect(400);

      const outsider = await post(tlA, '/meetings', newMeeting([recB.id]));
      expect(outsider.status).toBe(400);
      expect(outsider.body.message).toBe(
        'You can invite only people in your team.',
      );
      await post(tlA, '/meetings', newMeeting([])).expect(400);
      await post(tlA, '/meetings', newMeeting([tlA.id])).expect(400);

      const meeting = await post(tlA, '/meetings', newMeeting([recA.id]));
      await patch(tlB, `/meetings/${meeting.body.id}`, {
        title: 'Mine now',
      }).expect(404);
    });

    it('editing notifies only people added; cancelling hides it', async () => {
      const { manager, tlA, tlB } = await branch();
      const meeting = await post(manager, '/meetings', newMeeting([tlA.id]));
      const edited = await patch(manager, `/meetings/${meeting.body.id}`, {
        title: 'Monthly review',
        attendeeIds: [tlB.id],
      }).expect(200);
      expect(edited.body.title).toBe('Monthly review');
      expect(edited.body.attendees).toMatchObject([{ id: tlB.id }]);
      expect((await get(tlA, '/notifications')).body.total).toBe(1);
      expect((await get(tlB, '/notifications')).body.items).toMatchObject([
        { kind: 'MEETING_INVITED', meetingId: meeting.body.id },
      ]);
      expect((await get(tlA, '/meetings')).body.total).toBe(0);

      await post(tlB, `/meetings/${meeting.body.id}/archive`).expect(403);
      await post(manager, `/meetings/${meeting.body.id}/archive`).expect(200);
      expect((await get(tlB, '/meetings')).body.total).toBe(0);
    });

    it('rescheduling writes a notification for each attendee, never for the caller (T-411)', async () => {
      const { manager, tlA, tlB } = await branch();
      const meeting = await post(
        manager,
        '/meetings',
        newMeeting([tlA.id, tlB.id]),
      );
      const moved = newMeeting([], 3);
      await patch(manager, `/meetings/${meeting.body.id}`, {
        startsAt: moved.startsAt,
        endsAt: moved.endsAt,
      }).expect(200);

      for (const person of [tlA, tlB]) {
        const kinds = (await get(person, '/notifications')).body.items.map(
          (n: { kind: string }) => n.kind,
        );
        expect(kinds.sort()).toEqual([
          'MEETING_INVITED',
          'MEETING_RESCHEDULED',
        ]);
      }
      const note = (await get(tlA, '/notifications')).body.items.find(
        (n: { kind: string }) => n.kind === 'MEETING_RESCHEDULED',
      );
      expect(note).toMatchObject({ meetingId: meeting.body.id, taskId: null });
      expect(note.message).toMatch(/^Deepa moved Weekly review to /);
      expect((await get(manager, '/notifications')).body.total).toBe(0);

      // A title change alone moves nothing, so nobody is told.
      await patch(manager, `/meetings/${meeting.body.id}`, {
        title: 'Monthly review',
      }).expect(200);
      expect((await get(tlA, '/notifications')).body.total).toBe(2);
    });

    it('cancelling writes a notification for each attendee, never for the caller (T-411)', async () => {
      const { boss, manager, tlA, tlB } = await branch();
      const meeting = await post(
        manager,
        '/meetings',
        newMeeting([tlA.id, tlB.id]),
      );
      await post(boss, `/meetings/${meeting.body.id}/archive`).expect(200);

      for (const person of [tlA, tlB]) {
        const kinds = (await get(person, '/notifications')).body.items.map(
          (n: { kind: string }) => n.kind,
        );
        expect(kinds.sort()).toEqual(['MEETING_CANCELLED', 'MEETING_INVITED']);
      }
      const note = (await get(tlB, '/notifications')).body.items.find(
        (n: { kind: string }) => n.kind === 'MEETING_CANCELLED',
      );
      expect(note).toMatchObject({ meetingId: meeting.body.id });
      expect(note.message).toMatch(/^Deepa cancelled Weekly review on /);
      // Other specs raise Owner-wide notices (write-offs, vendor tickets) at the same time, so look at meeting notices only.
      expect(
        (await get(boss, '/notifications')).body.items.filter(
          (n: { meetingId: string | null }) => n.meetingId !== null,
        ),
      ).toEqual([]);
      // The organiser is told too, because someone else cancelled it (T-425).
      expect((await get(manager, '/notifications')).body.items).toMatchObject([
        { kind: 'MEETING_CANCELLED', meetingId: meeting.body.id },
      ]);
    });

    it("the Owner moving a Manager's meeting tells the Manager; the Manager's own edit does not (T-425)", async () => {
      const { boss, manager, tlA } = await branch();
      const meeting = await post(manager, '/meetings', newMeeting([tlA.id]));

      const mine = newMeeting([], 2);
      await patch(manager, `/meetings/${meeting.body.id}`, {
        startsAt: mine.startsAt,
        endsAt: mine.endsAt,
      }).expect(200);
      expect((await get(manager, '/notifications')).body.total).toBe(0);

      const moved = newMeeting([], 3);
      await patch(boss, `/meetings/${meeting.body.id}`, {
        startsAt: moved.startsAt,
        endsAt: moved.endsAt,
      }).expect(200);
      const notes = (await get(manager, '/notifications')).body;
      expect(notes.items).toMatchObject([
        {
          kind: 'MEETING_RESCHEDULED',
          meetingId: meeting.body.id,
          taskId: null,
        },
      ]);
      expect(notes.items[0].message).toMatch(/^Deepa moved Weekly review to /);
      // Other specs raise Owner-wide notices (write-offs, vendor tickets) at the same time, so look at meeting notices only.
      expect(
        (await get(boss, '/notifications')).body.items.filter(
          (n: { meetingId: string | null }) => n.meetingId !== null,
        ),
      ).toEqual([]);
      const kinds = (await get(tlA, '/notifications')).body.items.map(
        (n: { kind: string }) => n.kind,
      );
      expect(kinds.sort()).toEqual([
        'MEETING_INVITED',
        'MEETING_RESCHEDULED',
        'MEETING_RESCHEDULED',
      ]);
    });
  });

  describe('follow-ups linked to a candidate (T-410)', () => {
    const followUp = (extra: object) => ({
      kind: 'FOLLOW_UP',
      title: 'Call back',
      dueDate: dateIn(2),
      ...extra,
    });

    it('a recruiter links a follow-up to their candidate; it shows in the list', async () => {
      const { recA } = await branch();
      const candidate = await candidateOf(recA);
      const res = await post(
        recA,
        '/tasks',
        followUp({ candidateId: candidate.id }),
      );
      expect(res.status, JSON.stringify(res.body)).toBe(201);
      expect(res.body.candidate).toEqual(candidate);
      expect(res.body).not.toHaveProperty('candidateId');

      const list = await get(recA, '/tasks?kind=FOLLOW_UP&view=MINE').expect(
        200,
      );
      expect(list.body.items).toMatchObject([{ id: res.body.id, candidate }]);

      // Clear it again, then link it back.
      const cleared = await patch(recA, `/tasks/${res.body.id}`, {
        candidateId: null,
      });
      expect(cleared.status).toBe(200);
      expect(cleared.body.candidate).toBeNull();
      const linked = await patch(recA, `/tasks/${res.body.id}`, {
        candidateId: candidate.id,
      });
      expect(linked.body.candidate).toEqual(candidate);
    });

    it('a candidate outside the caller scope, a plain task or a bad id is a 400', async () => {
      const { recA, recB } = await branch();
      const theirs = await candidateOf(recB);
      const outside = await post(
        recA,
        '/tasks',
        followUp({ candidateId: theirs.id }),
      );
      expect(outside.status).toBe(400);
      expect(outside.body.message).toBe('Choose a candidate you can see.');
      expect(
        (await get(recA, '/tasks?kind=FOLLOW_UP&view=ALL')).body.total,
      ).toBe(0);

      const mine = await candidateOf(recA);
      const plain = await post(recA, '/tasks', {
        title: 'Send CVs',
        candidateId: mine.id,
      });
      expect(plain.status).toBe(400);
      expect(plain.body.message).toBe(
        'Only a follow-up can be linked to a candidate.',
      );

      const bad = await post(
        recA,
        '/tasks',
        followUp({ candidateId: 'not-an-id' }),
      );
      expect(bad.status).toBe(400);
      expect(bad.body.fields.candidateId).toEqual([
        'Choose a candidate from the list.',
      ]);

      const missing = await post(
        recA,
        '/tasks',
        followUp({ candidateId: randomUUID() }),
      );
      expect(missing.status).toBe(400);

      const own = await post(
        recA,
        '/tasks',
        followUp({ candidateId: mine.id }),
      );
      await patch(recA, `/tasks/${own.body.id}`, {
        candidateId: theirs.id,
      }).expect(400);
    });

    it('a candidate the reader cannot see is left out of the response', async () => {
      const { tlA, recA } = await branch();
      const other = await createDeepa('RECRUITER', tlA.id);
      const candidate = await candidateOf(other);
      // The TL sees their team's candidate and links it on a follow-up for recA, who cannot see it.
      const created = await post(
        tlA,
        '/tasks',
        followUp({ assigneeId: recA.id, candidateId: candidate.id }),
      );
      expect(created.status, JSON.stringify(created.body)).toBe(201);
      expect(created.body.candidate).toEqual(candidate);

      const seenByTl = await get(
        tlA,
        '/tasks?kind=FOLLOW_UP&view=CREATED',
      ).expect(200);
      expect(seenByTl.body.items[0].candidate).toEqual(candidate);
      const seenByRecruiter = await get(
        recA,
        '/tasks?kind=FOLLOW_UP&view=MINE',
      ).expect(200);
      expect(seenByRecruiter.body.items[0].candidate).toBeNull();
      expect(JSON.stringify(seenByRecruiter.body)).not.toContain(candidate.id);

      // The assignee changes only the status, never the link.
      await patch(recA, `/tasks/${created.body.id}`, {
        candidateId: null,
      }).expect(403);
      const done = await patch(recA, `/tasks/${created.body.id}`, {
        status: 'DONE',
      });
      expect(done.status).toBe(200);
      expect(done.body.candidate).toBeNull();
    });

    it('an archived candidate is not shown', async () => {
      const { recA } = await branch();
      const candidate = await candidateOf(recA);
      await post(
        recA,
        '/tasks',
        followUp({ candidateId: candidate.id }),
      ).expect(201);
      await prisma.candidate.update({
        where: { id: candidate.id },
        data: { archivedAt: new Date() },
      });
      const list = await get(recA, '/tasks?kind=FOLLOW_UP&view=MINE').expect(
        200,
      );
      expect(list.body.items[0].candidate).toBeNull();
    });
  });

  describe('notifications', () => {
    it("are each person's own (404 for someone else's)", async () => {
      const { tlA, recA } = await branch();
      await post(tlA, '/tasks', { title: 'Call back', assigneeId: recA.id });
      const [note] = (await get(recA, '/notifications')).body.items;
      await post(tlA, `/notifications/${note.id}/read`).expect(404);

      const all = await post(recA, '/notifications/read-all').expect(200);
      expect(all.body).toEqual({ count: 1 });
      expect((await get(recA, '/notifications/unread-count')).body).toEqual({
        count: 0,
      });
    });
  });
});
