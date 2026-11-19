import { Module } from '@nestjs/common';
import { AppSettingsModule } from '../app-settings/app-settings.module.js';
import { AttendanceRulesModule } from '../attendance-rules/attendance-rules.module.js';
import { PresenceModule } from '../presence/presence.module.js';
import { LeavePolicyModule } from '../leave-policy/leave-policy.module.js';
import { AttendanceExportService } from './attendance-export.service.js';
import { AttendanceImportService } from './attendance-import.service.js';
import { AttendanceController } from './attendance.controller.js';
import { AttendanceService } from './attendance.service.js';
import { LeavesController } from './leaves.controller.js';
import { LeavesService } from './leaves.service.js';
import { ShortfallSweepRunner } from './shortfall-sweep-runner.js';
import { ShortfallsController } from './shortfalls.controller.js';
import { ShortfallsService } from './shortfalls.service.js';

/** Attendance and leave (T-402, D-033): both live under the `attendance` NavItem. */
@Module({
  imports: [
    AppSettingsModule,
    AttendanceRulesModule,
    LeavePolicyModule,
    PresenceModule,
  ],
  controllers: [AttendanceController, LeavesController, ShortfallsController],
  providers: [
    AttendanceExportService,
    AttendanceImportService,
    AttendanceService,
    LeavesService,
    ShortfallsService,
    ShortfallSweepRunner,
  ],
  exports: [AttendanceService],
})
export class AttendanceModule {}
