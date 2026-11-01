import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
} from '@nestjs/swagger';
import { CurrentUser } from '../auth/current-user.decorator.js';
import { SessionUser } from '../auth/dto/session-user.response.js';
import { PassiveRequest } from '../auth/passive-request.decorator.js';
import { Roles } from '../auth/roles.decorator.js';
import { ChatService } from './chat.service.js';
import {
  ChatConversationPage,
  ChatMessagePage,
  ChatMessageResponse,
  ChatUnread,
} from './dto/chat.response.js';
import { ListChatMessagesQuery } from './dto/list-chat-messages.query.js';
import { ListConversationsQuery } from './dto/list-conversations.query.js';
import { MarkChatReadDto } from './dto/mark-chat-read.dto.js';
import { SendChatMessageDto } from './dto/send-chat-message.dto.js';

/**
 * Company chat (T-812, D-TBD). Every signed-in role reads and writes the company channel and its own direct
 * conversations (no `@Roles`, like the `chat` NavItem); only the Owner archives, and only channel messages.
 * The three reads are polled by the web app on a timer, so they are passive requests (D-132).
 */
@Controller('chat')
export class ChatController {
  constructor(private readonly chat: ChatService) {}

  /** The channel's row and a page of the caller's direct conversations, newest message first. */
  @Get('conversations')
  @PassiveRequest()
  @ApiOkResponse({ type: ChatConversationPage })
  conversations(
    @CurrentUser() user: SessionUser,
    @Query() query: ListConversationsQuery,
  ): Promise<ChatConversationPage> {
    return this.chat.conversations(user, query);
  }

  /** Messages of the company channel, or of the direct conversation with `peerId`; newest first. */
  @Get('messages')
  @PassiveRequest()
  @ApiOkResponse({ type: ChatMessagePage })
  @ApiNotFoundResponse({ description: 'The person was not found.' })
  messages(
    @CurrentUser() user: SessionUser,
    @Query() query: ListChatMessagesQuery,
  ): Promise<ChatMessagePage> {
    return this.chat.messages(user, query);
  }

  @Get('unread')
  @PassiveRequest()
  @ApiOkResponse({ type: ChatUnread })
  unread(@CurrentUser() user: SessionUser): Promise<ChatUnread> {
    return this.chat.unread(user);
  }

  @Post('messages')
  @ApiCreatedResponse({ type: ChatMessageResponse })
  @ApiBadRequestResponse({
    description: 'Empty or too long text, or a message to yourself.',
  })
  @ApiNotFoundResponse({
    description: 'The person was not found or is archived.',
  })
  send(
    @CurrentUser() user: SessionUser,
    @Body() body: SendChatMessageDto,
  ): Promise<ChatMessageResponse> {
    return this.chat.send(user, body);
  }

  /** Marks a conversation read up to a message the caller has seen; the answer is their new unread counts. */
  @Post('read')
  @HttpCode(200)
  @ApiOkResponse({ type: ChatUnread })
  @ApiNotFoundResponse({
    description: 'The message is not in a conversation the caller may read.',
  })
  read(
    @CurrentUser() user: SessionUser,
    @Body() body: MarkChatReadDto,
  ): Promise<ChatUnread> {
    return this.chat.markRead(user, body);
  }

  @Post('messages/:id/archive')
  @Roles('BOSS')
  @HttpCode(200)
  @ApiOkResponse({ type: ChatMessageResponse })
  @ApiForbiddenResponse({ description: 'Only the Owner archives a message.' })
  @ApiNotFoundResponse({
    description: 'Not found, already archived, or a direct message.',
  })
  archive(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<ChatMessageResponse> {
    return this.chat.archive(user, id);
  }
}
