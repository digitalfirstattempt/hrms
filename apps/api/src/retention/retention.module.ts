import { Module } from '@nestjs/common';
import { RetentionController } from './retention.controller.js';
import { RetentionRunner } from './retention-runner.js';
import { RetentionService } from './retention.service.js';

/**
 * Data retention (T-869, F-136). Importing the module adds the Owner's routes only: the hourly job starts from `main.ts`
 * (`RetentionRunner.start`), so a test app never deletes by itself.
 */
@Module({
  controllers: [RetentionController],
  providers: [RetentionService, RetentionRunner],
  exports: [RetentionRunner],
})
export class RetentionModule {}
