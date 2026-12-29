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
  ApiNotFoundResponse,
  ApiOkResponse,
} from '@nestjs/swagger';
import { CurrentUser } from '../auth/current-user.decorator.js';
import { SessionUser } from '../auth/dto/session-user.response.js';
import { RequirePermission } from '../permissions/require-permission.decorator.js';
import { CreateFeedbackDto } from './dto/create-feedback.dto.js';
import { FeedbackPage, FeedbackResponse } from './dto/feedback.response.js';
import { ListFeedbackQuery } from './dto/list-feedback.query.js';
import { ReviewFeedbackDto } from './dto/review-feedback.dto.js';
import { FeedbackService } from './feedback.service.js';

/**
 * Daily feedback (T-404, T-412). Recruiters send one update a day; their TL, a Manager above them
 * or the Owner reviews and replies. Roles match the `feedback` NavItem (Owner, Manager, TL,
 * Recruiter); rows follow `dailyFeedbackScope`.
 */
@Controller('feedback')
export class FeedbackController {
  constructor(private readonly feedback: FeedbackService) {}

  @Get()
  @RequirePermission('feedback', 'view')
  @ApiOkResponse({ type: FeedbackPage })
  list(
    @CurrentUser() user: SessionUser,
    @Query() query: ListFeedbackQuery,
  ): Promise<FeedbackPage> {
    return this.feedback.list(user, query);
  }

  @Post()
  @RequirePermission('feedback', 'create')
  @ApiCreatedResponse({ type: FeedbackResponse })
  @ApiBadRequestResponse({ description: 'Empty or too long.' })
  @ApiConflictResponse({ description: "Today's feedback was already sent." })
  create(
    @CurrentUser() user: SessionUser,
    @Body() body: CreateFeedbackDto,
  ): Promise<FeedbackResponse> {
    return this.feedback.create(user, body);
  }

  @Post(':id/review')
  @RequirePermission('feedback', 'approve')
  @HttpCode(200)
  @ApiOkResponse({ type: FeedbackResponse })
  @ApiNotFoundResponse({
    description: 'Not found, outside your scope, or your own.',
  })
  @ApiConflictResponse({ description: 'Already reviewed.' })
  review(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: ReviewFeedbackDto,
  ): Promise<FeedbackResponse> {
    return this.feedback.review(user, id, body);
  }
}
