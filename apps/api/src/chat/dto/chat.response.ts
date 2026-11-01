import { ROLES, type Page, type Role } from '@fa/shared';
import { ApiProperty } from '@nestjs/swagger';

export class ChatPerson {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty()
  name: string;

  @ApiProperty({ enum: ROLES })
  role: Role;
}

/** A chat message, in a list and as the body of send and archive. */
export class ChatMessageResponse {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty()
  body: string;

  @ApiProperty({ type: ChatPerson })
  sender: ChatPerson;

  @ApiProperty({
    type: String,
    format: 'uuid',
    nullable: true,
    description: 'Who a direct message is for; `null` for the company channel.',
  })
  recipientId: string | null;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt: string;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  archivedAt: string | null;
}

export class ChatMessagePage implements Page<ChatMessageResponse> {
  @ApiProperty({ type: [ChatMessageResponse] })
  items: ChatMessageResponse[];

  @ApiProperty()
  total: number;

  @ApiProperty()
  page: number;

  @ApiProperty()
  pageSize: number;
}

/** The newest message of a conversation, for its row in the list. */
export class ChatLastMessage {
  @ApiProperty()
  body: string;

  @ApiProperty({ format: 'uuid' })
  senderId: string;

  @ApiProperty()
  senderName: string;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt: string;
}

/** The company channel's row: always there, even before the first message. */
export class ChatChannelSummary {
  @ApiProperty({ type: ChatLastMessage, nullable: true })
  lastMessage: ChatLastMessage | null;

  @ApiProperty({
    description: 'Messages from others since the caller last read the channel.',
  })
  unread: number;
}

/** One direct conversation: the other person and its newest message. */
export class ChatConversation {
  @ApiProperty({ type: ChatPerson })
  peer: ChatPerson;

  @ApiProperty({
    description:
      'True once the person is archived: the conversation stays readable but takes no new message.',
  })
  peerArchived: boolean;

  @ApiProperty({ type: ChatLastMessage })
  lastMessage: ChatLastMessage;

  @ApiProperty({
    description:
      'Messages from the person since the caller last read the conversation.',
  })
  unread: number;
}

/** A page of direct conversations, plus the channel's row. */
export class ChatConversationPage implements Page<ChatConversation> {
  @ApiProperty({ type: [ChatConversation] })
  items: ChatConversation[];

  @ApiProperty()
  total: number;

  @ApiProperty()
  page: number;

  @ApiProperty()
  pageSize: number;

  @ApiProperty({ type: ChatChannelSummary })
  company: ChatChannelSummary;
}

/** Unread messages for the caller, for the Chat nav badge. */
export class ChatUnread {
  @ApiProperty()
  total: number;

  @ApiProperty({ description: 'Unread in the company channel.' })
  company: number;

  @ApiProperty({ description: 'Unread in all direct conversations together.' })
  direct: number;
}
