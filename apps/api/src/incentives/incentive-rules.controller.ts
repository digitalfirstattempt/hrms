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
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiUnprocessableEntityResponse,
} from '@nestjs/swagger';
import { CurrentUser } from '../auth/current-user.decorator.js';
import { SessionUser } from '../auth/dto/session-user.response.js';
import { RequirePermission } from '../permissions/require-permission.decorator.js';
import { PaginationQuery } from '../common/pagination.query.js';
import { CreateIncentiveRuleDto } from './dto/create-incentive-rule.dto.js';
import {
  IncentiveRulePage,
  IncentiveRuleResponse,
} from './dto/incentive-rule.response.js';
import { UpdateIncentiveRuleDto } from './dto/update-incentive-rule.dto.js';
import { IncentiveRulesService } from './incentive-rules.service.js';

/**
 * Incentive rules (T-783, D-119): the Owner and Managers define them. A Manager reads the Owner's
 * rules and their own, changes only their own, and a rule they make covers only their own chain.
 */
@Controller('incentive-rules')
export class IncentiveRulesController {
  constructor(private readonly rules: IncentiveRulesService) {}

  @Get()
  @RequirePermission('incentive_rules', 'view')
  @ApiOkResponse({ type: IncentiveRulePage })
  list(
    @CurrentUser() user: SessionUser,
    @Query() query: PaginationQuery,
  ): Promise<IncentiveRulePage> {
    return this.rules.list(user, query);
  }

  @Post()
  @RequirePermission('incentive_rules', 'create')
  @ApiOkResponse({ type: IncentiveRuleResponse })
  @ApiBadRequestResponse({
    description:
      'Values that do not fit the rule type, or a client the caller cannot read.',
  })
  @ApiUnprocessableEntityResponse({
    description: 'The limit of live rules is reached.',
  })
  create(
    @CurrentUser() user: SessionUser,
    @Body() body: CreateIncentiveRuleDto,
  ): Promise<IncentiveRuleResponse> {
    return this.rules.create(user, body);
  }

  @Patch(':id')
  @RequirePermission('incentive_rules', 'edit')
  @ApiOkResponse({ type: IncentiveRuleResponse })
  @ApiBadRequestResponse({
    description: 'Values that do not fit the rule type.',
  })
  @ApiForbiddenResponse({
    description: 'A Manager changing a rule the Owner made.',
  })
  @ApiNotFoundResponse({ description: 'This incentive rule was not found.' })
  update(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: UpdateIncentiveRuleDto,
  ): Promise<IncentiveRuleResponse> {
    return this.rules.update(user, id, body);
  }

  @Post(':id/archive')
  @RequirePermission('incentive_rules', 'delete')
  @HttpCode(200)
  @ApiOkResponse({ type: IncentiveRuleResponse })
  @ApiForbiddenResponse({
    description: 'A Manager archiving a rule the Owner made.',
  })
  @ApiNotFoundResponse({ description: 'This incentive rule was not found.' })
  archive(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<IncentiveRuleResponse> {
    return this.rules.archive(user, id);
  }
}
