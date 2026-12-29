import {
  Body,
  Controller,
  Get,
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
import { LEAVE_POLICY_ROLES } from '@fa/shared';
import { CurrentUser } from '../auth/current-user.decorator.js';
import { SessionUser } from '../auth/dto/session-user.response.js';
import { Roles } from '../auth/roles.decorator.js';
import {
  CreateWeeklyOffOverrideDto,
  ListWeeklyOffOverridesQuery,
  WeeklyOffOverridePage,
  WeeklyOffOverrideResponse,
} from './dto/weekly-off-override.dto.js';
import { WeeklyOffOverridesService } from './weekly-off-overrides.service.js';

/** Weekly offs by department, employee group or employee (T-2331a, D-22331a). The Owner only, like the leave policy. */
@Controller('leave-policy/weekly-off-overrides')
@Roles(...LEAVE_POLICY_ROLES)
@ApiForbiddenResponse({
  description: 'Only the Owner manages the leave policy.',
})
export class WeeklyOffOverridesController {
  constructor(private readonly overrides: WeeklyOffOverridesService) {}

  @Get()
  @ApiOkResponse({ type: WeeklyOffOverridePage })
  list(
    @CurrentUser() user: SessionUser,
    @Query() query: ListWeeklyOffOverridesQuery,
  ): Promise<WeeklyOffOverridePage> {
    return this.overrides.list(user, query);
  }

  @Post()
  @ApiCreatedResponse({ type: WeeklyOffOverrideResponse })
  @ApiBadRequestResponse({ description: 'Invalid days or the whole agency.' })
  @ApiNotFoundResponse({ description: 'No such active person.' })
  @ApiConflictResponse({ description: 'Changed at the same time, or full.' })
  create(
    @CurrentUser() user: SessionUser,
    @Body() body: CreateWeeklyOffOverrideDto,
  ): Promise<WeeklyOffOverrideResponse> {
    return this.overrides.create(user, body);
  }

  @Post(':id/archive')
  @ApiCreatedResponse({ type: WeeklyOffOverrideResponse })
  @ApiNotFoundResponse({ description: 'No such weekly offs in force.' })
  archive(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<WeeklyOffOverrideResponse> {
    return this.overrides.archive(user, id);
  }
}
