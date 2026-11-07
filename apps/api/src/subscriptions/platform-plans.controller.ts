import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  Query,
} from '@nestjs/common';
import {
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
} from '@nestjs/swagger';
import { CurrentUser } from '../auth/current-user.decorator.js';
import { SessionUser } from '../auth/dto/session-user.response.js';
import { Roles } from '../auth/roles.decorator.js';
import { PaginationQuery } from '../common/pagination.query.js';
import {
  CreatePlanDto,
  PlatformPlanChangePage,
  PlatformPlanPage,
  PlatformPlanResponse,
  UpdatePlanDto,
} from './dto/platform-plan.dto.js';
import { PlatformPlansService } from './platform-plans.service.js';

/**
 * The plan catalogue, edited by the platform (T-1520, D-803). `@Roles('BOSS')` is the first gate; the service then
 * requires `isPlatformOperator`, so an agency Owner is 403.
 */
@Controller('platform/subscription-plans')
@Roles('BOSS')
export class PlatformPlansController {
  constructor(private readonly plans: PlatformPlansService) {}

  @Get()
  @ApiOkResponse({ type: PlatformPlanPage })
  @ApiForbiddenResponse({ description: 'Only the platform owner.' })
  list(
    @CurrentUser() user: SessionUser,
    @Query() query: PaginationQuery,
  ): Promise<PlatformPlanPage> {
    return this.plans.list(user, query);
  }

  @Get('changes')
  @ApiOkResponse({ type: PlatformPlanChangePage })
  @ApiForbiddenResponse({ description: 'Only the platform owner.' })
  changes(
    @CurrentUser() user: SessionUser,
    @Query() query: PaginationQuery,
  ): Promise<PlatformPlanChangePage> {
    return this.plans.changes(user, query);
  }

  @Post()
  @ApiCreatedResponse({ type: PlatformPlanResponse })
  @ApiForbiddenResponse({ description: 'Only the platform owner.' })
  @ApiConflictResponse({ description: 'The code or order is taken.' })
  create(
    @CurrentUser() user: SessionUser,
    @Body() body: CreatePlanDto,
  ): Promise<PlatformPlanResponse> {
    return this.plans.create(user, body);
  }

  @Put(':id')
  @ApiOkResponse({ type: PlatformPlanResponse })
  @ApiForbiddenResponse({ description: 'Only the platform owner.' })
  @ApiNotFoundResponse({ description: 'Plan not found.' })
  @ApiConflictResponse({
    description: 'The trial plan cannot be switched off.',
  })
  update(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: UpdatePlanDto,
  ): Promise<PlatformPlanResponse> {
    return this.plans.update(user, id, body);
  }
}
