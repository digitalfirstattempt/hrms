import { Module } from '@nestjs/common';
import { EmployeesModule } from '../employees/employees.module.js';
import { PayrollDisbursementsController } from './payroll-disbursements.controller.js';
import { PayrollDisbursementsService } from './payroll-disbursements.service.js';
import { SettlementPaymentsController } from './settlement-payments.controller.js';
import { SettlementPaymentsService } from './settlement-payments.service.js';

@Module({
  imports: [EmployeesModule],
  controllers: [PayrollDisbursementsController, SettlementPaymentsController],
  providers: [PayrollDisbursementsService, SettlementPaymentsService],
})
export class PayrollDisbursementsModule {}
