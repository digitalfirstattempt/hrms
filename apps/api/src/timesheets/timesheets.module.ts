import { Module } from '@nestjs/common';
import { FileStorageService } from '../common/file-storage.service.js';
import { TimesheetsController } from './timesheets.controller.js';
import { TimesheetsService } from './timesheets.service.js';
import { LimitsModule } from '../limits/limits.module.js';

@Module({
  imports: [LimitsModule],
  controllers: [TimesheetsController],
  providers: [TimesheetsService, FileStorageService],
})
export class TimesheetsModule {}
