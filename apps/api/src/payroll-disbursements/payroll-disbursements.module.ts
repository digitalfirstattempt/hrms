import { Module } from '@nestjs/common';
import { EmployeesModule } from '../employees/employees.module.js';
import { PayrollDisbursementsController } from './payroll-disbursements.controller.js';
import { PayrollDisbursementsService } from './payroll-disbursements.service.js';

@Module({
  imports: [EmployeesModule],
  controllers: [PayrollDisbursementsController],
  providers: [PayrollDisbursementsService],
})
export class PayrollDisbursementsModule {}
