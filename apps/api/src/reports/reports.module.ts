import { Module } from '@nestjs/common';
import { AppSettingsModule } from '../app-settings/app-settings.module.js';
import { JobCapacityService } from './job-capacity.service.js';
import { ReportBuilderController } from './report-builder.controller.js';
import { ReportBuilderService } from './report-builder.service.js';
import { ReportsController } from './reports.controller.js';
import { ReportsService } from './reports.service.js';

/**
 * Standard reports with filters and CSV export (T-602, D-046) and the custom report builder with
 * Excel and PDF download (T-797): read-only over other modules' tables.
 */
@Module({
  imports: [AppSettingsModule],
  controllers: [ReportsController, ReportBuilderController],
  providers: [ReportsService, ReportBuilderService, JobCapacityService],
  exports: [ReportsService, ReportBuilderService],
})
export class ReportsModule {}
