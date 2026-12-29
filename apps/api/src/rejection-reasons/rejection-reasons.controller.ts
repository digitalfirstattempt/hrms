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
import { REJECTION_REASON_ROLES } from '@fa/shared';
import { CurrentUser } from '../auth/current-user.decorator.js';
import { SessionUser } from '../auth/dto/session-user.response.js';
import { Roles } from '../auth/roles.decorator.js';
import { RequirePermission } from '../permissions/require-permission.decorator.js';
import { PaginationQuery } from '../common/pagination.query.js';
import { CreateRejectionReasonDto } from './dto/create-rejection-reason.dto.js';
import { RejectionReasonAnalyticsQuery } from './dto/list-rejection-reason-analytics.query.js';
import {
  RejectionReasonAnalytics,
  RejectionReasonPage,
  RejectionReasonResponse,
} from './dto/rejection-reason.response.js';
import { UpdateRejectionReasonDto } from './dto/update-rejection-reason.dto.js';
import { RejectionReasonsService } from './rejection-reasons.service.js';

/**
 * The rejection reason catalog (T-882, F-149). Owner, Manager, Team Lead and Recruiter read it (they
 * drop candidates); only the Owner writes. Accounts has no use for it.
 */
@Controller('rejection-reasons')
export class RejectionReasonsController {
  constructor(private readonly reasons: RejectionReasonsService) {}

  @Get()
  @RequirePermission('rejection_reasons', 'view')
  @ApiOkResponse({ type: RejectionReasonPage })
  list(
    @CurrentUser() user: SessionUser,
    @Query() query: PaginationQuery,
  ): Promise<RejectionReasonPage> {
    return this.reasons.list(user, query);
  }

  @Get('analytics')
  @RequirePermission('rejection_reasons', 'view')
  @ApiOkResponse({ type: RejectionReasonAnalytics })
  analytics(
    @CurrentUser() user: SessionUser,
    @Query() query: RejectionReasonAnalyticsQuery,
  ): Promise<RejectionReasonAnalytics> {
    return this.reasons.analytics(user, query);
  }

  @Post()
  @Roles(...REJECTION_REASON_ROLES)
  @ApiCreatedResponse({ type: RejectionReasonResponse })
  @ApiBadRequestResponse({ description: 'Invalid input.' })
  @ApiForbiddenResponse({ description: 'Only the Owner adds them.' })
  @ApiConflictResponse({ description: 'The name is already used.' })
  @ApiUnprocessableEntityResponse({ description: 'Too many reasons.' })
  create(
    @CurrentUser() user: SessionUser,
    @Body() body: CreateRejectionReasonDto,
  ): Promise<RejectionReasonResponse> {
    return this.reasons.create(user, body);
  }

  @Patch(':id')
  @Roles(...REJECTION_REASON_ROLES)
  @ApiOkResponse({ type: RejectionReasonResponse })
  @ApiBadRequestResponse({ description: 'Invalid input.' })
  @ApiForbiddenResponse({ description: 'Only the Owner changes them.' })
  @ApiNotFoundResponse({ description: 'This rejection reason was not found.' })
  @ApiConflictResponse({ description: 'The name is already used.' })
  update(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: UpdateRejectionReasonDto,
  ): Promise<RejectionReasonResponse> {
    return this.reasons.update(user, id, body);
  }

  @Post(':id/archive')
  @HttpCode(200)
  @Roles(...REJECTION_REASON_ROLES)
  @ApiOkResponse({ type: RejectionReasonResponse })
  @ApiForbiddenResponse({ description: 'Only the Owner archives them.' })
  @ApiNotFoundResponse({ description: 'This rejection reason was not found.' })
  archive(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<RejectionReasonResponse> {
    return this.reasons.archive(user, id);
  }
}
