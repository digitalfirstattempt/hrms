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
import { EMPLOYER_CONTRIBUTION_COMPONENT_ROLES } from '@fa/shared';
import { CurrentUser } from '../auth/current-user.decorator.js';
import { SessionUser } from '../auth/dto/session-user.response.js';
import { Roles } from '../auth/roles.decorator.js';
import { RequirePermission } from '../permissions/require-permission.decorator.js';
import { PaginationQuery } from '../common/pagination.query.js';
import { EmployerContributionComponentsService } from './employer-contribution-components.service.js';
import { CreateEmployerContributionComponentDto } from './dto/create-employer-contribution-component.dto.js';
import { EmployerContributionComponentChangePage } from './dto/employer-contribution-component-change.response.js';
import {
  EmployerContributionComponentPage,
  EmployerContributionComponentResponse,
} from './dto/employer-contribution-component.response.js';
import { PreviewEmployerCostQuery } from './dto/preview-employer-cost.query.js';
import { EmployerCostPreviewResponse } from './dto/preview-employer-cost.response.js';
import { ReviseEmployerContributionComponentDto } from './dto/revise-employer-contribution-component.dto.js';
import { UpdateEmployerContributionComponentDto } from './dto/update-employer-contribution-component.dto.js';

/**
 * Payroll employer cost components and their dated versions (T-754, D-086; T-900, D-357). The Owner reads and writes;
 * Accounts reads (the list, the change log, the preview). They are the agency's pay rules: one set for the whole agency,
 * so nothing is row-scoped.
 */
@Controller('employer-contribution-components')
export class EmployerContributionComponentsController {
  constructor(
    private readonly components: EmployerContributionComponentsService,
  ) {}

  @Get()
  @RequirePermission('payroll_settings', 'view')
  @ApiOkResponse({ type: EmployerContributionComponentPage })
  @ApiForbiddenResponse({
    description: 'Only the Owner and Accounts read them.',
  })
  list(
    @CurrentUser() user: SessionUser,
    @Query() query: PaginationQuery,
  ): Promise<EmployerContributionComponentPage> {
    return this.components.list(user, query);
  }

  @Get('preview')
  @RequirePermission('payroll_settings', 'view')
  @ApiOkResponse({ type: EmployerCostPreviewResponse })
  @ApiForbiddenResponse({ description: 'Only the Owner and Accounts preview.' })
  @ApiNotFoundResponse({ description: 'This person was not found.' })
  @ApiUnprocessableEntityResponse({ description: 'The person has no salary.' })
  preview(
    @CurrentUser() user: SessionUser,
    @Query() query: PreviewEmployerCostQuery,
  ): Promise<EmployerCostPreviewResponse> {
    return this.components.preview(user, query);
  }

  @Get('changes')
  @RequirePermission('payroll_settings', 'view')
  @ApiOkResponse({ type: EmployerContributionComponentChangePage })
  @ApiForbiddenResponse({
    description: 'Only the Owner and Accounts read the log.',
  })
  changes(
    @CurrentUser() user: SessionUser,
    @Query() query: PaginationQuery,
  ): Promise<EmployerContributionComponentChangePage> {
    return this.components.changes(user, query);
  }

  @Post()
  @Roles(...EMPLOYER_CONTRIBUTION_COMPONENT_ROLES)
  @ApiCreatedResponse({ type: EmployerContributionComponentResponse })
  @ApiBadRequestResponse({ description: 'Invalid input.' })
  @ApiForbiddenResponse({ description: 'Only the Owner adds them.' })
  @ApiConflictResponse({ description: 'The name is already used.' })
  @ApiUnprocessableEntityResponse({
    description: 'Too many employer contributions.',
  })
  create(
    @CurrentUser() user: SessionUser,
    @Body() body: CreateEmployerContributionComponentDto,
  ): Promise<EmployerContributionComponentResponse> {
    return this.components.create(user, body);
  }

  @Patch(':id')
  @Roles(...EMPLOYER_CONTRIBUTION_COMPONENT_ROLES)
  @ApiOkResponse({ type: EmployerContributionComponentResponse })
  @ApiBadRequestResponse({ description: 'Invalid input.' })
  @ApiForbiddenResponse({ description: 'Only the Owner changes them.' })
  @ApiNotFoundResponse({
    description: 'This employer contribution was not found.',
  })
  @ApiConflictResponse({ description: 'The name is already used.' })
  update(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: UpdateEmployerContributionComponentDto,
  ): Promise<EmployerContributionComponentResponse> {
    return this.components.update(user, id, body);
  }

  @Post(':id/versions')
  @Roles(...EMPLOYER_CONTRIBUTION_COMPONENT_ROLES)
  @ApiCreatedResponse({ type: EmployerContributionComponentResponse })
  @ApiBadRequestResponse({ description: 'Invalid input.' })
  @ApiForbiddenResponse({ description: 'Only the Owner adds a version.' })
  @ApiNotFoundResponse({
    description: 'This employer contribution was not found.',
  })
  @ApiConflictResponse({
    description:
      'The version already has an end day, or versions would overlap.',
  })
  revise(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: ReviseEmployerContributionComponentDto,
  ): Promise<EmployerContributionComponentResponse> {
    return this.components.revise(user, id, body);
  }

  @Post(':id/archive')
  @Roles(...EMPLOYER_CONTRIBUTION_COMPONENT_ROLES)
  @HttpCode(200)
  @ApiOkResponse({ type: EmployerContributionComponentResponse })
  @ApiForbiddenResponse({ description: 'Only the Owner archives them.' })
  @ApiNotFoundResponse({
    description: 'This employer contribution was not found.',
  })
  archive(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<EmployerContributionComponentResponse> {
    return this.components.archive(user, id);
  }
}
