import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Put,
  Query,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiConflictResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
} from '@nestjs/swagger';
import { DAILY_COUNT_ROLES } from '@fa/shared';
import { CurrentUser } from '../auth/current-user.decorator.js';
import { SessionUser } from '../auth/dto/session-user.response.js';
import { Roles } from '../auth/roles.decorator.js';
import { RequirePermission } from '../permissions/require-permission.decorator.js';
import { DailyCountsService } from './daily-counts.service.js';
import { DailyCountsQuery } from './dto/daily-counts.query.js';
import {
  DailyCountDay,
  DailyCountMonthResponse,
  PersonDailyCountsResponse,
} from './dto/daily-counts.response.js';
import {
  CorrectDailyCountDto,
  SaveDailyCountDto,
} from './dto/save-daily-count.dto.js';

/**
 * Calls and activity (T-796, F-081, D-130). `me` is the caller's own days (Manager, Team Lead, Recruiter); a person
 * reads another's month through `people/:userId` inside their `peopleScope` (Owner, Manager, TL); the Owner alone
 * corrects a day of someone else or of a locked month.
 */
@Controller('daily-counts')
export class DailyCountsController {
  constructor(private readonly counts: DailyCountsService) {}

  @Get('me')
  @Roles(...DAILY_COUNT_ROLES)
  @ApiOkResponse({ type: DailyCountMonthResponse })
  @ApiBadRequestResponse({ description: 'The month is not valid.' })
  mine(
    @CurrentUser() user: SessionUser,
    @Query() query: DailyCountsQuery,
  ): Promise<DailyCountMonthResponse> {
    return this.counts.mine(user, query);
  }

  @Put('me')
  @Roles(...DAILY_COUNT_ROLES)
  @ApiOkResponse({ type: DailyCountDay })
  @ApiBadRequestResponse({
    description:
      'A number or the day is not valid, or the day is not yet here.',
  })
  @ApiConflictResponse({ description: 'The month is locked.' })
  saveMine(
    @CurrentUser() user: SessionUser,
    @Body() body: SaveDailyCountDto,
  ): Promise<DailyCountDay> {
    return this.counts.saveMine(user, body);
  }

  @Get('people/:userId')
  @RequirePermission('daily_counts', 'view')
  @ApiOkResponse({ type: PersonDailyCountsResponse })
  @ApiBadRequestResponse({ description: 'The month is not valid.' })
  @ApiNotFoundResponse({ description: 'Not a person in your scope.' })
  ofPerson(
    @CurrentUser() user: SessionUser,
    @Param('userId', ParseUUIDPipe) userId: string,
    @Query() query: DailyCountsQuery,
  ): Promise<PersonDailyCountsResponse> {
    return this.counts.ofPerson(user, userId, query);
  }

  @Put()
  @Roles('BOSS')
  @ApiOkResponse({ type: DailyCountDay })
  @ApiBadRequestResponse({
    description: 'A number, the day or the reason is not valid.',
  })
  @ApiNotFoundResponse({ description: 'Not a person who keeps counts.' })
  correct(
    @CurrentUser() user: SessionUser,
    @Body() body: CorrectDailyCountDto,
  ): Promise<DailyCountDay> {
    return this.counts.correct(user, body);
  }
}
