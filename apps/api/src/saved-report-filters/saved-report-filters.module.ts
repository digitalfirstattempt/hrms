import { Module } from '@nestjs/common';
import { SavedReportFiltersController } from './saved-report-filters.controller.js';
import { SavedReportFiltersService } from './saved-report-filters.service.js';

/** Saved report filters (T-1909, D-1909). */
@Module({
  controllers: [SavedReportFiltersController],
  providers: [SavedReportFiltersService],
})
export class SavedReportFiltersModule {}
