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
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
} from '@nestjs/swagger';
import { MANAGEMENT_ROLES } from '@fa/shared';
import { CurrentUser } from '../auth/current-user.decorator.js';
import { SessionUser } from '../auth/dto/session-user.response.js';
import { Roles } from '../auth/roles.decorator.js';
import { PaginationQuery } from '../common/pagination.query.js';
import { ClientCoversService } from './client-covers.service.js';
import {
  ClientCoverPage,
  ClientCoverResponse,
  CreateClientCoverDto,
} from './dto/client-cover.dto.js';

/** Client-manager covers (T-1901, D-2301): Owner and Manager; the service checks which client and which cover. */
@Controller('clients/:id/covers')
@Roles(...MANAGEMENT_ROLES)
export class ClientCoversController {
  constructor(private readonly covers: ClientCoversService) {}

  @Get()
  @ApiOkResponse({ type: ClientCoverPage })
  @ApiForbiddenResponse({ description: 'Only the Owner or a Manager.' })
  @ApiNotFoundResponse({ description: 'Not found or not yours.' })
  list(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Query() query: PaginationQuery,
  ): Promise<ClientCoverPage> {
    return this.covers.list(user, id, query);
  }

  @Post()
  @ApiCreatedResponse({ type: ClientCoverResponse })
  @ApiBadRequestResponse({ description: 'Dates or person not allowed.' })
  @ApiNotFoundResponse({ description: 'Not found or not a client you run.' })
  @ApiConflictResponse({ description: 'The client already has a cover.' })
  create(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: CreateClientCoverDto,
  ): Promise<ClientCoverResponse> {
    return this.covers.create(user, id, body);
  }

  @Post(':coverId/cancel')
  @HttpCode(200)
  @ApiOkResponse({ type: ClientCoverResponse })
  @ApiNotFoundResponse({ description: 'Not found or not your cover.' })
  @ApiConflictResponse({ description: 'Already finished.' })
  cancel(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('coverId', ParseUUIDPipe) coverId: string,
  ): Promise<ClientCoverResponse> {
    return this.covers.cancel(user, id, coverId);
  }
}
