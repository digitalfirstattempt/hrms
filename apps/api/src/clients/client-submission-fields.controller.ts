import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Put,
  Query,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
} from '@nestjs/swagger';
import { CurrentUser } from '../auth/current-user.decorator.js';
import { SessionUser } from '../auth/dto/session-user.response.js';
import { RequirePermission } from '../permissions/require-permission.decorator.js';
import { PaginationQuery } from '../common/pagination.query.js';
import { ClientSubmissionFieldsService } from './client-submission-fields.service.js';
import {
  ClientSubmissionFieldEditPage,
  ClientSubmissionFieldsResponse,
  SetClientSubmissionFieldsDto,
} from './dto/client-submission-fields.dto.js';

/**
 * Extra candidate fields a client requires before a candidate is put forward (T-2316, D-22316). Owner and Manager only,
 * a Manager on their own clients; out of scope is 404.
 */
@Controller('clients/:clientId/submission-fields')
export class ClientSubmissionFieldsController {
  constructor(private readonly fields: ClientSubmissionFieldsService) {}

  @Get()
  @RequirePermission('client_submission_fields', 'view')
  @ApiOkResponse({ type: ClientSubmissionFieldsResponse })
  @ApiNotFoundResponse({ description: 'Not found or outside your clients.' })
  get(
    @CurrentUser() user: SessionUser,
    @Param('clientId', ParseUUIDPipe) clientId: string,
  ): Promise<ClientSubmissionFieldsResponse> {
    return this.fields.get(user, clientId);
  }

  @Put()
  @RequirePermission('client_submission_fields', 'edit')
  @ApiOkResponse({ type: ClientSubmissionFieldsResponse })
  @ApiBadRequestResponse({ description: 'A field outside the allowed list.' })
  @ApiNotFoundResponse({ description: 'Not found or outside your clients.' })
  set(
    @CurrentUser() user: SessionUser,
    @Param('clientId', ParseUUIDPipe) clientId: string,
    @Body() body: SetClientSubmissionFieldsDto,
  ): Promise<ClientSubmissionFieldsResponse> {
    return this.fields.set(user, clientId, body);
  }

  @Get('history')
  @RequirePermission('client_submission_fields', 'view')
  @ApiOkResponse({ type: ClientSubmissionFieldEditPage })
  @ApiNotFoundResponse({ description: 'Not found or outside your clients.' })
  history(
    @CurrentUser() user: SessionUser,
    @Param('clientId', ParseUUIDPipe) clientId: string,
    @Query() query: PaginationQuery,
  ): Promise<ClientSubmissionFieldEditPage> {
    return this.fields.edits(user, clientId, query);
  }
}
