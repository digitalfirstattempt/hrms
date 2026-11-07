import { Module } from '@nestjs/common';
import { DataBackupsService } from './data-backups.service.js';
import { DataExportsService } from './data-exports.service.js';
import { DataRecoveryController } from './data-recovery.controller.js';
import { LimitsModule } from '../limits/limits.module.js';

/** Data export and recovery (T-868, F-135): the Owner's bulk CSV export, backups and restore tests. */
@Module({
  imports: [LimitsModule],
  controllers: [DataRecoveryController],
  providers: [DataExportsService, DataBackupsService],
})
export class DataRecoveryModule {}
