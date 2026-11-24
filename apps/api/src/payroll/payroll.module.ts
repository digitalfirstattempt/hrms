import { AgencyBrandingModule } from '../agency-branding/agency-branding.module.js';
import { Module } from '@nestjs/common';
import { AttendanceRulesModule } from '../attendance-rules/attendance-rules.module.js';
import { AppSettingsModule } from '../app-settings/app-settings.module.js';
import { EmployeesModule } from '../employees/employees.module.js';
import { LeavePolicyModule } from '../leave-policy/leave-policy.module.js';
import { MyPayslipsController } from './my-payslips.controller.js';
import { PayrollController } from './payroll.controller.js';
import { PayrollService } from './payroll.service.js';

@Module({
  imports: [
    AgencyBrandingModule,
    AppSettingsModule,
    AttendanceRulesModule,
    EmployeesModule,
    LeavePolicyModule,
  ],
  controllers: [PayrollController, MyPayslipsController],
  providers: [PayrollService],
})
export class PayrollModule {}
