import { Module } from '@nestjs/common';
import { ClientsModule } from '../clients/clients.module.js';
import { IncentiveRaiseService } from './incentive-raise.service.js';
import { IncentiveRulesController } from './incentive-rules.controller.js';
import { IncentiveRulesService } from './incentive-rules.service.js';
import { IncentivesController } from './incentives.controller.js';
import { IncentivesService } from './incentives.service.js';

/**
 * Incentives (T-783, D-119): rules, the incentives they raise, approval and payment. The stage-move
 * lapse (`incentive-sync.ts`) and the payroll hooks (`incentive-payroll.ts`) are plain functions the
 * submissions and payroll services call in their own transactions.
 */
@Module({
  imports: [ClientsModule],
  controllers: [IncentiveRulesController, IncentivesController],
  providers: [IncentiveRulesService, IncentivesService, IncentiveRaiseService],
})
export class IncentivesModule {}
