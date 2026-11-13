import { BadRequestException, NotFoundException } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { ChatService } from './chat.service.js';

const AGENCY = '00000000-0000-4000-8000-0000000000aa';
const me = { id: 'me', name: 'Deepa', role: 'RECRUITER' as const, agencyId: AGENCY };
const boss = { id: 'boss', name: 'Owner', role: 'BOSS' as const, agencyId: AGENCY };
const NOW = new Date('2026-11-13T06:00:00Z');
const PAGE = { page: 2, pageSize: 10 } as never;

const msg = (over: Record<string, unknown> = {}) => ({
  id: 'm1', body: 'Hello', sender: { id: 'me', name: 'Deepa', role: 'RECRUITER' }, recipientId: null, createdAt: NOW, archivedAt: null, ...over,
});

function setup() {
  const db = {
    $transaction: vi.fn(async (arg: Promise<unknown>[]) => Promise.all(arg)),
    $queryRaw: vi.fn().mockResolvedValue([]),
    user: { findFirst: vi.fn().mockResolvedValue({ id: 'p1' }), findMany: vi.fn().mockResolvedValue([]) },
    chatMessage: {
      findFirst: vi.fn().mockResolvedValue(null), findMany: vi.fn().mockResolvedValue([msg()]), count: vi.fn().mockResolvedValue(1),
      create: vi.fn().mockResolvedValue(msg()), updateMany: vi.fn().mockResolvedValue({ count: 1 }), findUniqueOrThrow: vi.fn().mockResolvedValue(msg({ archivedAt: NOW })),
    },
    chatRead: { updateMany: vi.fn().mockResolvedValue({ count: 1 }), findFirst: vi.fn().mockResolvedValue(null), create: vi.fn() },
  };
  return { service: new ChatService(db as unknown as PrismaService), db };
}

/** `$queryRaw` answers in the order the service asks: lasts, count, unread (conversations); unread alone elsewhere. */
function conversationRaw(db: ReturnType<typeof setup>['db'], lasts: unknown[], total: unknown[], unread: unknown[]) {
  db.$queryRaw.mockResolvedValueOnce(lasts).mockResolvedValueOnce(total).mockResolvedValueOnce(unread);
}

describe('conversations', () => {
  it('lists the people the caller exchanged live messages with, newest first, with unread counts and the company channel summary', async () => {
    const { service, db } = setup();
    conversationRaw(
      db,
      [
        { peerId: 'p1', body: 'Hi Deepa', senderId: 'p1', createdAt: NOW },
        { peerId: 'p2', body: 'Sent by me', senderId: 'me', createdAt: NOW },
        { peerId: 'gone', body: 'x', senderId: 'gone', createdAt: NOW },
      ],
      [{ total: 3 }],
      [{ peerId: 'p1', unread: 2 }, { peerId: null, unread: 4 }],
    );
    db.user.findMany.mockResolvedValue([
      { id: 'p1', name: 'Asha', role: 'TL', archivedAt: null },
      { id: 'p2', name: 'Ravi', role: 'MANAGER', archivedAt: NOW },
    ]);
    db.chatMessage.findFirst.mockResolvedValue({ body: 'Welcome', senderId: 'boss', sender: { name: 'Owner' }, createdAt: NOW });
    const out = await service.conversations(me, PAGE);
    expect(db.user.findMany.mock.calls[0][0].where).toMatchObject({ id: { in: ['p1', 'p2', 'gone'] }, agencyId: AGENCY });
    expect(out.items.map((i) => i.peer.id)).toEqual(['p1', 'p2']);
    expect(out.items[0]).toMatchObject({ peerArchived: false, unread: 2, lastMessage: { senderName: 'Asha', body: 'Hi Deepa' } });
    expect(out.items[1]).toMatchObject({ peerArchived: true, unread: 0, lastMessage: { senderName: 'Deepa' } });
    expect(out.items[0].peer).not.toHaveProperty('archivedAt');
    expect(out.company).toEqual({ lastMessage: { body: 'Welcome', senderId: 'boss', senderName: 'Owner', createdAt: NOW.toISOString() }, unread: 4 });
    expect(out.total).toBe(3);
    expect(out).toMatchObject({ page: 2, pageSize: 10 });
  });

  it('answers an empty list, no channel message and zero unread for a new person', async () => {
    const { service, db } = setup();
    conversationRaw(db, [], [], []);
    const out = await service.conversations(me, PAGE);
    expect(out).toMatchObject({ items: [], total: 0, company: { lastMessage: null, unread: 0 } });
  });

  it('binds the channel message to the caller scope and live messages', async () => {
    const { service, db } = setup();
    conversationRaw(db, [], [], []);
    await service.conversations(me, PAGE);
    const where = db.chatMessage.findFirst.mock.calls[0][0].where;
    expect(where.AND[1]).toEqual({ archivedAt: null });
  });
});

