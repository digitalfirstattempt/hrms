import { Module } from '@nestjs/common';
import { FileStorageService } from '../common/file-storage.service.js';
import { EmployeeDocumentsController } from './employee-documents.controller.js';
import { EmployeeDocumentsService } from './employee-documents.service.js';
import { EmployeesController } from './employees.controller.js';
import { EmployeesService } from './employees.service.js';

@Module({
  controllers: [EmployeesController, EmployeeDocumentsController],
  providers: [EmployeesService, EmployeeDocumentsService, FileStorageService],
})
export class EmployeesModule {}
