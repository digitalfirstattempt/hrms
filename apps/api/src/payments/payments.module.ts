import { Module } from '@nestjs/common';
import { PaymentsController } from './payments.controller.js';
import { PaymentsService } from './payments.service.js';
import { ReceiptsController } from './receipts.controller.js';
import { ReceiptsService } from './receipts.service.js';

@Module({
  controllers: [PaymentsController, ReceiptsController],
  providers: [PaymentsService, ReceiptsService],
})
export class PaymentsModule {}
