import { Module } from '@nestjs/common';
import { IntegrationsModule } from '../integrations/integrations.module.js';
import { SubmissionsModule } from '../submissions/submissions.module.js';
import { CandidatesModule } from '../candidates/candidates.module.js';
import { CandidateImportController } from './candidate-import.controller.js';
import { CandidateImportService } from './candidate-import.service.js';

@Module({
  imports: [CandidatesModule, IntegrationsModule, SubmissionsModule],
  controllers: [CandidateImportController],
  providers: [CandidateImportService],
})
export class CandidateImportModule {}
