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
import { PaginationQuery } from '../common/pagination.query.js';
import { EmployerContributionComponentsService } from './employer-contribution-components.service.js';
import { CreateEmployerContributionComponentDto } from './dto/create-employer-contribution-component.dto.js';
import { EmployerContributionComponentChangePage } from './dto/employer-contribution-component-change.response.js';
import {
  EmployerContributionComponentPage,
  EmployerContributionComponentResponse,
} from './dto/employer-contribution-component.response.js';
import { UpdateEmployerContributionComponentDto } from './dto/update-employer-contribution-component.dto.js';

/**
 * Payroll employer contribution components (T-754, D-086). Owner only, read and write: they are the agency's
 * pay rules. One set for the whole agency, so nothing is row-scoped.
 */
@Controller('employer-contribution-components')
@Roles(...EMPLOYER_CONTRIBUTION_COMPONENT_ROLES)
export class EmployerContributionComponentsController {
  constructor(
    private readonly components: EmployerContributionComponentsService,
  ) {}

  @Get()
  @ApiOkResponse({ type: EmployerContributionComponentPage })
  @ApiForbiddenResponse({ description: 'Only the Owner reads them.' })
  list(
    @Query() query: PaginationQuery,
  ): Promise<EmployerContributionComponentPage> {
    return this.components.list(query);
  }

  @Get('changes')
  @ApiOkResponse({ type: EmployerContributionComponentChangePage })
  @ApiForbiddenResponse({ description: 'Only the Owner reads the log.' })
  changes(
    @Query() query: PaginationQuery,
  ): Promise<EmployerContributionComponentChangePage> {
    return this.components.changes(query);
  }

  @Post()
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

  @Post(':id/archive')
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
