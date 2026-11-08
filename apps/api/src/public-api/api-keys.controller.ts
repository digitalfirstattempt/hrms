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
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiUnprocessableEntityResponse,
} from '@nestjs/swagger';
import { INTEGRATION_ROLES } from '@fa/shared';
import { CurrentUser } from '../auth/current-user.decorator.js';
import { SessionUser } from '../auth/dto/session-user.response.js';
import { Roles } from '../auth/roles.decorator.js';
import { PaginationQuery } from '../common/pagination.query.js';
import { ApiKeysService } from './api-keys.service.js';
import {
  ApiKeyPage,
  ApiKeyResponse,
  ApiKeySecretResponse,
} from './dto/api-key.response.js';
import { CreateApiKeyDto } from './dto/create-api-key.dto.js';

/** Public API keys (T-1571, D-1100). Owner only, like integrations. */
@Controller('api-keys')
@Roles(...INTEGRATION_ROLES)
@ApiForbiddenResponse({ description: 'Only the Owner manages API keys.' })
export class ApiKeysController {
  constructor(private readonly keys: ApiKeysService) {}

  @Get()
  @ApiOkResponse({ type: ApiKeyPage })
  list(
    @CurrentUser() user: SessionUser,
    @Query() query: PaginationQuery,
  ): Promise<ApiKeyPage> {
    return this.keys.list(user, query);
  }

  /** The reply holds the key. It is not shown again. */
  @Post()
  @ApiCreatedResponse({ type: ApiKeySecretResponse })
  @ApiBadRequestResponse({ description: 'Invalid input.' })
  @ApiUnprocessableEntityResponse({
    description: 'The limit of live keys is reached.',
  })
  create(
    @CurrentUser() user: SessionUser,
    @Body() body: CreateApiKeyDto,
  ): Promise<ApiKeySecretResponse> {
    return this.keys.create(user, body);
  }

  @Post(':id/revoke')
  @HttpCode(200)
  @ApiOkResponse({ type: ApiKeyResponse })
  @ApiNotFoundResponse({ description: 'There is no such live key.' })
  revoke(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<ApiKeyResponse> {
    return this.keys.revoke(user, id);
  }
}