describe('messages', () => {
  it('reads the company channel for anyone in the agency, live messages only, newest first', async () => {
    const { service, db } = setup();
    const out = await service.messages(me, { ...(PAGE as object), q: 'hello' } as never);
    const and = db.chatMessage.findMany.mock.calls[0][0].where.AND;
    expect(and).toContainEqual({ archivedAt: null });
    expect(and).toContainEqual({ body: { contains: 'hello', mode: 'insensitive' } });
    expect(out.items[0]).toMatchObject({ body: 'Hello', createdAt: NOW.toISOString(), archivedAt: null });
    expect(db.user.findFirst).not.toHaveBeenCalled();
  });

  it('reads a direct conversation only with a person of the caller agency, allowing an archived one, and is 404 for oneself or a stranger', async () => {
    const { service, db } = setup();
    await service.messages(me, { ...(PAGE as object), peerId: 'p1' } as never);
    expect(db.user.findFirst.mock.calls[0][0].where).toEqual({ id: 'p1', agencyId: AGENCY });
    await expect(service.messages(me, { ...(PAGE as object), peerId: 'me' } as never)).rejects.toThrow('This person was not found.');
    db.user.findFirst.mockResolvedValue(null);
    await expect(service.messages(me, { ...(PAGE as object), peerId: 'x' } as never)).rejects.toBeInstanceOf(NotFoundException);
  });

  it('shows an archived message with its archive time', async () => {
    const { service, db } = setup();
    db.chatMessage.findMany.mockResolvedValue([msg({ archivedAt: NOW })]);
    expect((await service.messages(me, PAGE)).items[0].archivedAt).toBe(NOW.toISOString());
  });
});

describe('send', () => {
  it('posts to the channel as the caller, with the time set here', async () => {
    const { service, db } = setup();
    await service.send(me, { body: 'Hi all' } as never);
    const data = db.chatMessage.create.mock.calls[0][0].data;
    expect(data).toMatchObject({ senderId: 'me', recipientId: null, body: 'Hi all' });
    expect(data.createdAt).toBeInstanceOf(Date);
  });

  it('sends to one active person of the agency, never to oneself, an archived or an unknown person', async () => {
    const { service, db } = setup();
    await service.send(me, { body: 'Hi', peerId: 'p1' } as never);
    expect(db.user.findFirst.mock.calls[0][0].where).toEqual({ id: 'p1', agencyId: AGENCY, archivedAt: null });
    expect(db.chatMessage.create.mock.calls[0][0].data.recipientId).toBe('p1');
    await expect(service.send(me, { body: 'x', peerId: 'me' } as never)).rejects.toBeInstanceOf(BadRequestException);
    db.user.findFirst.mockResolvedValue(null);
    await expect(service.send(me, { body: 'x', peerId: 'gone' } as never)).rejects.toThrow('This person was not found.');
  });
});

