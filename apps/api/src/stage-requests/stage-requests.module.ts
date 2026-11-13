import { Module } from '@nestjs/common';
import { IntegrationsModule } from '../integrations/integrations.module.js';
import { MailModule } from '../mail/mail.module.js';
import { StageRequestsController } from './stage-requests.controller.js';
import { StageRequestsService } from './stage-requests.service.js';

@Module({
  imports: [IntegrationsModule, MailModule],
  controllers: [StageRequestsController],
  providers: [StageRequestsService],
})
export class StageRequestsModule {}
