import {
  Body,
  Controller,
  Get,
  HttpCode,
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
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiUnprocessableEntityResponse,
} from '@nestjs/swagger';
import { AUTOMATION_ROLES } from '@fa/shared';
import { CurrentUser } from '../auth/current-user.decorator.js';
import { SessionUser } from '../auth/dto/session-user.response.js';
import { Roles } from '../auth/roles.decorator.js';
import { PaginationQuery } from '../common/pagination.query.js';
import { AutomationApprovalsService } from './automation-approvals.service.js';
import { AutomationRulesService } from './automation-rules.service.js';
import {
  AutomationApprovalPage,
  AutomationApprovalResponse,
  AutomationRuleChangePage,
  AutomationRulePage,
  AutomationRuleResponse,
  AutomationRunPage,
} from './dto/automation.response.js';
import { CreateAutomationRuleDto } from './dto/create-automation-rule.dto.js';
import { DecideApprovalDto } from './dto/decide-approval.dto.js';
import { ListAutomationApprovalsQuery } from './dto/list-automation-approvals.query.js';
import { ListAutomationRulesQuery } from './dto/list-automation-rules.query.js';
import { ListAutomationRunsQuery } from './dto/list-automation-runs.query.js';
import { UpdateAutomationRuleDto } from './dto/update-automation-rule.dto.js';

const FORBIDDEN = 'Only the Owner manages automation rules.';
const NOT_FOUND = 'There is no such rule.';

/** Workflow rules (T-871, F-138, D-318 to D-321). Owner only, every route. */
@Controller('automation-rules')
@Roles(...AUTOMATION_ROLES)
@ApiForbiddenResponse({ description: FORBIDDEN })
export class AutomationRulesController {
  constructor(private readonly rules: AutomationRulesService) {}

  @Get()
  @ApiOkResponse({ type: AutomationRulePage })
  list(
    @CurrentUser() user: SessionUser,
    @Query() query: ListAutomationRulesQuery,
  ): Promise<AutomationRulePage> {
    return this.rules.list(user, query);
  }

  @Post()
  @ApiCreatedResponse({ type: AutomationRuleResponse })
  @ApiBadRequestResponse({
    description:
      'Invalid input, conditions the event cannot use, or people who are not active.',
  })
  @ApiUnprocessableEntityResponse({
    description: 'The limit of rules is reached.',
  })
  create(
    @CurrentUser() user: SessionUser,
    @Body() body: CreateAutomationRuleDto,
  ): Promise<AutomationRuleResponse> {
    return this.rules.create(user, body);
  }

  @Patch(':id')
  @ApiOkResponse({ type: AutomationRuleResponse })
  @ApiBadRequestResponse({ description: 'Invalid input.' })
  @ApiNotFoundResponse({ description: NOT_FOUND })
  update(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: UpdateAutomationRuleDto,
  ): Promise<AutomationRuleResponse> {
    return this.rules.update(user, id, body);
  }

  /** The rule's steps with the rule before and after each (T-2154, NEW-013, D-22154c); an archived rule's too. */
  @Get(':id/changes')
  @ApiOkResponse({ type: AutomationRuleChangePage })
  @ApiNotFoundResponse({ description: NOT_FOUND })
  changes(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Query() query: PaginationQuery,
  ): Promise<AutomationRuleChangePage> {
    return this.rules.changes(user, id, query);
  }

  @Post(':id/pause')
  @HttpCode(200)
  @ApiOkResponse({ type: AutomationRuleResponse })
  @ApiNotFoundResponse({ description: NOT_FOUND })
  pause(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<AutomationRuleResponse> {
    return this.rules.setActive(user, id, false);
  }

  @Post(':id/resume')
  @HttpCode(200)
  @ApiOkResponse({ type: AutomationRuleResponse })
  @ApiNotFoundResponse({ description: NOT_FOUND })
  resume(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<AutomationRuleResponse> {
    return this.rules.setActive(user, id, true);
  }

  @Post(':id/archive')
  @HttpCode(200)
  @ApiOkResponse({ type: AutomationRuleResponse })
  @ApiNotFoundResponse({ description: NOT_FOUND })
  archive(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<AutomationRuleResponse> {
    return this.rules.archive(user, id);
  }
}

/** The run log of the rules. Owner only. */
@Controller('automation-runs')
@Roles(...AUTOMATION_ROLES)
@ApiForbiddenResponse({ description: FORBIDDEN })
export class AutomationRunsController {
  constructor(private readonly rules: AutomationRulesService) {}

  @Get()
  @ApiOkResponse({ type: AutomationRunPage })
  list(
    @CurrentUser() user: SessionUser,
    @Query() query: ListAutomationRunsQuery,
  ): Promise<AutomationRunPage> {
    return this.rules.runs(user, query);
  }
}

/** Approvals a rule asked for. Open to every signed-in role: the person it is addressed to decides it (the service checks). */
@Controller('automation-approvals')
export class AutomationApprovalsController {
  constructor(private readonly approvals: AutomationApprovalsService) {}

  @Get()
  @ApiOkResponse({ type: AutomationApprovalPage })
  list(
    @CurrentUser() user: SessionUser,
    @Query() query: ListAutomationApprovalsQuery,
  ): Promise<AutomationApprovalPage> {
    return this.approvals.list(user, query);
  }

  @Post(':id/decide')
  @HttpCode(200)
  @ApiOkResponse({ type: AutomationApprovalResponse })
  @ApiNotFoundResponse({ description: 'Not found or not addressed to you.' })
  @ApiConflictResponse({ description: 'Already decided.' })
  decide(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: DecideApprovalDto,
  ): Promise<AutomationApprovalResponse> {
    return this.approvals.decide(user, id, body);
  }
}
