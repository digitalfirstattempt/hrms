import { Module } from '@nestjs/common';
import { AppSettingsModule } from '../app-settings/app-settings.module.js';
import { AttendanceRulesController } from './attendance-rules.controller.js';
import { AttendanceRulesService } from './attendance-rules.service.js';

/** Scoped attendance rules (T-2149, D-2149). Import it to inject `AttendanceRulesService`. */
@Module({
  imports: [AppSettingsModule],
  controllers: [AttendanceRulesController],
  providers: [AttendanceRulesService],
  exports: [AttendanceRulesService],
})
export class AttendanceRulesModule {}