describe('markRead', () => {
  const unreadRows = (db: ReturnType<typeof setup>['db']) => db.$queryRaw.mockResolvedValue([{ peerId: null, unread: 1 }, { peerId: 'p1', unread: 2 }]);

  it('is 404 for a message the caller may not read or that is archived', async () => {
    const { service, db } = setup();
    db.chatMessage.findFirst.mockResolvedValue(null);
    await expect(service.markRead(me, { messageId: 'm9' } as never)).rejects.toThrow('This message was not found.');
    expect(db.chatMessage.findFirst.mock.calls[0][0].where.AND[2]).toEqual({ archivedAt: null });
  });

  it('moves the read marker forward to the shown message and answers the unread totals', async () => {
    const { service, db } = setup();
    db.chatMessage.findFirst.mockResolvedValue({ createdAt: NOW });
    unreadRows(db);
    const out = await service.markRead(me, { messageId: 'm1' } as never);
    expect(db.chatRead.updateMany).toHaveBeenCalledWith({ where: { userId: 'me', peerId: null, lastReadAt: { lt: NOW } }, data: { lastReadAt: NOW } });
    expect(db.chatRead.create).not.toHaveBeenCalled();
    expect(out).toEqual({ total: 3, company: 1, direct: 2 });
  });

  it('checks the peer first for a direct conversation', async () => {
    const { service, db } = setup();
    db.chatMessage.findFirst.mockResolvedValue({ createdAt: NOW });
    await service.markRead(me, { messageId: 'm1', peerId: 'p1' } as never);
    expect(db.user.findFirst).toHaveBeenCalledOnce();
    expect(db.chatRead.updateMany.mock.calls[0][0].where).toMatchObject({ userId: 'me', peerId: 'p1' });
  });

  it('leaves the marker alone when it already is at or past the message', async () => {
    const { service, db } = setup();
    db.chatMessage.findFirst.mockResolvedValue({ createdAt: NOW });
    db.chatRead.updateMany.mockResolvedValue({ count: 0 });
    db.chatRead.findFirst.mockResolvedValue({ id: 'r1' });
    await service.markRead(me, { messageId: 'm1' } as never);
    expect(db.chatRead.create).not.toHaveBeenCalled();
  });

  it('creates the marker when there is none yet', async () => {
    const { service, db } = setup();
    db.chatMessage.findFirst.mockResolvedValue({ createdAt: NOW });
    db.chatRead.updateMany.mockResolvedValue({ count: 0 });
    await service.markRead(me, { messageId: 'm1' } as never);
    expect(db.chatRead.create).toHaveBeenCalledWith({ data: { userId: 'me', peerId: null, lastReadAt: NOW } });
  });

  it('moves the marker another request just made when the create loses the race, and rethrows other errors', async () => {
    const a = setup();
    a.db.chatMessage.findFirst.mockResolvedValue({ createdAt: NOW });
    a.db.chatRead.updateMany.mockResolvedValue({ count: 0 });
    a.db.chatRead.create.mockRejectedValue(new Prisma.PrismaClientKnownRequestError('dup', { code: 'P2002', clientVersion: 't' }));
    await a.service.markRead(me, { messageId: 'm1' } as never);
    expect(a.db.chatRead.updateMany).toHaveBeenCalledTimes(2);
    const b = setup();
    b.db.chatMessage.findFirst.mockResolvedValue({ createdAt: NOW });
    b.db.chatRead.updateMany.mockResolvedValue({ count: 0 });
    b.db.chatRead.create.mockRejectedValue(new Error('db'));
    await expect(b.service.markRead(me, { messageId: 'm1' } as never)).rejects.toThrow('db');
  });
});

describe('archive', () => {
  it('lets the Owner archive a live company message, stamping who, and is 404 for a direct message or one already archived', async () => {
    const { service, db } = setup();
    db.chatMessage.findFirst.mockResolvedValue({ id: 'm1' });
    const out = await service.archive(boss, 'm1');
    expect(db.chatMessage.updateMany).toHaveBeenCalledWith({
      where: { id: 'm1', recipientId: null, archivedAt: null },
      data: { archivedAt: expect.any(Date), archivedById: 'boss' },
    });
    expect(out.archivedAt).toBe(NOW.toISOString());
    db.chatMessage.findFirst.mockResolvedValue(null);
    await expect(service.archive(boss, 'm1')).rejects.toThrow('This message was not found.');
  });

  it('is 404 when the guarded update archived nothing (another request got there first)', async () => {
    const { service, db } = setup();
    db.chatMessage.findFirst.mockResolvedValue({ id: 'm1' });
    db.chatMessage.updateMany.mockResolvedValue({ count: 0 });
    await expect(service.archive(boss, 'm1')).rejects.toBeInstanceOf(NotFoundException);
  });
});

describe('unread', () => {
  it('adds the channel and the direct conversations', async () => {
    const { service, db } = setup();
    db.$queryRaw.mockResolvedValue([{ peerId: 'p1', unread: 2 }, { peerId: 'p2', unread: 3 }]);
    expect(await service.unread(me)).toEqual({ total: 5, company: 0, direct: 5 });
    db.$queryRaw.mockResolvedValue([]);
    expect(await service.unread(me)).toEqual({ total: 0, company: 0, direct: 0 });
  });
});
