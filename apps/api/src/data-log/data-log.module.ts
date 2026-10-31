import { Module } from '@nestjs/common';
import { DataLogController } from './data-log.controller.js';
import { DataLogService } from './data-log.service.js';

@Module({
  controllers: [DataLogController],
  providers: [DataLogService],
})
export class DataLogModule {}
