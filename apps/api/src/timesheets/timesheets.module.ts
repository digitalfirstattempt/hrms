import { Module } from '@nestjs/common';
import { FileStorageService } from '../common/file-storage.service.js';
import { TimesheetsController } from './timesheets.controller.js';
import { TimesheetsService } from './timesheets.service.js';

@Module({
  controllers: [TimesheetsController],
  providers: [TimesheetsService, FileStorageService],
})
export class TimesheetsModule {}
