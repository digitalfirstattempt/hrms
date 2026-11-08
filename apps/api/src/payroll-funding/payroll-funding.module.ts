import { Module } from '@nestjs/common';
import { AppSettingsModule } from '../app-settings/app-settings.module.js';
import { FundingPromisesController } from './funding-promises.controller.js';
import { FundingPromisesService } from './funding-promises.service.js';
import { PayrollFundingController } from './payroll-funding.controller.js';
import { PayrollFundingService } from './payroll-funding.service.js';

@Module({
  imports: [AppSettingsModule],
  controllers: [PayrollFundingController, FundingPromisesController],
  providers: [PayrollFundingService, FundingPromisesService],
})
export class PayrollFundingModule {}
