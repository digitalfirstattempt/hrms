import { Module } from '@nestjs/common';
import { IntegrationSecret } from './integration-secret.js';
import { IntegrationsController } from './integrations.controller.js';
import { IntegrationsService } from './integrations.service.js';
import { WebhookDeliveryService } from './webhook-delivery.service.js';
import { WebhookRunner } from './webhook-runner.js';
import { WebhookTransport } from './webhook-transport.js';

/**
 * API and webhook management (T-872, F-139). Other modules import this one and call `WebhookDeliveryService.emit` after a
 * business action. Importing it adds the Owner's routes only: the 15 second delivery tick starts from `main.ts`
 * (`WebhookRunner.start`), so a test app never sends by itself.
 */
@Module({
  controllers: [IntegrationsController],
  providers: [
    IntegrationsService,
    IntegrationSecret,
    WebhookDeliveryService,
    WebhookRunner,
    WebhookTransport,
  ],
  exports: [WebhookDeliveryService, WebhookRunner],
})
export class IntegrationsModule {}
