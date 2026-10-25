import { Module } from '@nestjs/common';
import { AppSettingsModule } from '../app-settings/app-settings.module.js';
import { LeavePolicyModule } from '../leave-policy/leave-policy.module.js';
import { MyPayslipsController } from './my-payslips.controller.js';
import { PayrollController } from './payroll.controller.js';
import { PayrollService } from './payroll.service.js';

@Module({
  imports: [AppSettingsModule, LeavePolicyModule],
  controllers: [PayrollController, MyPayslipsController],
  providers: [PayrollService],
})
export class PayrollModule {}
