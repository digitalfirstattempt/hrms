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
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
} from '@nestjs/swagger';
import { CurrentUser } from '../auth/current-user.decorator.js';
import { SessionUser } from '../auth/dto/session-user.response.js';
import { RequirePermission } from '../permissions/require-permission.decorator.js';
import { AnnouncementsService } from './announcements.service.js';
import {
  AnnouncementPage,
  AnnouncementResponse,
} from './dto/announcement.response.js';
import { CreateAnnouncementDto } from './dto/create-announcement.dto.js';
import { ListAnnouncementsQuery } from './dto/list-announcements.query.js';
import { VoteAnnouncementDto } from './dto/vote-announcement.dto.js';

/**
 * Announcements (T-404, D-018). Every signed-in role reads the ones meant for them (the list has
 * no `@Roles`, like the `announcements` NavItem) and votes in their polls. The Owner, Managers and
 * TLs post and archive.
 */
@Controller('announcements')
export class AnnouncementsController {
  constructor(private readonly announcements: AnnouncementsService) {}

  @Get()
  @ApiOkResponse({ type: AnnouncementPage })
  list(
    @CurrentUser() user: SessionUser,
    @Query() query: ListAnnouncementsQuery,
  ): Promise<AnnouncementPage> {
    return this.announcements.list(user, query);
  }

  @Post()
  @RequirePermission('announcements', 'create')
  @ApiCreatedResponse({ type: AnnouncementResponse })
  @ApiBadRequestResponse({
    description: 'Missing or too long title or message.',
  })
  @ApiForbiddenResponse({ description: 'The role may not post.' })
  create(
    @CurrentUser() user: SessionUser,
    @Body() body: CreateAnnouncementDto,
  ): Promise<AnnouncementResponse> {
    return this.announcements.create(user, body);
  }

  /** Every role that reads the announcement may vote once (T-413, D-026), so no `@Roles`. */
  @Post(':id/vote')
  @HttpCode(200)
  @ApiOkResponse({ type: AnnouncementResponse })
  @ApiBadRequestResponse({
    description: 'No poll on this announcement, or not one of its options.',
  })
  @ApiNotFoundResponse({ description: 'Not found, archived, or not for you.' })
  @ApiConflictResponse({ description: 'The caller has already voted.' })
  vote(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: VoteAnnouncementDto,
  ): Promise<AnnouncementResponse> {
    return this.announcements.vote(user, id, body);
  }

  @Post(':id/archive')
  @RequirePermission('announcements', 'delete')
  @HttpCode(200)
  @ApiOkResponse({ type: AnnouncementResponse })
  @ApiNotFoundResponse({ description: 'Not found, archived, or not yours.' })
  archive(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<AnnouncementResponse> {
    return this.announcements.archive(user, id);
  }
}
