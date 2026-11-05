import { Module } from '@nestjs/common';
import { PayrollDisbursementsController } from './payroll-disbursements.controller.js';
import { PayrollDisbursementsService } from './payroll-disbursements.service.js';

@Module({
  controllers: [PayrollDisbursementsController],
  providers: [PayrollDisbursementsService],
})
export class PayrollDisbursementsModule {}
