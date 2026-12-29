import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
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
import { PaginationQuery } from '../common/pagination.query.js';
import { CreateInterviewDto } from './dto/create-interview.dto.js';
import { InterviewCountsResponse } from './dto/interview-counts.response.js';
import {
  InterviewChangePage,
  InterviewLineupBreakdownResponse,
  InterviewLineupResponse,
  InterviewPage,
  InterviewResponse,
} from './dto/interview.response.js';
import {
  InterviewCountsQuery,
  LineupBreakdownQuery,
  ListInterviewsQuery,
} from './dto/list-interviews.query.js';
import { UpdateInterviewDto } from './dto/update-interview.dto.js';
import { InterviewsService } from './interviews.service.js';

/**
 * Interview scheduling (T-305, D-037). Module `interviews` of the permission builder (T-2071, D-2330): view,
 * create, edit, by default the `interviews` `NavItem` roles (Owner, Manager, TL, Recruiter); rows follow
 * `interviewScope` (out of scope = 404).
 */
@Controller('interviews')
export class InterviewsController {
  constructor(private readonly interviews: InterviewsService) {}

  @Get()
  @RequirePermission('interviews', 'view')
  @ApiOkResponse({ type: InterviewPage })
  list(
    @CurrentUser() user: SessionUser,
    @Query() query: ListInterviewsQuery,
  ): Promise<InterviewPage> {
    return this.interviews.list(user, query);
  }

  /**
   * The numbers above the Interviews list: the KPI strip (T-2462), six counts with the period before, and the total of
   * every status tab under the list's filters (T-2377a). Before `:id`.
   */
  @Get('counts')
  @RequirePermission('interviews', 'view')
  @ApiOkResponse({ type: InterviewCountsResponse })
  counts(
    @CurrentUser() user: SessionUser,
    @Query() query: InterviewCountsQuery,
  ): Promise<InterviewCountsResponse> {
    return this.interviews.counts(user, query);
  }

  @Get('lineup')
  @RequirePermission('interviews', 'view')
  @ApiOkResponse({ type: InterviewLineupResponse })
  lineup(
    @CurrentUser() user: SessionUser,
    @Query() query: ListInterviewsQuery,
  ): Promise<InterviewLineupResponse> {
    return this.interviews.lineup(user, query);
  }

  @Get('lineup/breakdown')
  @RequirePermission('interviews', 'view')
  @ApiOkResponse({ type: InterviewLineupBreakdownResponse })
  lineupBreakdown(
    @CurrentUser() user: SessionUser,
    @Query() query: LineupBreakdownQuery,
  ): Promise<InterviewLineupBreakdownResponse> {
    return this.interviews.lineupBreakdown(user, query);
  }

  @Get(':id')
  @RequirePermission('interviews', 'view')
  @ApiOkResponse({ type: InterviewResponse })
  @ApiNotFoundResponse({ description: 'Not found or outside your scope.' })
  findOne(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<InterviewResponse> {
    return this.interviews.findOne(user, id);
  }

  @Get(':id/changes')
  @RequirePermission('interviews', 'view')
  @ApiOkResponse({ type: InterviewChangePage })
  @ApiNotFoundResponse({ description: 'Not found or outside your scope.' })
  changes(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Query() query: PaginationQuery,
  ): Promise<InterviewChangePage> {
    return this.interviews.changes(user, id, query);
  }

  @Post()
  @RequirePermission('interviews', 'create')
  @ApiCreatedResponse({ type: InterviewResponse })
  @ApiBadRequestResponse({
    description: 'Invalid input, or a dropped candidate.',
  })
  @ApiNotFoundResponse({
    description: 'The candidate is not found or outside your scope.',
  })
  @ApiConflictResponse({
    description:
      'That round already exists, or CLIENT_FIELDS_REQUIRED_FOR_INTERVIEW: the client form is not filled (fieldIds lists the questions, details the candidate’s blank ones).',
  })
  create(
    @CurrentUser() user: SessionUser,
    @Body() body: CreateInterviewDto,
  ): Promise<InterviewResponse> {
    return this.interviews.create(user, body);
  }

  @Patch(':id')
  @RequirePermission('interviews', 'edit')
  @ApiOkResponse({ type: InterviewResponse })
  @ApiBadRequestResponse({ description: 'Invalid input.' })
  @ApiNotFoundResponse({ description: 'Not found or outside your scope.' })
  @ApiConflictResponse({ description: 'Someone changed it meanwhile.' })
  update(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: UpdateInterviewDto,
  ): Promise<InterviewResponse> {
    return this.interviews.update(user, id, body);
  }
}
