import { Module } from '@nestjs/common';
import { IntegrationsModule } from '../integrations/integrations.module.js';
import { StageRequestsController } from './stage-requests.controller.js';
import { StageRequestsService } from './stage-requests.service.js';

@Module({
  imports: [IntegrationsModule],
  controllers: [StageRequestsController],
  providers: [StageRequestsService],
})
export class StageRequestsModule {}
