import { Module } from '@nestjs/common';
import { AttendanceController } from './attendance.controller.js';
import { AttendanceService } from './attendance.service.js';
import { LeavesController } from './leaves.controller.js';
import { LeavesService } from './leaves.service.js';

/** Attendance and leave (T-402, D-029): both live under the `attendance` NavItem. */
@Module({
  controllers: [AttendanceController, LeavesController],
  providers: [AttendanceService, LeavesService],
})
export class AttendanceModule {}
