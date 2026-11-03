import { Module } from '@nestjs/common';
import { VendorPayoutsModule } from '../vendor-payouts/vendor-payouts.module.js';
import { VendorStatementController } from './vendor-statement.controller.js';
import { VendorStatementService } from './vendor-statement.service.js';

/** Vendor statement (T-853, F-120): a read-only ledger per vendor. Writes nothing. */
@Module({
  imports: [VendorPayoutsModule],
  controllers: [VendorStatementController],
  providers: [VendorStatementService],
})
export class VendorStatementModule {}
