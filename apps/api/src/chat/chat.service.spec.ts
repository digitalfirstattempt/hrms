import { BadRequestException, NotFoundException } from '@nestjs/common';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { chatMessageScope } from '../common/data-scope.js';
import { Prisma } from '../generated/prisma/client.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { ChatService } from './chat.service.js';
import type { ListChatMessagesQuery } from './dto/list-chat-messages.query.js';
import type { ListConversationsQuery } from './dto/list-conversations.query.js';

const ME = '6f1c2a4e-0b7d-4c1e-9a55-2d3f4b5c6d7e';
const PEER = '0b2e7d1a-3c4f-4a5b-8c6d-7e8f9a0b1c2d';
const OTHER = '3e5b8c4d-6f70-4b92-9cde-4f5a6b7c8d9e';
const MESSAGE = '9a1b2c3d-4e5f-4a6b-8c7d-0e1f2a3b4c5d';
const AGENCY = '00000000-0000-4000-8000-000000000001';
const user = {
  agencyId: AGENCY,
  id: ME,
  name: 'Deepa Me',
  role: 'BOSS' as const,
};

const when = new Date('2026-12-05T10:00:00Z');
const messageRow = (extra: Record<string, unknown> = {}) => ({
  id: MESSAGE,
  body: 'Hi',
  sender: { id: ME, name: 'Deepa Me', role: 'BOSS' },
  recipientId: null,
  createdAt: when,
  archivedAt: null,
  ...extra,
});
const conversationsQuery = (extra: Partial<ListConversationsQuery> = {}) =>
  ({ page: 1, pageSize: 20, ...extra }) as ListConversationsQuery;
const messagesQuery = (extra: Partial<ListChatMessagesQuery> = {}) =>
  ({ page: 1, pageSize: 20, ...extra }) as ListChatMessagesQuery;
const uniqueViolation = () =>
  new Prisma.PrismaClientKnownRequestError('dup', {
    code: 'P2002',
    clientVersion: 'test',
  });

type Fn = ReturnType<typeof vi.fn>;

