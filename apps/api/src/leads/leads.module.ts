import { Module } from '@nestjs/common';
import { IntegrationsModule } from '../integrations/integrations.module.js';
import { CandidatesModule } from '../candidates/candidates.module.js';
import { SubmissionsModule } from '../submissions/submissions.module.js';
import { LeadsController } from './leads.controller.js';
import { LeadsService } from './leads.service.js';

@Module({
  imports: [CandidatesModule, SubmissionsModule, IntegrationsModule],
  controllers: [LeadsController],
  providers: [LeadsService],
})
export class LeadsModule {}
