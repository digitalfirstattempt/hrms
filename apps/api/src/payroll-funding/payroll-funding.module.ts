import { Module } from '@nestjs/common';
import { PayrollFundingController } from './payroll-funding.controller.js';
import { PayrollFundingService } from './payroll-funding.service.js';

@Module({
  controllers: [PayrollFundingController],
  providers: [PayrollFundingService],
})
export class PayrollFundingModule {}
