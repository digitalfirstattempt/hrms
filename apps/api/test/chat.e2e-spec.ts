import { randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { CHAT_MESSAGE_MAX, ROLES } from '@fa/shared';
import request from 'supertest';
import type {
  ChatConversationPage,
  ChatMessagePage,
  ChatMessageResponse,
  ChatUnread,
} from './../src/chat/dto/chat.response.js';
import { chatMessageScope } from './../src/common/data-scope.js';
import { PrismaService } from './../src/prisma/prisma.service.js';
import {
  type TestUser,
  bootApp,
  createDeepa,
  sessionFor,
  userIds,
} from './helpers.js';

describe('Chat (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;

  const http = () => request(app.getHttpServer());

  /** An Owner under whom a Manager, a TL, a Recruiter and Accounts sit. */
  async function company() {
    const boss = await createDeepa('BOSS');
    const manager = await createDeepa('MANAGER', boss.id);
    const accounts = await createDeepa('ACCOUNTS', manager.id);
    const tl = await createDeepa('TL', manager.id);
    const recruiter = await createDeepa('RECRUITER', tl.id);
    return { boss, manager, accounts, tl, recruiter };
  }

  async function send(user: TestUser, body: string, peer?: TestUser) {
    const res = await http()
      .post('/api/v1/chat/messages')
      .set('Cookie', await sessionFor(user))
      .set('X-Requested-With', 'fetch')
      .send({ body, ...(peer ? { peerId: peer.id } : {}) })
      .expect(201);
    return res.body as ChatMessageResponse;
  }

  async function messages(
    user: TestUser,
    query: Record<string, string | number> = {},
  ) {
    const res = await http()
      .get('/api/v1/chat/messages')
      .query(query)
      .set('Cookie', await sessionFor(user))
      .expect(200);
    return res.body as ChatMessagePage;
  }

  async function unread(user: TestUser) {
    const res = await http()
      .get('/api/v1/chat/unread')
      .set('Cookie', await sessionFor(user))
      .expect(200);
    return res.body as ChatUnread;
  }

  async function conversations(
    user: TestUser,
    query: Record<string, string | number> = {},
  ) {
    const res = await http()
      .get('/api/v1/chat/conversations')
      .query(query)
      .set('Cookie', await sessionFor(user))
      .expect(200);
    return res.body as ChatConversationPage;
  }

  async function markRead(user: TestUser, messageId: string, peer?: TestUser) {
    return http()
      .post('/api/v1/chat/read')
      .set('Cookie', await sessionFor(user))
      .set('X-Requested-With', 'fetch')
      .send({ messageId, ...(peer ? { peerId: peer.id } : {}) });
  }

  beforeAll(async () => {
    ({ app, prisma } = await bootApp());
  });

  afterAll(async () => {
    await prisma.chatRead.deleteMany({ where: { userId: { in: userIds } } });
    await prisma.chatMessage.deleteMany({
      where: {
        OR: [{ senderId: { in: userIds } }, { recipientId: { in: userIds } }],
      },
    });
    for (const role of [...ROLES].reverse()) {
      await prisma.user.deleteMany({
        where: { id: { in: userIds }, role, reportsToId: { not: null } },
      });
    }
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await app.close();
  });

  describe('the company channel', () => {
    it('every role posts and reads it, the sender coming from the session', async () => {
      const people = await company();
      const tag = randomUUID();
      for (const user of Object.values(people)) {
        const posted = await send(user, `Hello from ${user.role} ${tag}`);
        expect(posted).toMatchObject({
          sender: { id: user.id, role: user.role },
          recipientId: null,
          archivedAt: null,
        });
      }
      for (const user of Object.values(people)) {
        const page = await messages(user, { q: tag });
        expect(page.total).toBe(5);
      }
    });

    it('lists newest first', async () => {
      const { tl, recruiter } = await company();
      const tag = randomUUID();
      const first = await send(tl, `first ${tag}`);
      const second = await send(recruiter, `second ${tag}`);
      const page = await messages(tl, { q: tag });
      expect(page.items.map((m) => m.id)).toEqual([second.id, first.id]);
    });

    it('is 401 without a session', async () => {
      await http().get('/api/v1/chat/messages').expect(401);
      await http().get('/api/v1/chat/unread').expect(401);
      await http().get('/api/v1/chat/conversations').expect(401);
    });
  });

  describe('direct messages', () => {
    it('only the two people read them; a third user and the Owner see nothing', async () => {
      const { boss, tl, recruiter, accounts } = await company();
      const secret = `private ${randomUUID()}`;
      const sent = await send(tl, secret, recruiter);
      expect(sent.recipientId).toBe(recruiter.id);

      expect((await messages(recruiter, { peerId: tl.id })).items).toHaveLength(
        1,
      );
      expect((await messages(tl, { peerId: recruiter.id })).items).toHaveLength(
        1,
      );

      // Their own conversation with either person is theirs and holds nothing of it.
      for (const outsider of [boss, accounts]) {
        for (const peer of [tl, recruiter]) {
          const page = await messages(outsider, { peerId: peer.id });
          expect(page.total).toBe(0);
        }
        // Nor does it leak into the channel, the conversation list, the unread counts or a search.
        const channel = await messages(outsider, { q: secret });
        expect(channel.total).toBe(0);
        expect((await conversations(outsider)).items).toEqual([]);
        expect((await unread(outsider)).direct).toBe(0);
      }
      const search = await messages(recruiter, { peerId: tl.id, q: 'private' });
      expect(search.total).toBe(1);
    });

    it("answers 404 to a third user's read marker or an Owner archive of a direct message", async () => {
      const { boss, tl, recruiter, accounts } = await company();
      const dm = await send(tl, `dm ${randomUUID()}`, recruiter);

      expect((await markRead(accounts, dm.id)).status).toBe(404);
      expect((await markRead(accounts, dm.id, tl)).status).toBe(404);
      expect((await markRead(accounts, dm.id, recruiter)).status).toBe(404);
      await http()
        .post(`/api/v1/chat/messages/${dm.id}/archive`)
        .set('Cookie', await sessionFor(boss))
        .set('X-Requested-With', 'fetch')
        .expect(404);
      expect((await messages(recruiter, { peerId: tl.id })).total).toBe(1);
    });

    it('rejects a message to yourself (400) and to someone who is not there (404)', async () => {
      const { tl, recruiter } = await company();
      const cookie = await sessionFor(tl);
      const post = (body: object) =>
        http()
          .post('/api/v1/chat/messages')
          .set('Cookie', cookie)
          .set('X-Requested-With', 'fetch')
          .send(body);
      const self = await post({ body: 'hi me', peerId: tl.id }).expect(400);
      expect(self.body.message).toBe('You cannot message yourself.');
      await post({ body: 'hi', peerId: randomUUID() }).expect(404);
      await prisma.user.update({
        where: { id: recruiter.id },
        data: { archivedAt: new Date() },
      });
      await post({ body: 'hi', peerId: recruiter.id }).expect(404);
      // An archived person's old conversation can still be read.
      expect((await messages(tl, { peerId: recruiter.id })).total).toBe(0);
      await http()
        .get('/api/v1/chat/messages')
        .query({ peerId: randomUUID() })
        .set('Cookie', cookie)
        .expect(404);
      await http()
        .get('/api/v1/chat/messages')
        .query({ peerId: tl.id })
        .set('Cookie', cookie)
        .expect(404);
    });

    it('keeps an archived person readable and marks them in the conversation list', async () => {
      const { tl, recruiter } = await company();
      await send(recruiter, 'before I left', tl);
      await prisma.user.update({
        where: { id: recruiter.id },
        data: { archivedAt: new Date() },
      });
      const list = await conversations(tl);
      expect(list.items[0]).toMatchObject({
        peer: { id: recruiter.id },
        peerArchived: true,
      });
      expect((await messages(tl, { peerId: recruiter.id })).total).toBe(1);
    });
  });

  describe('validation', () => {
    it('rejects empty, blank, too long and extra fields (400)', async () => {
      const { tl } = await company();
      const cookie = await sessionFor(tl);
      const post = (body: object) =>
        http()
          .post('/api/v1/chat/messages')
          .set('Cookie', cookie)
          .set('X-Requested-With', 'fetch')
          .send(body);
      const blank = await post({ body: '   ' }).expect(400);
      expect(blank.body.fields.body).toEqual(['Write a message.']);
      await post({}).expect(400);
      const long = await post({
        body: 'x'.repeat(CHAT_MESSAGE_MAX + 1),
      }).expect(400);
      expect(long.body.fields.body).toEqual([
        `Keep the message to ${CHAT_MESSAGE_MAX} characters or fewer.`,
      ]);
      await post({ body: 'ok', senderId: randomUUID() }).expect(400);
      await post({ body: 'ok', peerId: 'not-a-uuid' }).expect(400);
      await post({ body: 'x'.repeat(CHAT_MESSAGE_MAX) }).expect(201);
    });

    it('trims the text and refuses a write without X-Requested-With (403)', async () => {
      const { tl } = await company();
      const posted = await send(tl, `  padded ${randomUUID()}  `);
      expect(posted.body).toMatch(/^padded /);
      expect(posted.body.endsWith(' ')).toBe(false);
      await http()
        .post('/api/v1/chat/messages')
        .set('Cookie', await sessionFor(tl))
        .send({ body: 'no header' })
        .expect(403);
    });

    it('rejects a bad page, page size, peer or a search on conversations (400)', async () => {
      const { tl } = await company();
      const cookie = await sessionFor(tl);
      const get = (path: string, query: Record<string, string>) =>
        http().get(path).query(query).set('Cookie', cookie);
      await get('/api/v1/chat/messages', { page: '0' }).expect(400);
      await get('/api/v1/chat/messages', { pageSize: '101' }).expect(400);
      await get('/api/v1/chat/messages', { peerId: 'nope' }).expect(400);
      await get('/api/v1/chat/conversations', { q: 'x' }).expect(400);
    });
  });

  describe('pagination', () => {
    it('pages the channel and a direct conversation newest first', async () => {
      const { tl, recruiter } = await company();
      const tag = randomUUID();
      const channel: ChatMessageResponse[] = [];
      const direct: ChatMessageResponse[] = [];
      for (let n = 1; n <= 5; n++) {
        channel.push(await send(tl, `c${n} ${tag}`));
        direct.push(
          await send(n % 2 ? tl : recruiter, `d${n}`, n % 2 ? recruiter : tl),
        );
      }
      const ids = (list: ChatMessageResponse[]) =>
        list.map((m) => m.id).reverse();

      const first = await messages(recruiter, { q: tag, pageSize: 2 });
      expect(first).toMatchObject({ total: 5, page: 1, pageSize: 2 });
      expect(first.items.map((m) => m.id)).toEqual(ids(channel).slice(0, 2));
      const last = await messages(recruiter, { q: tag, pageSize: 2, page: 3 });
      expect(last.items.map((m) => m.id)).toEqual(ids(channel).slice(4));
      expect(
        (await messages(recruiter, { q: tag, pageSize: 2, page: 4 })).items,
      ).toEqual([]);

      const dm = await messages(recruiter, { peerId: tl.id, pageSize: 3 });
      expect(dm.total).toBe(5);
      expect(dm.items.map((m) => m.id)).toEqual(ids(direct).slice(0, 3));
      const rest = await messages(recruiter, {
        peerId: tl.id,
        pageSize: 3,
        page: 2,
      });
      expect(rest.items.map((m) => m.id)).toEqual(ids(direct).slice(3));
    });

    it('pages the conversation list, the newest conversation first', async () => {
      const { boss, manager, tl, recruiter, accounts } = await company();
      await send(manager, 'one', boss);
      await send(tl, 'two', boss);
      await send(boss, 'three', recruiter);
      await send(accounts, 'four', boss);
      await send(boss, 'five', tl);

      const all = await conversations(boss);
      expect(all.total).toBe(4);
      // tl got the newest message (five), then accounts (four), recruiter (three), manager (one).
      expect(all.items.map((c) => [c.peer.id, c.lastMessage.body])).toEqual([
        [tl.id, 'five'],
        [accounts.id, 'four'],
        [recruiter.id, 'three'],
        [manager.id, 'one'],
      ]);
      const second = await conversations(boss, { pageSize: 3, page: 2 });
      expect(second).toMatchObject({ total: 4, page: 2, pageSize: 3 });
      expect(second.items.map((c) => c.peer.id)).toEqual([manager.id]);
    });
  });

  describe('unread counts', () => {
    it('counts messages from others, clears on read, and never moves back', async () => {
      const { tl, recruiter } = await company();
      expect(await unread(recruiter)).toEqual({
        total: 0,
        company: 0,
        direct: 0,
      });

      const one = await send(tl, 'dm one', recruiter);
      const two = await send(tl, 'dm two', recruiter);
      await send(recruiter, 'my own reply', tl);
      expect(await unread(recruiter)).toEqual({
        total: 2,
        company: 0,
        direct: 2,
      });
      expect(await unread(tl)).toEqual({ total: 1, company: 0, direct: 1 });

      const list = await conversations(recruiter);
      expect(list.items).toHaveLength(1);
      expect(list.items[0]).toMatchObject({ peer: { id: tl.id }, unread: 2 });

      // Reading up to the older message leaves the newer one unread.
      let res = await markRead(recruiter, one.id, tl);
      expect(res.status).toBe(200);
      expect(res.body).toEqual({ total: 1, company: 0, direct: 1 });
      res = await markRead(recruiter, two.id, tl);
      expect(res.body).toEqual({ total: 0, company: 0, direct: 0 });
      // An older message does not bring the count back.
      res = await markRead(recruiter, one.id, tl);
      expect(res.body.total).toBe(0);
      expect((await conversations(recruiter)).items[0].unread).toBe(0);

      // A message that arrives after the read is unread again.
      await send(tl, 'dm three', recruiter);
      expect(await unread(recruiter)).toEqual({
        total: 1,
        company: 0,
        direct: 1,
      });
    });

    it('counts the channel apart from direct messages, and a read in one leaves the other', async () => {
      const { tl, recruiter, accounts } = await company();
      const tag = randomUUID();
      const channel = await send(tl, `to all ${tag}`);
      await send(accounts, `to all too ${tag}`);
      const dm = await send(tl, 'just you', recruiter);
      await send(recruiter, 'mine', undefined);
      // The recruiter's own channel post is not unread for them.
      expect(await unread(recruiter)).toEqual({
        total: 3,
        company: 2,
        direct: 1,
      });
      expect((await conversations(recruiter)).company.unread).toBe(2);

      const newest = (await messages(recruiter, { q: tag })).items[0];
      expect(newest.id).not.toBe(channel.id);
      const res = await markRead(recruiter, newest.id);
      expect(res.body).toEqual({ total: 1, company: 0, direct: 1 });
      expect((await markRead(recruiter, dm.id, tl)).body.total).toBe(0);
    });

    it('counts only live messages, and an archived one stops being unread', async () => {
      const { boss, tl, recruiter } = await company();
      const posted = await send(tl, `to archive ${randomUUID()}`);
      expect((await unread(recruiter)).company).toBe(1);
      await http()
        .post(`/api/v1/chat/messages/${posted.id}/archive`)
        .set('Cookie', await sessionFor(boss))
        .set('X-Requested-With', 'fetch')
        .expect(200);
      expect((await unread(recruiter)).company).toBe(0);
      // Reading up to an archived message is not possible: it is gone.
      expect((await markRead(recruiter, posted.id)).status).toBe(404);
    });

    it('starts a new person with no history unread, and survives two reads at once', async () => {
      const { tl } = await company();
      await send(tl, `old news ${randomUUID()}`);
      const newcomer = await createDeepa('RECRUITER', tl.id, {
        createdAt: new Date(Date.now() + 1000),
      });
      expect(await unread(newcomer)).toEqual({
        total: 0,
        company: 0,
        direct: 0,
      });

      const dm = await send(tl, 'welcome', newcomer);
      const results = await Promise.all([
        markRead(newcomer, dm.id, tl),
        markRead(newcomer, dm.id, tl),
      ]);
      expect(results.map((r) => r.status)).toEqual([200, 200]);
      expect(
        await prisma.chatRead.count({ where: { userId: newcomer.id } }),
      ).toBe(1);
    });
  });

  describe('archive', () => {
    it('lets the Owner archive a channel message, who and when kept, and hides it', async () => {
      const { boss, tl } = await company();
      const tag = randomUUID();
      const posted = await send(tl, `remove me ${tag}`);
      const res = await http()
        .post(`/api/v1/chat/messages/${posted.id}/archive`)
        .set('Cookie', await sessionFor(boss))
        .set('X-Requested-With', 'fetch')
        .expect(200);
      expect(res.body.archivedAt).toEqual(expect.any(String));
      expect((await messages(tl, { q: tag })).total).toBe(0);
      const row = await prisma.chatMessage.findUniqueOrThrow({
        where: { id: posted.id },
      });
      expect(row.archivedById).toBe(boss.id);
      // Kept, not deleted; a second archive is a 404 and keeps the first.
      await http()
        .post(`/api/v1/chat/messages/${posted.id}/archive`)
        .set('Cookie', await sessionFor(boss))
        .set('X-Requested-With', 'fetch')
        .expect(404);
    });

    it.each(['MANAGER', 'TL', 'RECRUITER', 'ACCOUNTS'] as const)(
      'is 403 for a %s, even on their own message',
      async (role) => {
        const people = await company();
        const user = Object.values(people).find((p) => p.role === role)!;
        const posted = await send(user, `mine ${randomUUID()}`);
        await http()
          .post(`/api/v1/chat/messages/${posted.id}/archive`)
          .set('Cookie', await sessionFor(user))
          .set('X-Requested-With', 'fetch')
          .expect(403);
      },
    );

    it('is 404 for an unknown message and 400 for a bad id', async () => {
      const { boss } = await company();
      const cookie = await sessionFor(boss);
      await http()
        .post(`/api/v1/chat/messages/${randomUUID()}/archive`)
        .set('Cookie', cookie)
        .set('X-Requested-With', 'fetch')
        .expect(404);
      await http()
        .post('/api/v1/chat/messages/nope/archive')
        .set('Cookie', cookie)
        .set('X-Requested-With', 'fetch')
        .expect(400);
    });
  });

  describe('chatMessageScope on the database', () => {
    it('gives the channel to every role and a conversation to its two people only', async () => {
      const { boss, tl, recruiter, accounts } = await company();
      const channel = await send(tl, `scope channel ${randomUUID()}`);
      const tlToRec = await send(tl, 'scope one', recruiter);
      const recToTl = await send(recruiter, 'scope two', tl);
      const recToAcc = await send(recruiter, 'scope three', accounts);
      const ids = [channel.id, tlToRec.id, recToTl.id, recToAcc.id];
      const visible = async (user: TestUser, peer: TestUser | null) => {
        const rows = await prisma.chatMessage.findMany({
          where: {
            AND: [
              chatMessageScope(user, peer?.id ?? null),
              { id: { in: ids } },
            ],
          },
          select: { id: true },
        });
        return rows.map((row) => row.id).sort();
      };
      const sorted = (...list: string[]) => list.sort();

      // The channel: every role, whoever wrote it.
      for (const user of [boss, tl, recruiter, accounts]) {
        expect(await visible(user, null)).toEqual([channel.id]);
      }
      // A conversation is the same set of messages from either end.
      expect(await visible(tl, recruiter)).toEqual(
        sorted(tlToRec.id, recToTl.id),
      );
      expect(await visible(recruiter, tl)).toEqual(
        sorted(tlToRec.id, recToTl.id),
      );
      expect(await visible(recruiter, accounts)).toEqual([recToAcc.id]);
      expect(await visible(accounts, recruiter)).toEqual([recToAcc.id]);
      // Nobody else reaches it, whatever their role, the Owner included.
      expect(await visible(boss, recruiter)).toEqual([]);
      expect(await visible(boss, tl)).toEqual([]);
      expect(await visible(accounts, tl)).toEqual([]);
      expect(await visible(tl, accounts)).toEqual([]);
    });
  });

  describe('database rules', () => {
    it('refuses a blank body, a message to oneself and an archived direct message', async () => {
      const { tl, recruiter } = await company();
      const make = (data: {
        body?: string;
        recipientId?: string | null;
        archivedAt?: Date;
      }) =>
        prisma.chatMessage.create({
          data: { senderId: tl.id, body: 'ok', recipientId: null, ...data },
        });
      await expect(make({ body: '  ' })).rejects.toThrow();
      await expect(
        make({ body: 'x'.repeat(CHAT_MESSAGE_MAX + 1) }),
      ).rejects.toThrow();
      await expect(make({ recipientId: tl.id })).rejects.toThrow();
      await expect(
        make({ recipientId: recruiter.id, archivedAt: new Date() }),
      ).rejects.toThrow();
    });
  });
});
