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
import { ATTENDANCE_RULE_ROLES } from '@fa/shared';
import { CurrentUser } from '../auth/current-user.decorator.js';
import { SessionUser } from '../auth/dto/session-user.response.js';
import { Roles } from '../auth/roles.decorator.js';
import { AttendanceRulesService } from './attendance-rules.service.js';
import {
  AttendanceRuleQuery,
  EffectiveAttendanceRulesQuery,
} from './dto/attendance-rule.query.js';
import {
  AttendanceRulePage,
  AttendanceRuleResponse,
  EffectiveAttendanceRulesResponse,
} from './dto/attendance-rule.response.js';
import { CreateAttendanceRuleDto } from './dto/create-attendance-rule.dto.js';

/** Attendance rules by department, employee group or employee (T-2149, D-2149). The Owner only, like the attendance settings. */
@Controller('attendance-rules')
@Roles(...ATTENDANCE_RULE_ROLES)
export class AttendanceRulesController {
  constructor(private readonly rules: AttendanceRulesService) {}

  @Get()
  @ApiOkResponse({ type: AttendanceRulePage })
  @ApiForbiddenResponse({ description: 'Only the Owner.' })
  list(
    @CurrentUser() user: SessionUser,
    @Query() query: AttendanceRuleQuery,
  ): Promise<AttendanceRulePage> {
    return this.rules.list(user, query);
  }

  @Get('effective')
  @ApiOkResponse({ type: EffectiveAttendanceRulesResponse })
  @ApiForbiddenResponse({ description: 'Only the Owner.' })
  @ApiNotFoundResponse({ description: 'No such active person.' })
  effective(
    @CurrentUser() user: SessionUser,
    @Query() query: EffectiveAttendanceRulesQuery,
  ): Promise<EffectiveAttendanceRulesResponse> {
    return this.rules.effective(user, query);
  }

  @Post()
  @ApiCreatedResponse({ type: AttendanceRuleResponse })
  @ApiBadRequestResponse({
    description: 'Invalid input, no rule set, or the whole agency.',
  })
  @ApiForbiddenResponse({ description: 'Only the Owner.' })
  @ApiNotFoundResponse({ description: 'No such active person.' })
  @ApiConflictResponse({ description: 'Changed at the same time, or full.' })
  create(
    @CurrentUser() user: SessionUser,
    @Body() body: CreateAttendanceRuleDto,
  ): Promise<AttendanceRuleResponse> {
    return this.rules.create(user, body);
  }

  @Post(':id/archive')
  @ApiCreatedResponse({ type: AttendanceRuleResponse })
  @ApiForbiddenResponse({ description: 'Only the Owner.' })
  @ApiNotFoundResponse({ description: 'No such live rule set.' })
  archive(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<AttendanceRuleResponse> {
    return this.rules.archive(user, id);
  }
}
