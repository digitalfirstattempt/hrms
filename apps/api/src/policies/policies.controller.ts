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
} from '@nestjs/swagger';
import { CurrentUser } from '../auth/current-user.decorator.js';
import { SessionUser } from '../auth/dto/session-user.response.js';
import { RequirePermission } from '../permissions/require-permission.decorator.js';
import { PaginationQuery } from '../common/pagination.query.js';
import { AcknowledgePolicyDto } from './dto/acknowledge-policy.dto.js';
import { CreatePolicyDto } from './dto/create-policy.dto.js';
import { ListPoliciesQuery } from './dto/list-policies.query.js';
import {
  PolicyChangePage,
  PolicyPage,
  PolicyPendingPage,
  PolicyResponse,
} from './dto/policy.response.js';
import { RevisePolicyDto } from './dto/revise-policy.dto.js';
import { PoliciesService } from './policies.service.js';

/**
 * Company policies (T-775, D-108). Every signed-in role reads them and acknowledges the current
 * version (no `@Roles`, like the `policies` NavItem). The Owner and Managers publish, revise and
 * archive, and see who has not acknowledged yet.
 */
@Controller('policies')
export class PoliciesController {
  constructor(private readonly policies: PoliciesService) {}

  @Get()
  @ApiOkResponse({ type: PolicyPage })
  list(
    @CurrentUser() user: SessionUser,
    @Query() query: ListPoliciesQuery,
  ): Promise<PolicyPage> {
    return this.policies.list(user, query);
  }

  @Post()
  @RequirePermission('policies', 'create')
  @ApiCreatedResponse({ type: PolicyResponse })
  @ApiBadRequestResponse({ description: 'Missing or too long title or text.' })
  @ApiForbiddenResponse({ description: 'The role may not publish.' })
  publish(
    @CurrentUser() user: SessionUser,
    @Body() body: CreatePolicyDto,
  ): Promise<PolicyResponse> {
    return this.policies.publish(user, body);
  }

  @Patch(':id')
  @RequirePermission('policies', 'edit')
  @ApiOkResponse({ type: PolicyResponse })
  @ApiBadRequestResponse({
    description: 'Invalid fields, or neither the title nor the text changed.',
  })
  @ApiNotFoundResponse({ description: 'Not found or archived.' })
  @ApiConflictResponse({ description: 'A newer version was published.' })
  revise(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: RevisePolicyDto,
  ): Promise<PolicyResponse> {
    return this.policies.revise(user, id, body);
  }

  @Post(':id/acknowledge')
  @HttpCode(200)
  @ApiOkResponse({ type: PolicyResponse })
  @ApiNotFoundResponse({ description: 'Not found or archived.' })
  @ApiConflictResponse({
    description: 'The policy was revised since it was read.',
  })
  acknowledge(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: AcknowledgePolicyDto,
  ): Promise<PolicyResponse> {
    return this.policies.acknowledge(user, id, body);
  }

  @Post(':id/archive')
  @RequirePermission('policies', 'delete')
  @HttpCode(200)
  @ApiOkResponse({ type: PolicyResponse })
  @ApiNotFoundResponse({ description: 'Not found or already archived.' })
  archive(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<PolicyResponse> {
    return this.policies.archive(user, id);
  }

  @Get(':id/pending')
  @RequirePermission('policy_records', 'view')
  @ApiOkResponse({ type: PolicyPendingPage })
  @ApiNotFoundResponse({ description: 'Not found or archived.' })
  pending(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Query() query: PaginationQuery,
  ): Promise<PolicyPendingPage> {
    return this.policies.pending(user, id, query);
  }

  @Get(':id/changes')
  @RequirePermission('policy_records', 'view')
  @ApiOkResponse({ type: PolicyChangePage })
  @ApiNotFoundResponse({ description: 'Not found.' })
  changes(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Query() query: PaginationQuery,
  ): Promise<PolicyChangePage> {
    return this.policies.changes(user, id, query);
  }
}