describe('ChatService', () => {
  let prisma: {
    $queryRaw: Fn;
    $transaction: Fn;
    user: { findMany: Fn; findFirst: Fn };
    chatMessage: {
      findFirst: Fn;
      findMany: Fn;
      count: Fn;
      create: Fn;
      updateMany: Fn;
      findUniqueOrThrow: Fn;
    };
    chatRead: { updateMany: Fn; findFirst: Fn; create: Fn };
  };
  let service: ChatService;
  /** What the three raw reads of `conversations` and `unread` answer, by their SQL. */
  let raw: { lasts: unknown[]; total: unknown[]; unread: unknown[] };

  beforeEach(() => {
    raw = { lasts: [], total: [], unread: [] };
    prisma = {
      $queryRaw: vi.fn((strings: TemplateStringsArray) => {
        const sql = strings.join('?');
        if (sql.includes('DISTINCT ON')) return Promise.resolve(raw.lasts);
        if (sql.includes('COUNT(DISTINCT')) return Promise.resolve(raw.total);
        return Promise.resolve(raw.unread);
      }),
      $transaction: vi.fn((arg: unknown) => Promise.all(arg as unknown[])),
      user: {
        findMany: vi.fn().mockResolvedValue([]),
        findFirst: vi.fn().mockResolvedValue({ id: PEER }),
      },
      chatMessage: {
        findFirst: vi.fn().mockResolvedValue(null),
        findMany: vi.fn().mockResolvedValue([]),
        count: vi.fn().mockResolvedValue(0),
        create: vi.fn().mockResolvedValue(messageRow()),
        updateMany: vi.fn().mockResolvedValue({ count: 1 }),
        findUniqueOrThrow: vi
          .fn()
          .mockResolvedValue(messageRow({ archivedAt: when })),
      },
      chatRead: {
        updateMany: vi.fn().mockResolvedValue({ count: 1 }),
        findFirst: vi.fn().mockResolvedValue(null),
        create: vi.fn().mockResolvedValue({}),
      },
    };
    service = new ChatService(prisma as unknown as PrismaService);
  });

  describe('conversations', () => {
    const last = (peerId: string, senderId: string) => ({
      peerId,
      senderId,
      body: 'Hello',
      createdAt: when,
    });

    it('maps each peer with the last message, unread count and archived flag', async () => {
      raw.lasts = [last(PEER, ME), last(OTHER, OTHER)];
      raw.total = [{ total: 2 }];
      raw.unread = [
        { peerId: OTHER, unread: 3 },
        { peerId: null, unread: 9 },
      ];
      prisma.user.findMany.mockResolvedValue([
        { id: PEER, name: 'Deepa Peer', role: 'RECRUITER', archivedAt: null },
        { id: OTHER, name: 'Deepa Gone', role: 'TL', archivedAt: when },
      ]);
      const page = await service.conversations(
        user,
        conversationsQuery({ page: 2, pageSize: 5 }),
      );
      expect(page.items).toEqual([
        {
          peer: { id: PEER, name: 'Deepa Peer', role: 'RECRUITER' },
          peerArchived: false,
          lastMessage: {
            body: 'Hello',
            senderId: ME,
            senderName: 'Deepa Me',
            createdAt: when.toISOString(),
          },
          unread: 0,
        },
        {
          peer: { id: OTHER, name: 'Deepa Gone', role: 'TL' },
          peerArchived: true,
          lastMessage: {
            body: 'Hello',
            senderId: OTHER,
            senderName: 'Deepa Gone',
            createdAt: when.toISOString(),
          },
          unread: 3,
        },
      ]);
      expect(page).toMatchObject({ total: 2, page: 2, pageSize: 5 });
      expect(page.company).toEqual({ lastMessage: null, unread: 9 });
    });

    it('asks the people only inside the agency and drops a peer missing from it', async () => {
      raw.lasts = [last(PEER, PEER), last(OTHER, OTHER)];
      prisma.user.findMany.mockResolvedValue([
        { id: PEER, name: 'Deepa Peer', role: 'TL', archivedAt: null },
      ]);
      const page = await service.conversations(user, conversationsQuery());
      expect(page.items.map((i) => i.peer.id)).toEqual([PEER]);
      expect(prisma.user.findMany).toHaveBeenCalledWith({
        where: { id: { in: [PEER, OTHER] }, agencyId: AGENCY },
        select: { id: true, name: true, role: true, archivedAt: true },
      });
    });

    it('binds the raw SQL to the caller, the agency and the page window', async () => {
      await service.conversations(
        user,
        conversationsQuery({ page: 3, pageSize: 10 }),
      );
      const lastsCall = prisma.$queryRaw.mock.calls.find((c) =>
        (c[0] as TemplateStringsArray).join('?').includes('DISTINCT ON'),
      );
      expect(lastsCall?.slice(1)).toEqual([AGENCY, AGENCY, ME, ME, ME, 10, 20]);
    });

    it('is empty with a zero total and an empty channel when nothing exists', async () => {
      const page = await service.conversations(user, conversationsQuery());
      expect(page).toEqual({
        items: [],
        total: 0,
        page: 1,
        pageSize: 20,
        company: { lastMessage: null, unread: 0 },
      });
    });

    it('reports the channel’s last message by its sender’s name and its unread count', async () => {
      prisma.chatMessage.findFirst.mockResolvedValue({
        body: 'All hands',
        senderId: OTHER,
        sender: { name: 'Deepa' },
        createdAt: when,
      });
      raw.unread = [{ peerId: null, unread: 3 }];
      const page = await service.conversations(user, conversationsQuery());
      expect(page.company).toEqual({
        lastMessage: {
          body: 'All hands',
          senderId: OTHER,
          senderName: 'Deepa',
          createdAt: when.toISOString(),
        },
        unread: 3,
      });
      expect(prisma.chatMessage.findFirst.mock.calls[0][0].where).toEqual({
        AND: [chatMessageScope(user, null), { archivedAt: null }],
      });
    });
  });

  describe('messages', () => {
    it('reads the channel with the null-peer scope and no peer check', async () => {
      await service.messages(user, messagesQuery());
      const where = prisma.chatMessage.findMany.mock.calls[0][0].where;
      expect(where).toEqual({
        AND: [
          { recipientId: null, sender: { agencyId: AGENCY } },
          { archivedAt: null },
        ],
      });
      expect(prisma.chatMessage.count).toHaveBeenCalledWith({ where });
      expect(prisma.user.findFirst).not.toHaveBeenCalled();
    });

    it('pages newest first and answers with ISO dates and the total', async () => {
      prisma.chatMessage.findMany.mockResolvedValue([messageRow()]);
      prisma.chatMessage.count.mockResolvedValue(41);
      const page = await service.messages(
        user,
        messagesQuery({ page: 2, pageSize: 10 }),
      );
      const call = prisma.chatMessage.findMany.mock.calls[0][0];
      expect(call).toMatchObject({
        skip: 10,
        take: 10,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      });
      expect(page).toMatchObject({ total: 41, page: 2, pageSize: 10 });
      expect(page.items[0]).toEqual({
        id: MESSAGE,
        body: 'Hi',
        sender: { id: ME, name: 'Deepa Me', role: 'BOSS' },
        recipientId: null,
        createdAt: when.toISOString(),
        archivedAt: null,
      });
    });

    it('returns an empty page past the end with the real total', async () => {
      prisma.chatMessage.count.mockResolvedValue(3);
      const page = await service.messages(user, messagesQuery({ page: 9 }));
      expect(page.items).toEqual([]);
      expect(page.total).toBe(3);
    });

    it('is a 404 for a conversation with yourself and reads nothing', async () => {
      await expect(
        service.messages(user, messagesQuery({ peerId: ME })),
      ).rejects.toThrow(new NotFoundException('This person was not found.'));
      expect(prisma.chatMessage.findMany).not.toHaveBeenCalled();
    });

    it('is a 404 for a person outside the agency', async () => {
      prisma.user.findFirst.mockResolvedValue(null);
      await expect(
        service.messages(user, messagesQuery({ peerId: PEER })),
      ).rejects.toThrow(new NotFoundException('This person was not found.'));
      expect(prisma.chatMessage.findMany).not.toHaveBeenCalled();
    });

    it('still reads a conversation with an archived person', async () => {
      await service.messages(user, messagesQuery({ peerId: PEER }));
      expect(prisma.user.findFirst).toHaveBeenCalledWith({
        where: { id: PEER, agencyId: AGENCY },
        select: { id: true },
      });
      expect(prisma.chatMessage.findMany.mock.calls[0][0].where.AND[0]).toEqual(
        chatMessageScope(user, PEER),
      );
    });

    it('searches the body case-insensitively', async () => {
      await service.messages(user, messagesQuery({ q: 'invoice' }));
      expect(
        prisma.chatMessage.findMany.mock.calls[0][0].where.AND,
      ).toContainEqual({ body: { contains: 'invoice', mode: 'insensitive' } });
    });
  });

  describe('send', () => {
    it('posts to the channel with the caller as sender and a null recipient', async () => {
      const before = Date.now();
      const sent = await service.send(user, { body: 'Hi' } as never);
      const data = prisma.chatMessage.create.mock.calls[0][0].data;
      expect(data).toMatchObject({
        senderId: ME,
        recipientId: null,
        body: 'Hi',
      });
      expect(data.createdAt).toBeInstanceOf(Date);
      expect(data.createdAt.getTime()).toBeGreaterThanOrEqual(before);
      expect(sent.id).toBe(MESSAGE);
      expect(prisma.user.findFirst).not.toHaveBeenCalled();
    });

    it('never takes the sender from the body', async () => {
      await service.send(user, {
        body: 'Hi',
        senderId: OTHER,
      } as never);
      expect(prisma.chatMessage.create.mock.calls[0][0].data.senderId).toBe(ME);
    });

    it('refuses a message to yourself (400) and writes nothing', async () => {
      await expect(
        service.send(user, { body: 'Hi', peerId: ME } as never),
      ).rejects.toThrow(
        new BadRequestException('You cannot message yourself.'),
      );
      expect(prisma.chatMessage.create).not.toHaveBeenCalled();
    });

    it('refuses an archived or out-of-agency person (404)', async () => {
      prisma.user.findFirst.mockResolvedValue(null);
      await expect(
        service.send(user, { body: 'Hi', peerId: PEER } as never),
      ).rejects.toThrow(new NotFoundException('This person was not found.'));
      expect(prisma.user.findFirst).toHaveBeenCalledWith({
        where: { id: PEER, agencyId: AGENCY, archivedAt: null },
        select: { id: true },
      });
      expect(prisma.chatMessage.create).not.toHaveBeenCalled();
    });

    it('sends a direct message to an active person', async () => {
      await service.send(user, { body: 'Hi', peerId: PEER } as never);
      expect(prisma.chatMessage.create.mock.calls[0][0].data.recipientId).toBe(
        PEER,
      );
    });
  });

  describe('markRead', () => {
    const readAt = new Date('2026-12-05T10:00:00.123Z');

    beforeEach(() => {
      prisma.chatMessage.findFirst.mockResolvedValue({ createdAt: readAt });
    });

    it('is a 404 for a message outside the conversation, and writes no marker', async () => {
      prisma.chatMessage.findFirst.mockResolvedValue(null);
      await expect(
        service.markRead(user, { messageId: MESSAGE } as never),
      ).rejects.toThrow(new NotFoundException('This message was not found.'));
      expect(prisma.chatMessage.findFirst.mock.calls[0][0].where).toEqual({
        AND: [
          { id: MESSAGE },
          chatMessageScope(user, null),
          { archivedAt: null },
        ],
      });
      expect(prisma.chatRead.updateMany).not.toHaveBeenCalled();
      expect(prisma.chatRead.create).not.toHaveBeenCalled();
    });

    it('moves an existing marker forward only, with no create', async () => {
      raw.unread = [{ peerId: null, unread: 2 }];
      const unread = await service.markRead(user, {
        messageId: MESSAGE,
      } as never);
      expect(prisma.chatRead.updateMany).toHaveBeenCalledWith({
        where: { userId: ME, peerId: null, lastReadAt: { lt: readAt } },
        data: { lastReadAt: readAt },
      });
      expect(prisma.chatRead.findFirst).not.toHaveBeenCalled();
      expect(prisma.chatRead.create).not.toHaveBeenCalled();
      expect(unread).toEqual({ total: 2, company: 2, direct: 0 });
    });

    it('creates the marker when none exists, with the peer id for a direct conversation', async () => {
      prisma.chatRead.updateMany.mockResolvedValue({ count: 0 });
      await service.markRead(user, {
        messageId: MESSAGE,
        peerId: PEER,
      } as never);
      expect(prisma.chatRead.create).toHaveBeenCalledWith({
        data: { userId: ME, peerId: PEER, lastReadAt: readAt },
      });
      expect(
        prisma.chatMessage.findFirst.mock.calls[0][0].where.AND[1],
      ).toEqual(chatMessageScope(user, PEER));
    });

    it('creates the channel marker with a null peer', async () => {
      prisma.chatRead.updateMany.mockResolvedValue({ count: 0 });
      await service.markRead(user, { messageId: MESSAGE } as never);
      expect(prisma.chatRead.create).toHaveBeenCalledWith({
        data: { userId: ME, peerId: null, lastReadAt: readAt },
      });
    });

    it('keeps a newer marker and creates no second row', async () => {
      prisma.chatRead.updateMany.mockResolvedValue({ count: 0 });
      prisma.chatRead.findFirst.mockResolvedValue({ id: 'r1' });
      await service.markRead(user, { messageId: MESSAGE } as never);
      expect(prisma.chatRead.findFirst).toHaveBeenCalledWith({
        where: { userId: ME, peerId: null },
        select: { id: true },
      });
      expect(prisma.chatRead.create).not.toHaveBeenCalled();
    });

    it('survives a racing create by advancing the other row', async () => {
      prisma.chatRead.updateMany
        .mockResolvedValueOnce({ count: 0 })
        .mockResolvedValueOnce({ count: 1 });
      prisma.chatRead.create.mockRejectedValue(uniqueViolation());
      await expect(
        service.markRead(user, { messageId: MESSAGE } as never),
      ).resolves.toEqual({ total: 0, company: 0, direct: 0 });
      expect(prisma.chatRead.updateMany).toHaveBeenCalledTimes(2);
    });

    it('rethrows any other create error unchanged', async () => {
      prisma.chatRead.updateMany.mockResolvedValue({ count: 0 });
      const failure = new Error('connection lost');
      prisma.chatRead.create.mockRejectedValue(failure);
      await expect(
        service.markRead(user, { messageId: MESSAGE } as never),
      ).rejects.toBe(failure);
      expect(prisma.chatRead.updateMany).toHaveBeenCalledTimes(1);
    });

    it('checks the peer first: yourself is a 404 and nothing is read', async () => {
      await expect(
        service.markRead(user, { messageId: MESSAGE, peerId: ME } as never),
      ).rejects.toThrow(new NotFoundException('This person was not found.'));
      expect(prisma.chatMessage.findFirst).not.toHaveBeenCalled();
    });
  });

  describe('archive', () => {
    it('is a 404 for a direct message and writes nothing', async () => {
      prisma.chatMessage.findFirst.mockResolvedValue(null);
      await expect(service.archive(user, MESSAGE)).rejects.toThrow(
        new NotFoundException('This message was not found.'),
      );
      expect(prisma.chatMessage.findFirst.mock.calls[0][0].where).toEqual({
        AND: [
          { id: MESSAGE },
          chatMessageScope(user, null),
          { archivedAt: null },
        ],
      });
      expect(prisma.chatMessage.updateMany).not.toHaveBeenCalled();
    });

    it('is a 404 when someone archived it in between', async () => {
      prisma.chatMessage.findFirst.mockResolvedValue({ id: MESSAGE });
      prisma.chatMessage.updateMany.mockResolvedValue({ count: 0 });
      await expect(service.archive(user, MESSAGE)).rejects.toThrow(
        new NotFoundException('This message was not found.'),
      );
      expect(prisma.chatMessage.findUniqueOrThrow).not.toHaveBeenCalled();
    });

    it('stamps who and when, only on a live channel message, and returns the row', async () => {
      prisma.chatMessage.findFirst.mockResolvedValue({ id: MESSAGE });
      const archived = await service.archive(user, MESSAGE);
      const call = prisma.chatMessage.updateMany.mock.calls[0][0];
      expect(call.where).toEqual({
        id: MESSAGE,
        recipientId: null,
        archivedAt: null,
      });
      expect(call.data).toEqual({
        archivedAt: expect.any(Date),
        archivedById: ME,
      });
      expect(archived.archivedAt).toBe(when.toISOString());
    });
  });

  describe('unread', () => {
    it('splits the company channel from direct conversations', async () => {
      raw.unread = [
        { peerId: null, unread: 2 },
        { peerId: 'P1', unread: 3 },
        { peerId: 'P2', unread: 1 },
      ];
      await expect(service.unread(user)).resolves.toEqual({
        total: 6,
        company: 2,
        direct: 4,
      });
    });

    it('is all zero with no rows', async () => {
      await expect(service.unread(user)).resolves.toEqual({
        total: 0,
        company: 0,
        direct: 0,
      });
    });

    it('counts direct messages when the channel has none', async () => {
      raw.unread = [{ peerId: 'P1', unread: 5 }];
      await expect(service.unread(user)).resolves.toEqual({
        total: 5,
        company: 0,
        direct: 5,
      });
    });

    it('binds the unread SQL to the caller', async () => {
      await service.unread(user);
      expect(prisma.$queryRaw.mock.calls[0].slice(1)).toEqual([ME]);
    });
  });
});
