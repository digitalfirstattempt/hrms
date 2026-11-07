import { inAgency } from '../common/agency.js';
import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { SessionUser } from '../auth/dto/session-user.response.js';
import { chatMessageScope } from '../common/data-scope.js';
import { pageArgs } from '../common/pagination.query.js';
import { isUniqueViolation } from '../common/prisma-errors.js';
import { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type {
  ChatChannelSummary,
  ChatConversationPage,
  ChatLastMessage,
  ChatMessagePage,
  ChatMessageResponse,
  ChatUnread,
} from './dto/chat.response.js';
import type { ListChatMessagesQuery } from './dto/list-chat-messages.query.js';
import type { ListConversationsQuery } from './dto/list-conversations.query.js';
import type { MarkChatReadDto } from './dto/mark-chat-read.dto.js';
import type { SendChatMessageDto } from './dto/send-chat-message.dto.js';

type Caller = Pick<SessionUser, 'id' | 'name' | 'role' | 'agencyId'>;

const NO_PERSON = 'This person was not found.';
const NO_MESSAGE = 'This message was not found.';

const PERSON_SELECT = {
  id: true,
  name: true,
  role: true,
} satisfies Prisma.UserSelect;

/** The fields of `ChatMessageResponse`. */
const MESSAGE_SELECT = {
  id: true,
  body: true,
  sender: { select: PERSON_SELECT },
  recipientId: true,
  createdAt: true,
  archivedAt: true,
} satisfies Prisma.ChatMessageSelect;

type MessageRow = Prisma.ChatMessageGetPayload<{
  select: typeof MESSAGE_SELECT;
}>;

function toMessage(row: MessageRow): ChatMessageResponse {
  return {
    id: row.id,
    body: row.body,
    sender: row.sender,
    recipientId: row.recipientId,
    createdAt: row.createdAt.toISOString(),
    archivedAt: row.archivedAt?.toISOString() ?? null,
  };
}

type LastRow = {
  peerId: string;
  body: string;
  senderId: string;
  createdAt: Date;
};
type UnreadRow = { peerId: string | null; unread: number };

function toLast(
  row: { body: string; senderId: string; createdAt: Date },
  senderName: string,
): ChatLastMessage {
  return {
    body: row.body,
    senderId: row.senderId,
    senderName,
    createdAt: row.createdAt.toISOString(),
  };
}

@Injectable()
export class ChatService {
  constructor(private readonly prisma: PrismaService) {}

  /** The channel's row, and the caller's direct conversations (people they exchanged a live message with). */
  async conversations(
    user: Caller,
    query: ListConversationsQuery,
  ): Promise<ChatConversationPage> {
    const { skip, take } = pageArgs(query);
    const me = user.id;
    // One row per other person, with the newest of the conversation's messages in either direction.
    const [lasts, counted, unreadRows, channelLast] = await Promise.all([
      this.prisma.$queryRaw<LastRow[]>`
        SELECT t."peerId", t."body", t."senderId", t."createdAt" FROM (
          SELECT DISTINCT ON (peer."peerId") peer."peerId", m."body", m."senderId", m."createdAt", m."id"
          FROM "chat_messages" m
          JOIN "users" ms ON ms."id" = m."senderId" AND ms."agencyId" = ${user.agencyId}
          JOIN "users" mr ON mr."id" = m."recipientId" AND mr."agencyId" = ${user.agencyId}
          CROSS JOIN LATERAL (
            SELECT CASE WHEN m."senderId" = ${me} THEN m."recipientId" ELSE m."senderId" END AS "peerId"
          ) peer
          WHERE m."recipientId" IS NOT NULL AND m."archivedAt" IS NULL
            AND (m."senderId" = ${me} OR m."recipientId" = ${me})
          ORDER BY peer."peerId", m."createdAt" DESC, m."id" DESC
        ) t
        ORDER BY t."createdAt" DESC, t."id" DESC
        LIMIT ${take} OFFSET ${skip}`,
      this.prisma.$queryRaw<{ total: number }[]>`
        SELECT COUNT(DISTINCT CASE WHEN m."senderId" = ${me} THEN m."recipientId" ELSE m."senderId" END)::int AS "total"
        FROM "chat_messages" m
        JOIN "users" ms ON ms."id" = m."senderId" AND ms."agencyId" = ${user.agencyId}
        JOIN "users" mr ON mr."id" = m."recipientId" AND mr."agencyId" = ${user.agencyId}
        WHERE m."recipientId" IS NOT NULL AND m."archivedAt" IS NULL
          AND (m."senderId" = ${me} OR m."recipientId" = ${me})`,
      this.unreadRows(user),
      this.prisma.chatMessage.findFirst({
        where: { AND: [chatMessageScope(user, null), { archivedAt: null }] },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        select: {
          body: true,
          senderId: true,
          sender: { select: { name: true } },
          createdAt: true,
        },
      }),
    ]);
    const people = await this.prisma.user.findMany({
      where: { id: { in: lasts.map((row) => row.peerId) }, ...inAgency(user) },
      select: { ...PERSON_SELECT, archivedAt: true },
    });
    const byId = new Map(people.map((person) => [person.id, person]));
    const unreadOf = new Map(
      unreadRows.flatMap((row) =>
        row.peerId === null ? [] : [[row.peerId, row.unread] as const],
      ),
    );
    const company: ChatChannelSummary = {
      lastMessage: channelLast
        ? toLast(channelLast, channelLast.sender.name)
        : null,
      unread: unreadRows.find((row) => row.peerId === null)?.unread ?? 0,
    };
    return {
      items: lasts.flatMap((row) => {
        const person = byId.get(row.peerId);
        if (!person) return [];
        const { archivedAt, ...peer } = person;
        return [
          {
            peer,
            peerArchived: archivedAt !== null,
            lastMessage: toLast(
              row,
              row.senderId === me ? user.name : person.name,
            ),
            unread: unreadOf.get(row.peerId) ?? 0,
          },
        ];
      }),
      total: counted[0]?.total ?? 0,
      page: query.page,
      pageSize: query.pageSize,
      company,
    };
  }

  /** A page of one conversation, newest first. A direct one is the caller's own: `chatMessageScope`. */
  async messages(
    user: Caller,
    query: ListChatMessagesQuery,
  ): Promise<ChatMessagePage> {
    const peerId = query.peerId ?? null;
    if (peerId !== null) await this.assertPeer(user, peerId, true);
    const filters: Prisma.ChatMessageWhereInput[] = [
      chatMessageScope(user, peerId),
      { archivedAt: null },
    ];
    if (query.q) {
      filters.push({ body: { contains: query.q, mode: 'insensitive' } });
    }
    const where: Prisma.ChatMessageWhereInput = { AND: filters };
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.chatMessage.findMany({
        where,
        select: MESSAGE_SELECT,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        ...pageArgs(query),
      }),
      this.prisma.chatMessage.count({ where }),
    ]);
    return {
      items: rows.map(toMessage),
      total,
      page: query.page,
      pageSize: query.pageSize,
    };
  }

  /** Posts to the company channel, or to one active person. The sender is always the caller. */
  async send(
    user: Caller,
    dto: SendChatMessageDto,
  ): Promise<ChatMessageResponse> {
    const peerId = dto.peerId ?? null;
    if (peerId !== null) await this.assertPeer(user, peerId, false);
    const row = await this.prisma.chatMessage.create({
      // Set here, not by the column default: the database keeps microseconds, a `Date` keeps
      // milliseconds, and a read marker taken from this value must not fall short of its own message.
      data: {
        senderId: user.id,
        recipientId: peerId,
        body: dto.body,
        createdAt: new Date(),
      },
      select: MESSAGE_SELECT,
    });
    return toMessage(row);
  }

  /**
   * Marks a conversation read up to `messageId`, which must be one of its live messages the caller may read.
   * The marker only moves forward, and only to a message the caller has been shown, so a message that arrives
   * between a poll and this call stays unread.
   */
  async markRead(user: Caller, dto: MarkChatReadDto): Promise<ChatUnread> {
    const peerId = dto.peerId ?? null;
    if (peerId !== null) await this.assertPeer(user, peerId, true);
    const message = await this.prisma.chatMessage.findFirst({
      where: {
        AND: [
          { id: dto.messageId },
          chatMessageScope(user, peerId),
          { archivedAt: null },
        ],
      },
      select: { createdAt: true },
    });
    if (!message) throw new NotFoundException(NO_MESSAGE);
    const key = { userId: user.id, peerId };
    const advance = () =>
      this.prisma.chatRead.updateMany({
        where: { ...key, lastReadAt: { lt: message.createdAt } },
        data: { lastReadAt: message.createdAt },
      });
    if (
      (await advance()).count === 0 &&
      !(await this.prisma.chatRead.findFirst({
        where: key,
        select: { id: true },
      }))
    ) {
      try {
        await this.prisma.chatRead.create({
          data: { ...key, lastReadAt: message.createdAt },
        });
      } catch (error) {
        // Another request made the row first (the two partial unique indexes): move its marker instead.
        if (!isUniqueViolation(error)) throw error;
        await advance();
      }
    }
    return this.unread(user);
  }

  /** The Owner archives a company channel message. A direct message is 404: the Owner cannot read it. */
  async archive(user: Caller, id: string): Promise<ChatMessageResponse> {
    const found = await this.prisma.chatMessage.findFirst({
      where: {
        AND: [{ id }, chatMessageScope(user, null), { archivedAt: null }],
      },
      select: { id: true },
    });
    if (!found) throw new NotFoundException(NO_MESSAGE);
    const archived = await this.prisma.chatMessage.updateMany({
      where: { id, recipientId: null, archivedAt: null },
      data: { archivedAt: new Date(), archivedById: user.id },
    });
    if (archived.count === 0) throw new NotFoundException(NO_MESSAGE);
    const row = await this.prisma.chatMessage.findUniqueOrThrow({
      where: { id },
      select: MESSAGE_SELECT,
    });
    return toMessage(row);
  }

  async unread(user: Caller): Promise<ChatUnread> {
    const rows = await this.unreadRows(user);
    const company = rows.find((row) => row.peerId === null)?.unread ?? 0;
    const direct = rows.reduce(
      (sum, row) => (row.peerId === null ? sum : sum + row.unread),
      0,
    );
    return { total: company + direct, company, direct };
  }

  /**
   * Unread messages per conversation (`peerId` null = the channel): live messages from others, in the channel or
   * to the caller, newer than the conversation's read marker. Without a marker everything since the person joined
   * counts, so a new hire does not start with the whole history unread. The SQL twin of `chatMessageScope`.
   */
  private unreadRows(user: Caller): Promise<UnreadRow[]> {
    const me = user.id;
    return this.prisma.$queryRaw<UnreadRow[]>`
      SELECT c."peerId", COUNT(*)::int AS "unread"
      FROM "chat_messages" m
      JOIN "users" u ON u."id" = ${me}
      JOIN "users" ms ON ms."id" = m."senderId" AND ms."agencyId" = u."agencyId"
      CROSS JOIN LATERAL (
        SELECT CASE WHEN m."recipientId" IS NULL THEN NULL ELSE m."senderId" END AS "peerId"
      ) c
      LEFT JOIN "chat_reads" r ON r."userId" = u."id" AND r."peerId" IS NOT DISTINCT FROM c."peerId"
      WHERE m."archivedAt" IS NULL AND m."senderId" <> u."id"
        AND (m."recipientId" IS NULL OR m."recipientId" = u."id")
        AND m."createdAt" > COALESCE(r."lastReadAt", u."createdAt")
      GROUP BY c."peerId"`;
  }

  /**
   * Checks the other person of a direct conversation: 404 when missing (a message to yourself is a 400 when
   * sending, 404 when reading). Reading allows an archived person, so an old conversation stays readable;
   * sending needs an active one.
   */
  private async assertPeer(
    user: Caller,
    peerId: string,
    allowArchived: boolean,
  ): Promise<void> {
    if (peerId === user.id) {
      if (allowArchived) throw new NotFoundException(NO_PERSON);
      throw new BadRequestException('You cannot message yourself.');
    }
    const person = await this.prisma.user.findFirst({
      where: {
        id: peerId,
        ...inAgency(user),
        ...(allowArchived ? {} : { archivedAt: null }),
      },
      select: { id: true },
    });
    if (!person) throw new NotFoundException(NO_PERSON);
  }
}
