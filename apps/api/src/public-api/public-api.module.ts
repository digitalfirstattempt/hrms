import { Module } from '@nestjs/common';
import { LimitsModule } from '../limits/limits.module.js';
import { SubscriptionsModule } from '../subscriptions/subscriptions.module.js';
import { ApiKeyGuard } from './api-key.guard.js';
import { ApiKeysController } from './api-keys.controller.js';
import { ApiKeysService } from './api-keys.service.js';
import { PublicApiController } from './public-api.controller.js';

/** Public API keys and the keyed `/public/v1` routes (T-1571, D-1100). Every keyed call is metered as `API_CALLS`. */
@Module({
  imports: [LimitsModule, SubscriptionsModule],
  controllers: [ApiKeysController, PublicApiController],
  providers: [ApiKeysService, ApiKeyGuard],
})
export class PublicApiModule {}
