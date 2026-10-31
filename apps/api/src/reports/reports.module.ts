import { Module } from '@nestjs/common';
import { ReportBuilderController } from './report-builder.controller.js';
import { ReportBuilderService } from './report-builder.service.js';
import { ReportsController } from './reports.controller.js';
import { ReportsService } from './reports.service.js';

/**
 * Standard reports with filters and CSV export (T-602, D-046) and the custom report builder with
 * Excel and PDF download (T-797): read-only over other modules' tables.
 */
@Module({
  controllers: [ReportsController, ReportBuilderController],
  providers: [ReportsService, ReportBuilderService],
  exports: [ReportsService],
})
export class ReportsModule {}
