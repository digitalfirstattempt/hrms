import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Put,
  Query,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiNoContentResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
} from '@nestjs/swagger';
import { LEAVE_POLICY_ROLES } from '@fa/shared';
import { CurrentUser } from '../auth/current-user.decorator.js';
import { SessionUser } from '../auth/dto/session-user.response.js';
import { Roles } from '../auth/roles.decorator.js';
import { CreateHolidayDto, ListHolidaysQuery } from './dto/holiday.dto.js';
import { ListLeavePolicyChangesQuery } from './dto/leave-policy-change.query.js';
import {
  HolidayPage,
  HolidayResponse,
  LeavePolicyChangePage,
  LeaveTypePage,
  LeaveTypeResponse,
  WeeklyOffsResponse,
} from './dto/leave-policy.response.js';
import {
  CreateLeaveTypeDto,
  ListLeaveTypesQuery,
  UpdateLeaveTypeDto,
} from './dto/leave-type.dto.js';
import { SetWeeklyOffsDto } from './dto/weekly-offs.dto.js';
import { LeavePolicyService } from './leave-policy.service.js';

/**
 * The leave policy (T-419, D-078): leave types, holidays and weekly offs. Owner only, every route;
 * every edit is audited. Staff read their own balances at `GET /leaves/balances`.
 */
@Controller('leave-policy')
@Roles(...LEAVE_POLICY_ROLES)
@ApiForbiddenResponse({
  description: 'Only the Owner manages the leave policy.',
})
export class LeavePolicyController {
  constructor(private readonly policy: LeavePolicyService) {}

  @Get('types')
  @ApiOkResponse({ type: LeaveTypePage })
  listTypes(
    @CurrentUser() user: SessionUser,
    @Query() query: ListLeaveTypesQuery,
  ): Promise<LeaveTypePage> {
    return this.policy.listTypes(user, query);
  }

  @Post('types')
  @ApiCreatedResponse({ type: LeaveTypeResponse })
  @ApiBadRequestResponse({ description: 'Invalid name or allowance.' })
  @ApiConflictResponse({ description: 'The name is taken.' })
  createType(
    @CurrentUser() user: SessionUser,
    @Body() body: CreateLeaveTypeDto,
  ): Promise<LeaveTypeResponse> {
    return this.policy.createType(user, body);
  }

  @Patch('types/:id')
  @ApiOkResponse({ type: LeaveTypeResponse })
  @ApiBadRequestResponse({ description: 'Invalid name or allowance.' })
  @ApiNotFoundResponse({ description: 'No such leave type.' })
  @ApiConflictResponse({ description: 'The name is taken.' })
  updateType(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: UpdateLeaveTypeDto,
  ): Promise<LeaveTypeResponse> {
    return this.policy.updateType(user, id, body);
  }

  /** Who changed a type, a holiday or the weekly offs, and when (T-762, D-087). */
  @Get('changes')
  @ApiOkResponse({ type: LeavePolicyChangePage })
  changes(
    @CurrentUser() user: SessionUser,
    @Query() query: ListLeavePolicyChangesQuery,
  ): Promise<LeavePolicyChangePage> {
    return this.policy.changes(user, query);
  }

  @Get('holidays')
  @ApiOkResponse({ type: HolidayPage })
  listHolidays(
    @CurrentUser() user: SessionUser,
    @Query() query: ListHolidaysQuery,
  ): Promise<HolidayPage> {
    return this.policy.listHolidays(user, query);
  }

  @Post('holidays')
  @ApiCreatedResponse({ type: HolidayResponse })
  @ApiBadRequestResponse({ description: 'Invalid date or name.' })
  @ApiConflictResponse({ description: 'The date is already a holiday.' })
  createHoliday(
    @CurrentUser() user: SessionUser,
    @Body() body: CreateHolidayDto,
  ): Promise<HolidayResponse> {
    return this.policy.createHoliday(user, body);
  }

  @Delete('holidays/:id')
  @HttpCode(204)
  @ApiNoContentResponse()
  @ApiNotFoundResponse({ description: 'No such holiday.' })
  deleteHoliday(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<void> {
    return this.policy.deleteHoliday(user, id);
  }

  @Get('weekly-offs')
  @ApiOkResponse({ type: WeeklyOffsResponse })
  weeklyOffs(@CurrentUser() user: SessionUser): Promise<WeeklyOffsResponse> {
    return this.policy.getWeeklyOffs(user);
  }

  @Put('weekly-offs')
  @ApiOkResponse({ type: WeeklyOffsResponse })
  @ApiBadRequestResponse({ description: 'Invalid days.' })
  setWeeklyOffs(
    @CurrentUser() user: SessionUser,
    @Body() body: SetWeeklyOffsDto,
  ): Promise<WeeklyOffsResponse> {
    return this.policy.setWeeklyOffs(user, body.days);
  }
}
