import { Module } from '@nestjs/common';
import { LimitsModule } from '../limits/limits.module.js';
import { PresenceModule } from '../presence/presence.module.js';
import { LeavePolicyModule } from '../leave-policy/leave-policy.module.js';
import { EmployeeDeploymentLifecycleService } from './employee-deployment-lifecycle.service.js';
import { AppSettingsModule } from '../app-settings/app-settings.module.js';
import { AttendanceRulesModule } from '../attendance-rules/attendance-rules.module.js';
import { FileStorageService } from '../common/file-storage.service.js';
import { EmployeeDocumentsController } from './employee-documents.controller.js';
import { EmployeeDocumentsService } from './employee-documents.service.js';
import { EmployeeDeploymentsController } from './employee-deployments.controller.js';
import { EmployeeDeploymentsService } from './employee-deployments.service.js';
import { EmployeeIdentityController } from './employee-identity.controller.js';
import { EmployeeIdentityService } from './employee-identity.service.js';
import { EmployeesController } from './employees.controller.js';
import { EmployeesService } from './employees.service.js';

@Module({
  imports: [
    AppSettingsModule,
    AttendanceRulesModule,
    LimitsModule,
    PresenceModule,
    LeavePolicyModule,
  ],
  controllers: [
    EmployeesController,
    EmployeeDocumentsController,
    EmployeeIdentityController,
    EmployeeDeploymentsController,
  ],
  providers: [
    EmployeesService,
    EmployeeDocumentsService,
    EmployeeIdentityService,
    EmployeeDeploymentsService,
    EmployeeDeploymentLifecycleService,
    FileStorageService,
  ],
  exports: [EmployeeIdentityService],
})
export class EmployeesModule {}
