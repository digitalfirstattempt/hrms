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
  ApiCreatedResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
} from '@nestjs/swagger';
import { CurrentUser } from '../auth/current-user.decorator.js';
import { SessionUser } from '../auth/dto/session-user.response.js';
import { RequirePermission } from '../permissions/require-permission.decorator.js';
import { PaginationQuery } from '../common/pagination.query.js';
import { ClientCustomFieldsService } from './client-custom-fields.service.js';
import {
  ArchiveClientCustomFieldDto,
  ClientCustomFieldEditPage,
  ClientCustomFieldList,
  ClientCustomFieldResponse,
  CreateClientCustomFieldDto,
  UpdateClientCustomFieldDto,
} from './dto/client-custom-fields.dto.js';

/**
 * A client's own submission fields (T-2457, D-22457): extra questions asked when a candidate is put forward to its jobs.
 * Owner and Manager only, like the required submission fields (a Manager on their own clients; out of scope is 404).
 * Recruiters and Team Leads read a job's live fields on the requirement instead.
 */
@Controller('clients/:clientId/custom-submission-fields')
export class ClientCustomFieldsController {
  constructor(private readonly fields: ClientCustomFieldsService) {}

  @Get()
  @RequirePermission('client_submission_fields', 'view')
  @ApiOkResponse({ type: ClientCustomFieldList })
  @ApiNotFoundResponse({ description: 'Not found or outside your clients.' })
  list(
    @CurrentUser() user: SessionUser,
    @Param('clientId', ParseUUIDPipe) clientId: string,
  ): Promise<ClientCustomFieldList> {
    return this.fields.list(user, clientId);
  }

  @Post()
  @RequirePermission('client_submission_fields', 'create')
  @ApiCreatedResponse({ type: ClientCustomFieldResponse })
  @ApiBadRequestResponse({
    description:
      'Invalid input, the client already has the most fields, the name is taken, or a choice field has no options.',
  })
  @ApiNotFoundResponse({ description: 'Not found or outside your clients.' })
  create(
    @CurrentUser() user: SessionUser,
    @Param('clientId', ParseUUIDPipe) clientId: string,
    @Body() body: CreateClientCustomFieldDto,
  ): Promise<ClientCustomFieldResponse> {
    return this.fields.create(user, clientId, body);
  }

  @Get('history')
  @RequirePermission('client_submission_fields', 'view')
  @ApiOkResponse({ type: ClientCustomFieldEditPage })
  @ApiNotFoundResponse({ description: 'Not found or outside your clients.' })
  history(
    @CurrentUser() user: SessionUser,
    @Param('clientId', ParseUUIDPipe) clientId: string,
    @Query() query: PaginationQuery,
  ): Promise<ClientCustomFieldEditPage> {
    return this.fields.edits(user, clientId, query);
  }

  @Patch(':id')
  @RequirePermission('client_submission_fields', 'edit')
  @ApiOkResponse({ type: ClientCustomFieldResponse })
  @ApiBadRequestResponse({
    description:
      'Invalid input, the name is taken, or a choice field has no options.',
  })
  @ApiNotFoundResponse({
    description:
      'The client or field was not found or is outside your clients.',
  })
  update(
    @CurrentUser() user: SessionUser,
    @Param('clientId', ParseUUIDPipe) clientId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: UpdateClientCustomFieldDto,
  ): Promise<ClientCustomFieldResponse> {
    return this.fields.update(user, clientId, id, body);
  }

  @Post(':id/archive')
  @RequirePermission('client_submission_fields', 'delete')
  @HttpCode(200)
  @ApiOkResponse({ type: ClientCustomFieldResponse })
  @ApiNotFoundResponse({
    description:
      'The client or field was not found or is outside your clients.',
  })
  archive(
    @CurrentUser() user: SessionUser,
    @Param('clientId', ParseUUIDPipe) clientId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: ArchiveClientCustomFieldDto,
  ): Promise<ClientCustomFieldResponse> {
    return this.fields.archive(user, clientId, id, body);
  }
}
