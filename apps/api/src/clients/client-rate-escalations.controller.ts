import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
} from '@nestjs/swagger';
import { CurrentUser } from '../auth/current-user.decorator.js';
import { SessionUser } from '../auth/dto/session-user.response.js';
import { RequirePermission } from '../permissions/require-permission.decorator.js';
import { PaginationQuery } from '../common/pagination.query.js';
import { ClientRateEscalationsService } from './client-rate-escalations.service.js';
import {
  CreateRateEscalationDto,
  ListRateEscalationsQuery,
  ProposeRateEscalationDto,
  RateEscalationNoteDto,
} from './dto/rate-escalation.dto.js';
import {
  RateEscalationChangePage,
  RateEscalationItemPage,
  RateEscalationPage,
  RateEscalationResponse,
} from './dto/rate-escalation.response.js';

/** Rate escalation schedules across the caller's clients (T-908, D-363). Read: Owner, Manager, TL, Accounts. */
@Controller('rate-escalations')
export class RateEscalationsController {
  constructor(private readonly escalations: ClientRateEscalationsService) {}

  @Get()
  @RequirePermission('client_rate_escalations', 'view')
  @ApiOkResponse({ type: RateEscalationItemPage })
  list(
    @CurrentUser() user: SessionUser,
    @Query() query: ListRateEscalationsQuery,
  ): Promise<RateEscalationItemPage> {
    return this.escalations.worklist(user, query);
  }
}

/**
 * A client's rate escalation schedule (T-908, F-175, D-363 to D-365). Reads: the client's own roles
 * under `clientScope`. Scheduling, proposing, skipping and ending: Owner and the client's Manager.
 * Proposing only ever adds a PENDING fee revision (T-895); a person still decides it.
 */
@Controller('clients/:clientId/rate-escalations')
export class ClientRateEscalationsController {
  constructor(private readonly escalations: ClientRateEscalationsService) {}

  @Get()
  @RequirePermission('client_rate_escalations', 'view')
  @ApiOkResponse({ type: RateEscalationPage })
  @ApiNotFoundResponse({ description: 'Not found or outside your clients.' })
  list(
    @CurrentUser() user: SessionUser,
    @Param('clientId', ParseUUIDPipe) clientId: string,
    @Query() query: PaginationQuery,
  ): Promise<RateEscalationPage> {
    return this.escalations.list(user, clientId, query);
  }

  @Post()
  @RequirePermission('client_rate_escalations', 'create')
  @ApiCreatedResponse({ type: RateEscalationResponse })
  @ApiBadRequestResponse({
    description:
      'The schedule does not fit its kind, or the terms are invalid.',
  })
  @ApiConflictResponse({
    description: 'The client already has an active schedule.',
  })
  @ApiNotFoundResponse({
    description: 'Client not found, archived, or not yours.',
  })
  create(
    @CurrentUser() user: SessionUser,
    @Param('clientId', ParseUUIDPipe) clientId: string,
    @Body() body: CreateRateEscalationDto,
  ): Promise<RateEscalationResponse> {
    return this.escalations.create(user, clientId, body);
  }

  @Post(':id/propose')
  @RequirePermission('client_rate_escalations', 'edit')
  @HttpCode(200)
  @ApiOkResponse({ type: RateEscalationResponse })
  @ApiConflictResponse({
    description:
      'Not due yet, a revision is already waiting, or the schedule ended.',
  })
  @ApiNotFoundResponse({ description: 'Not found, archived, or not yours.' })
  propose(
    @CurrentUser() user: SessionUser,
    @Param('clientId', ParseUUIDPipe) clientId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: ProposeRateEscalationDto,
  ): Promise<RateEscalationResponse> {
    return this.escalations.propose(user, clientId, id, body);
  }

  @Post(':id/skip')
  @RequirePermission('client_rate_escalations', 'edit')
  @HttpCode(200)
  @ApiOkResponse({ type: RateEscalationResponse })
  @ApiConflictResponse({ description: 'The schedule ended.' })
  @ApiNotFoundResponse({ description: 'Not found, archived, or not yours.' })
  skip(
    @CurrentUser() user: SessionUser,
    @Param('clientId', ParseUUIDPipe) clientId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: RateEscalationNoteDto,
  ): Promise<RateEscalationResponse> {
    return this.escalations.skip(user, clientId, id, body);
  }

  @Post(':id/end')
  @RequirePermission('client_rate_escalations', 'edit')
  @HttpCode(200)
  @ApiOkResponse({ type: RateEscalationResponse })
  @ApiConflictResponse({ description: 'The schedule already ended.' })
  @ApiNotFoundResponse({ description: 'Not found, archived, or not yours.' })
  end(
    @CurrentUser() user: SessionUser,
    @Param('clientId', ParseUUIDPipe) clientId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: RateEscalationNoteDto,
  ): Promise<RateEscalationResponse> {
    return this.escalations.end(user, clientId, id, body);
  }

  @Get(':id/changes')
  @RequirePermission('client_rate_escalations', 'view')
  @ApiOkResponse({ type: RateEscalationChangePage })
  @ApiNotFoundResponse({ description: 'Not found or not yours.' })
  changes(
    @CurrentUser() user: SessionUser,
    @Param('clientId', ParseUUIDPipe) clientId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Query() query: PaginationQuery,
  ): Promise<RateEscalationChangePage> {
    return this.escalations.changes(user, clientId, id, query);
  }
}
