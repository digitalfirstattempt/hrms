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
import { INTEGRATION_ROLES } from '@fa/shared';
import { CurrentUser } from '../auth/current-user.decorator.js';
import { SessionUser } from '../auth/dto/session-user.response.js';
import { Roles } from '../auth/roles.decorator.js';
import { PaginationQuery } from '../common/pagination.query.js';
import { CreateIntegrationDto } from './dto/create-integration.dto.js';
import {
  IntegrationChangePage,
  IntegrationPage,
  IntegrationResponse,
  IntegrationSecretResponse,
  WebhookDeliveryPage,
  WebhookDeliveryResponse,
} from './dto/integration.response.js';
import { ListDeliveriesQuery } from './dto/list-deliveries.query.js';
import { ListIntegrationsQuery } from './dto/list-integrations.query.js';
import { UpdateIntegrationDto } from './dto/update-integration.dto.js';
import { IntegrationsService } from './integrations.service.js';

const FORBIDDEN = 'Only the Owner manages integrations.';
const NOT_FOUND = 'There is no such integration.';

/** API and webhook management (T-872, F-139, D-303 to D-305). Owner only, every route. */
@Controller('integrations')
@Roles(...INTEGRATION_ROLES)
@ApiForbiddenResponse({ description: FORBIDDEN })
export class IntegrationsController {
  constructor(private readonly integrations: IntegrationsService) {}

  @Get()
  @ApiOkResponse({ type: IntegrationPage })
  list(
    @CurrentUser() user: SessionUser,
    @Query() query: ListIntegrationsQuery,
  ): Promise<IntegrationPage> {
    return this.integrations.list(user, query);
  }

  /** The reply holds the signing secret. It is not shown again. */
  @Post()
  @ApiCreatedResponse({ type: IntegrationSecretResponse })
  @ApiBadRequestResponse({
    description:
      'Invalid input, or an address that is not https on a public host.',
  })
  @ApiUnprocessableEntityResponse({
    description: 'The limit of integrations is reached.',
  })
  create(
    @CurrentUser() user: SessionUser,
    @Body() body: CreateIntegrationDto,
  ): Promise<IntegrationSecretResponse> {
    return this.integrations.create(user, body);
  }

  @Patch(':id')
  @ApiOkResponse({ type: IntegrationResponse })
  @ApiBadRequestResponse({
    description: 'Invalid input, or a refused address.',
  })
  @ApiNotFoundResponse({ description: NOT_FOUND })
  update(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: UpdateIntegrationDto,
  ): Promise<IntegrationResponse> {
    return this.integrations.update(user, id, body);
  }

  @Post(':id/pause')
  @HttpCode(200)
  @ApiOkResponse({ type: IntegrationResponse })
  @ApiNotFoundResponse({ description: NOT_FOUND })
  pause(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<IntegrationResponse> {
    return this.integrations.setActive(user, id, false);
  }

  @Post(':id/resume')
  @HttpCode(200)
  @ApiOkResponse({ type: IntegrationResponse })
  @ApiNotFoundResponse({ description: NOT_FOUND })
  resume(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<IntegrationResponse> {
    return this.integrations.setActive(user, id, true);
  }

  @Post(':id/archive')
  @HttpCode(200)
  @ApiOkResponse({ type: IntegrationResponse })
  @ApiNotFoundResponse({ description: NOT_FOUND })
  archive(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<IntegrationResponse> {
    return this.integrations.archive(user, id);
  }

  /** Replaces the signing secret. The old one stops working at once; the reply holds the new one, once. */
  @Post(':id/rotate-secret')
  @HttpCode(200)
  @ApiOkResponse({ type: IntegrationSecretResponse })
  @ApiNotFoundResponse({ description: NOT_FOUND })
  rotateSecret(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<IntegrationSecretResponse> {
    return this.integrations.rotateSecret(user, id);
  }

  /** Sends a `webhook.ping` to the receiver now and answers with how it went. */
  @Post(':id/test')
  @HttpCode(200)
  @ApiOkResponse({ type: WebhookDeliveryResponse })
  @ApiNotFoundResponse({ description: NOT_FOUND })
  @ApiConflictResponse({ description: 'The integration is paused.' })
  sendTest(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<WebhookDeliveryResponse> {
    return this.integrations.sendTest(user, id);
  }

  @Get(':id/deliveries')
  @ApiOkResponse({ type: WebhookDeliveryPage })
  @ApiNotFoundResponse({ description: NOT_FOUND })
  deliveries(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Query() query: ListDeliveriesQuery,
  ): Promise<WebhookDeliveryPage> {
    return this.integrations.listDeliveries(user, id, query);
  }

  @Post(':id/deliveries/:deliveryId/retry')
  @HttpCode(200)
  @ApiOkResponse({ type: WebhookDeliveryResponse })
  @ApiNotFoundResponse({ description: 'There is no such delivery.' })
  @ApiConflictResponse({
    description: 'Only a failed delivery can be retried.',
  })
  retry(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('deliveryId', ParseUUIDPipe) deliveryId: string,
  ): Promise<WebhookDeliveryResponse> {
    return this.integrations.retryDelivery(user, id, deliveryId);
  }

  @Get(':id/changes')
  @ApiOkResponse({ type: IntegrationChangePage })
  @ApiNotFoundResponse({ description: NOT_FOUND })
  changes(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Query() query: PaginationQuery,
  ): Promise<IntegrationChangePage> {
    return this.integrations.listChanges(user, id, query);
  }
}
