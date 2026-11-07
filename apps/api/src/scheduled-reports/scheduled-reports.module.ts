import { AgencyBrandingModule } from '../agency-branding/agency-branding.module.js';
import { Module } from '@nestjs/common';
import { MailModule } from '../mail/mail.module.js';
import { ReportsModule } from '../reports/reports.module.js';
import { ScheduledReportRunner } from './scheduled-report-runner.js';
import { ScheduledReportsController } from './scheduled-reports.controller.js';
import { ScheduledReportsService } from './scheduled-reports.service.js';

/**
 * Scheduled report emails (T-811, F-075). Importing the module adds the routes only: the minute
 * tick starts from `main.ts` (`ScheduledReportRunner.start`), so a test app never sends by itself.
 */
@Module({
  imports: [AgencyBrandingModule, MailModule, ReportsModule],
  controllers: [ScheduledReportsController],
  providers: [ScheduledReportsService, ScheduledReportRunner],
  exports: [ScheduledReportRunner],
})
export class ScheduledReportsModule {}
