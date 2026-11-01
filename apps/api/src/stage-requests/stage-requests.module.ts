import { Module } from '@nestjs/common';
import { StageRequestsController } from './stage-requests.controller.js';
import { StageRequestsService } from './stage-requests.service.js';

@Module({
  controllers: [StageRequestsController],
  providers: [StageRequestsService],
})
export class StageRequestsModule {}
