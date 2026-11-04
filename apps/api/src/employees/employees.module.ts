import { Module } from '@nestjs/common';
import { PresenceModule } from '../presence/presence.module.js';
import { AppSettingsModule } from '../app-settings/app-settings.module.js';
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
  imports: [AppSettingsModule, PresenceModule],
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
    FileStorageService,
  ],
})
export class EmployeesModule {}
