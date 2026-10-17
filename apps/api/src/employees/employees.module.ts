import { Module } from '@nestjs/common';
import { AppSettingsModule } from '../app-settings/app-settings.module.js';
import { FileStorageService } from '../common/file-storage.service.js';
import { EmployeeDocumentsController } from './employee-documents.controller.js';
import { EmployeeDocumentsService } from './employee-documents.service.js';
import { EmployeesController } from './employees.controller.js';
import { EmployeesService } from './employees.service.js';

@Module({
  imports: [AppSettingsModule],
  controllers: [EmployeesController, EmployeeDocumentsController],
  providers: [EmployeesService, EmployeeDocumentsService, FileStorageService],
})
export class EmployeesModule {}
