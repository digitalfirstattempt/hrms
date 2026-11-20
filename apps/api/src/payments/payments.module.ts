import { Module } from '@nestjs/common';
import { ClientsModule } from '../clients/clients.module.js';
import { IncentiveRaiseService } from '../incentives/incentive-raise.service.js';
import { PaymentsController } from './payments.controller.js';
import { PaymentsService } from './payments.service.js';
import { ReceiptsController } from './receipts.controller.js';
import { ReceiptsService } from './receipts.service.js';

/**
 * Payments and receipts. The payment writes raise the receipts-basis incentives a payment earns
 * (T-2222a, D-22222a) through `IncentiveRaiseService`, a stateless provider given here with the
 * `FeeRevisionsService` it needs, so importing `IncentivesModule` does not move its routes ahead
 * in the OpenAPI document.
 */
@Module({
  imports: [ClientsModule],
  controllers: [PaymentsController, ReceiptsController],
  providers: [PaymentsService, ReceiptsService, IncentiveRaiseService],
})
export class PaymentsModule {}
