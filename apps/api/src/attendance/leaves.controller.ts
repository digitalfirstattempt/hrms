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
import { CreateLeaveDto } from './dto/create-leave.dto.js';
import { LeaveNoteDto, RejectLeaveDto } from './dto/decide-leave.dto.js';
import {
  LeaveBalancePage,
  LeavePage,
  LeaveResponse,
} from './dto/leave.response.js';
import { PaginationQuery } from '../common/pagination.query.js';
import { ListLeavesQuery } from './dto/list-leaves.query.js';
import { LeavesService } from './leaves.service.js';

/**
 * Leave (T-402, D-033). Every role asks for and cancels its own leave and reads what
 * `leaveScope` allows; approving and rejecting are `leaves` approve (default leads, `ATTENDANCE_LEAD_ROLES`;
 * T-2125, D-2340), limited by `canDecideLeave`. Every status change writes an audit row.
 */
@Controller('leaves')
export class LeavesController {
  constructor(private readonly leaves: LeavesService) {}

  @Get()
  @ApiOkResponse({ type: LeavePage })
  list(
    @CurrentUser() user: SessionUser,
    @Query() query: ListLeavesQuery,
  ): Promise<LeavePage> {
    return this.leaves.list(user, query);
  }

  @Get('balances')
  @ApiOkResponse({ type: LeaveBalancePage })
  balances(
    @CurrentUser() user: SessionUser,
    @Query() query: PaginationQuery,
  ): Promise<LeaveBalancePage> {
    return this.leaves.balances(user, query);
  }

  @Post()
  @ApiCreatedResponse({ type: LeaveResponse })
  @ApiBadRequestResponse({ description: 'Invalid dates or reason.' })
  @ApiConflictResponse({ description: 'Overlaps leave already asked for.' })
  create(
    @CurrentUser() user: SessionUser,
    @Body() body: CreateLeaveDto,
  ): Promise<LeaveResponse> {
    return this.leaves.create(user, body);
  }

  @Post(':id/approve')
  @RequirePermission('leaves', 'approve')
  @HttpCode(200)
  @ApiOkResponse({ type: LeaveResponse })
  @ApiForbiddenResponse({ description: 'You may not decide this leave.' })
  @ApiNotFoundResponse({ description: 'Not found or outside your scope.' })
  @ApiConflictResponse({ description: 'No longer pending.' })
  approve(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: LeaveNoteDto,
  ): Promise<LeaveResponse> {
    return this.leaves.decide(user, id, 'APPROVED', body.note ?? null);
  }

  @Post(':id/reject')
  @RequirePermission('leaves', 'approve')
  @HttpCode(200)
  @ApiOkResponse({ type: LeaveResponse })
  @ApiBadRequestResponse({ description: 'The reason is missing.' })
  @ApiForbiddenResponse({ description: 'You may not decide this leave.' })
  @ApiNotFoundResponse({ description: 'Not found or outside your scope.' })
  @ApiConflictResponse({ description: 'No longer pending.' })
  reject(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: RejectLeaveDto,
  ): Promise<LeaveResponse> {
    return this.leaves.decide(user, id, 'REJECTED', body.note);
  }

  @Post(':id/cancel')
  @HttpCode(200)
  @ApiOkResponse({ type: LeaveResponse })
  @ApiForbiddenResponse({ description: 'Not your leave.' })
  @ApiNotFoundResponse({ description: 'Not found or outside your scope.' })
  @ApiConflictResponse({
    description: 'Already decided, cancelled or started.',
  })
  cancel(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: LeaveNoteDto,
  ): Promise<LeaveResponse> {
    return this.leaves.cancel(user, id, body.note ?? null);
  }
}
