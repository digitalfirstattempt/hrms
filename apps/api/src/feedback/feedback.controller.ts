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
import { Roles } from '../auth/roles.decorator.js';
import { CreateFeedbackDto } from './dto/create-feedback.dto.js';
import { FeedbackPage, FeedbackResponse } from './dto/feedback.response.js';
import { ListFeedbackQuery } from './dto/list-feedback.query.js';
import { ReviewFeedbackDto } from './dto/review-feedback.dto.js';
import { FeedbackService } from './feedback.service.js';

/**
 * Daily feedback (T-404). Recruiters send one update a day; their TL reviews and replies.
 * Roles match the `feedback` NavItem (TL, Recruiter); rows follow `dailyFeedbackScope`.
 */
@Controller('feedback')
export class FeedbackController {
  constructor(private readonly feedback: FeedbackService) {}

  @Get()
  @Roles('TL', 'RECRUITER')
  @ApiOkResponse({ type: FeedbackPage })
  list(
    @CurrentUser() user: SessionUser,
    @Query() query: ListFeedbackQuery,
  ): Promise<FeedbackPage> {
    return this.feedback.list(user, query);
  }

  @Post()
  @Roles('RECRUITER')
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
  @Roles('TL')
  @HttpCode(200)
  @ApiOkResponse({ type: FeedbackResponse })
  @ApiNotFoundResponse({ description: 'Not found or outside your team.' })
  @ApiConflictResponse({ description: 'Already reviewed.' })
  review(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: ReviewFeedbackDto,
  ): Promise<FeedbackResponse> {
    return this.feedback.review(user, id, body);
  }
}
