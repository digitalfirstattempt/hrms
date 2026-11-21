import { Module } from '@nestjs/common';
import { ReportsModule } from '../reports/reports.module.js';
import { SavedBuilderReportsController } from './saved-builder-reports.controller.js';
import { SavedBuilderReportsService } from './saved-builder-reports.service.js';

/** Saved custom report builder definitions (T-2300, D-22300). */
@Module({
  imports: [ReportsModule],
  controllers: [SavedBuilderReportsController],
  providers: [SavedBuilderReportsService],
})
export class SavedBuilderReportsModule {}
