import { randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { DEFAULT_PAGE_SIZE, ROLES, type NotificationKind } from '@fa/shared';
import request from 'supertest';
import { PrismaService } from './../src/prisma/prisma.service.js';
import {
  type TestUser,
  bootApp,
  createDeepa,
  sessionFor,
  userIds,
} from './helpers.js';

type Item = {
  id: string;
  kind: NotificationKind;
  message: string;
  readAt: string | null;
};

const MINUTE_MS = 60 * 1000;

// T-715: the topbar bell's API (T-403, D-019): each person reads and marks only their own rows.
describe('Notifications (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;

  const http = () => request(app.getHttpServer());
  const get = (cookie: string, path: string) =>
    http().get(`/api/v1${path}`).set('Cookie', cookie);
  const put = (cookie: string, path: string, body?: object) =>
    http()
      .put(`/api/v1${path}`)
      .set('Cookie', cookie)
      .set('X-Requested-With', 'fetch')
      .send(body);
  const post = (cookie: string, path: string, body?: object) =>
    http()
      .post(`/api/v1${path}`)
      .set('Cookie', cookie)
      .set('X-Requested-With', 'fetch')
      .send(body);

  /** `count` notifications for `user`, oldest first, so the newest message is `${tag} ${count}`. */
  async function notify(user: TestUser, tag: string, count: number) {
    const start = Date.now() - count * MINUTE_MS;
    await prisma.notification.createMany({
      data: Array.from({ length: count }, (_, i) => ({
        userId: user.id,
        kind: 'MEETING_INVITED' as const,
        message: `${tag} ${i + 1}`,
        createdAt: new Date(start + i * MINUTE_MS),
      })),
    });
  }

  /** A TL with one recruiter, and an unrelated recruiter, each signed in. */
  async function people() {
    const boss = await createDeepa('BOSS');
    const manager = await createDeepa('MANAGER', boss.id);
    const tl = await createDeepa('TL', manager.id);
    const rec = await createDeepa('RECRUITER', tl.id);
    const other = await createDeepa('RECRUITER', manager.id);
    return {
      tl,
      rec,
      other,
      tlCookie: await sessionFor(tl),
      recCookie: await sessionFor(rec),
      otherCookie: await sessionFor(other),
    };
  }

  beforeAll(async () => {
    ({ app, prisma } = await bootApp());
  });

  afterAll(async () => {
    await prisma.notification.deleteMany({
      where: { userId: { in: userIds } },
    });
    await prisma.task.deleteMany({ where: { createdById: { in: userIds } } });
    // Lowest rung first: reportsToId restricts deletes.
    for (const role of [...ROLES].reverse()) {
      await prisma.user.deleteMany({
        where: { id: { in: userIds }, role, reportsToId: { not: null } },
      });
    }
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await app.close();
  });

  describe('GET /notifications and /notifications/unread-count', () => {
    it('lists only the caller’s own, newest first and paginated, and counts the unread', async () => {
      const { rec, other, recCookie, otherCookie } = await people();
      await notify(rec, 'For Deepa', 3);
      await notify(other, 'For another Deepa', 2);

      const list = await get(recCookie, '/notifications').expect(200);
      expect(list.body).toMatchObject({
        total: 3,
        page: 1,
        pageSize: DEFAULT_PAGE_SIZE,
      });
      expect((list.body.items as Item[]).map((i) => i.message)).toEqual([
        'For Deepa 3',
        'For Deepa 2',
        'For Deepa 1',
      ]);
      expect(list.body.items[0]).toMatchObject({
        kind: 'MEETING_INVITED',
        taskId: null,
        meetingId: null,
        readAt: null,
      });

      const page2 = await get(
        recCookie,
        '/notifications?page=2&pageSize=2',
      ).expect(200);
      expect(page2.body).toMatchObject({ total: 3, page: 2, pageSize: 2 });
      expect((page2.body.items as Item[]).map((i) => i.message)).toEqual([
        'For Deepa 1',
      ]);

      expect(
        (await get(recCookie, '/notifications/unread-count')).body,
      ).toEqual({ count: 3 });
      expect(
        (await get(otherCookie, '/notifications/unread-count')).body,
      ).toEqual({ count: 2 });
    });

    it('filters unread and read, and rejects a bad filter or page size (400)', async () => {
      const { rec, recCookie } = await people();
      await notify(rec, 'Filter', 2);
      const [first] = (await get(recCookie, '/notifications')).body
        .items as Item[];
      await post(recCookie, `/notifications/${first.id}/read`).expect(200);

      const unread = await get(recCookie, '/notifications?unread=true');
      expect(unread.body.total).toBe(1);
      expect(unread.body.items[0].id).not.toBe(first.id);
      const read = await get(recCookie, '/notifications?unread=false');
      expect(read.body.total).toBe(1);
      expect(read.body.items[0].id).toBe(first.id);

      const bad = await get(recCookie, '/notifications?unread=maybe').expect(
        400,
      );
      expect(bad.body.message).toContain('Unread must be true or false.');
      await get(recCookie, '/notifications?pageSize=100000').expect(400);
    });

    it('needs a session (401)', async () => {
      await http().get('/api/v1/notifications').expect(401);
      await http().get('/api/v1/notifications/unread-count').expect(401);
    });

    it('a task given to someone writes the notification the list returns', async () => {
      const { tlCookie, rec, recCookie } = await people();
      const dueDate = new Date(Date.now() + 2 * 24 * 60 * MINUTE_MS)
        .toISOString()
        .slice(0, 10);
      const task = await post(tlCookie, '/tasks', {
        title: 'Call the shortlisted candidates',
        dueDate,
        assigneeId: rec.id,
      }).expect(201);

      const list = await get(recCookie, '/notifications').expect(200);
      expect(list.body.total).toBe(1);
      expect(list.body.items[0]).toMatchObject({
        kind: 'TASK_ASSIGNED',
        message: 'Deepa gave you a task: Call the shortlisted candidates',
        taskId: task.body.id,
        readAt: null,
      });
      expect((await get(tlCookie, '/notifications')).body.total).toBe(0);
    });
  });

  describe('POST /notifications/:id/read', () => {
    it('marks one read, keeps the first read time on a repeat, and leaves the rest unread', async () => {
      const { rec, recCookie } = await people();
      await notify(rec, 'One', 2);
      const items = (await get(recCookie, '/notifications')).body
        .items as Item[];

      const read = await post(
        recCookie,
        `/notifications/${items[0].id}/read`,
      ).expect(200);
      expect(read.body).toMatchObject({ id: items[0].id });
      expect(read.body.readAt).not.toBeNull();
      expect(
        (await get(recCookie, '/notifications/unread-count')).body,
      ).toEqual({ count: 1 });

      const again = await post(
        recCookie,
        `/notifications/${items[0].id}/read`,
      ).expect(200);
      expect(again.body.readAt).toBe(read.body.readAt);
    });

    it('is a 404 for another user’s notification, which stays unread, and for an unknown id', async () => {
      const { rec, recCookie, otherCookie } = await people();
      await notify(rec, 'Private', 1);
      const [mine] = (await get(recCookie, '/notifications')).body
        .items as Item[];

      const res = await post(otherCookie, `/notifications/${mine.id}/read`);
      expect(res.status).toBe(404);
      expect(res.body.message).toBe('This notification was not found.');
      await post(otherCookie, `/notifications/${randomUUID()}/read`).expect(
        404,
      );

      expect(
        (await get(recCookie, '/notifications/unread-count')).body,
      ).toEqual({ count: 1 });
    });

    it('rejects an id that is not a UUID (400), a missing header (403) and no session (401)', async () => {
      const { rec, recCookie } = await people();
      await notify(rec, 'Guard', 1);
      const [mine] = (await get(recCookie, '/notifications')).body
        .items as Item[];

      await post(recCookie, '/notifications/nope/read').expect(400);
      await http()
        .post(`/api/v1/notifications/${mine.id}/read`)
        .set('Cookie', recCookie)
        .expect(403);
      await http()
        .post(`/api/v1/notifications/${mine.id}/read`)
        .set('X-Requested-With', 'fetch')
        .expect(401);
      expect(
        (await get(recCookie, '/notifications/unread-count')).body,
      ).toEqual({ count: 1 });
    });
  });

  describe('POST /notifications/read-all', () => {
    it('marks every unread of the caller read and says how many, never touching anyone else’s', async () => {
      const { rec, other, recCookie, otherCookie } = await people();
      await notify(rec, 'Mine', 3);
      await notify(other, 'Theirs', 2);
      const [first] = (await get(recCookie, '/notifications')).body
        .items as Item[];
      await post(recCookie, `/notifications/${first.id}/read`).expect(200);

      const done = await post(recCookie, '/notifications/read-all').expect(200);
      expect(done.body).toEqual({ count: 2 });
      expect(
        (await get(recCookie, '/notifications/unread-count')).body,
      ).toEqual({ count: 0 });
      expect(
        (await get(recCookie, '/notifications?unread=true')).body.total,
      ).toBe(0);
      expect(
        (await get(otherCookie, '/notifications/unread-count')).body,
      ).toEqual({ count: 2 });

      // Nothing left to mark: still 200, count 0.
      const none = await post(recCookie, '/notifications/read-all').expect(200);
      expect(none.body).toEqual({ count: 0 });
    });

    it('needs the X-Requested-With header (403) and a session (401)', async () => {
      const { recCookie } = await people();
      await http()
        .post('/api/v1/notifications/read-all')
        .set('Cookie', recCookie)
        .expect(403);
      await http()
        .post('/api/v1/notifications/read-all')
        .set('X-Requested-With', 'fetch')
        .expect(401);
    });
  });

  // T-788, D-124: each person chooses which bell kinds they get; approvals and decisions stay on.
  describe('GET and PUT /notifications/preferences', () => {
    it('starts empty, stores the caller’s own mutes, and replaces them on each save', async () => {
      const { rec, other, recCookie, otherCookie } = await people();
      expect((await get(recCookie, '/notifications/preferences')).body).toEqual(
        { muted: [] },
      );

      const saved = await put(recCookie, '/notifications/preferences', {
        muted: ['INTERVIEW_REMINDER', 'TASK_ASSIGNED'],
      }).expect(200);
      expect(saved.body).toEqual({
        muted: ['TASK_ASSIGNED', 'INTERVIEW_REMINDER'],
      });
      expect((await get(recCookie, '/notifications/preferences')).body).toEqual(
        saved.body,
      );
      // Someone else's list is untouched: there is no user id to send.
      expect(
        (await get(otherCookie, '/notifications/preferences')).body,
      ).toEqual({ muted: [] });
      expect(other.id).not.toBe(rec.id);

      await put(recCookie, '/notifications/preferences', { muted: [] }).expect(
        200,
      );
      expect((await get(recCookie, '/notifications/preferences')).body).toEqual(
        { muted: [] },
      );
    });

    it('refuses a required kind (400) and keeps the saved list', async () => {
      const { recCookie } = await people();
      await put(recCookie, '/notifications/preferences', {
        muted: ['MEETING_INVITED'],
      }).expect(200);
      for (const kind of [
        'LEAVE_ASKED',
        'LEAVE_DECIDED',
        'REWARD_GIVEN',
        'INCENTIVE_APPROVED',
        'STAGE_CHANGE_ASKED',
        'STAGE_CHANGE_DECIDED',
      ]) {
        const res = await put(recCookie, '/notifications/preferences', {
          muted: ['TASK_ASSIGNED', kind],
        }).expect(400);
        expect(JSON.stringify(res.body.message)).toContain('cannot turn off');
      }
      expect((await get(recCookie, '/notifications/preferences')).body).toEqual(
        { muted: ['MEETING_INVITED'] },
      );
    });

    it('refuses an unknown kind, a repeat, a non-list and a user id (400)', async () => {
      const { recCookie } = await people();
      for (const body of [
        { muted: ['NOPE'] },
        { muted: ['TASK_ASSIGNED', 'TASK_ASSIGNED'] },
        { muted: 'TASK_ASSIGNED' },
        {},
        { muted: [], userId: randomUUID() },
      ]) {
        await put(recCookie, '/notifications/preferences', body).expect(400);
      }
    });

    it('needs a session (401) and the X-Requested-With header (403)', async () => {
      const { recCookie } = await people();
      await http()
        .put('/api/v1/notifications/preferences')
        .set('X-Requested-With', 'fetch')
        .send({ muted: [] })
        .expect(401);
      await http()
        .put('/api/v1/notifications/preferences')
        .set('Cookie', recCookie)
        .send({ muted: [] })
        .expect(403);
      await http().get('/api/v1/notifications/preferences').expect(401);
    });

    it('a muted kind stops arriving and arrives again once turned back on (acceptance)', async () => {
      const { tl, tlCookie, rec, recCookie } = await people();
      const assign = () =>
        post(tlCookie, '/tasks', {
          title: 'Send the CVs',
          assigneeId: rec.id,
        }).expect(201);
      const inbox = async () =>
        (
          (await get(recCookie, '/notifications').expect(200)).body
            .items as Item[]
        ).map((n) => n.kind);

      await put(recCookie, '/notifications/preferences', {
        muted: ['TASK_ASSIGNED'],
      }).expect(200);
      await assign();
      expect(await inbox()).toEqual([]);

      await put(recCookie, '/notifications/preferences', { muted: [] }).expect(
        200,
      );
      await assign();
      expect(await inbox()).toEqual(['TASK_ASSIGNED']);
      expect(tl.id).not.toBe(rec.id);
    });
  });
});
