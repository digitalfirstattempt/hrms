import { Module } from '@nestjs/common';
import { IntegrationsModule } from '../integrations/integrations.module.js';
import { FileStorageService } from '../common/file-storage.service.js';
import { CandidateHistoryController } from './candidate-history.controller.js';
import { CandidateHistoryService } from './candidate-history.service.js';
import { CandidateNotesController } from './candidate-notes.controller.js';
import { CandidateNotesService } from './candidate-notes.service.js';
import { CandidatesController } from './candidates.controller.js';
import { CandidatesService } from './candidates.service.js';
import { ReengagementController } from './reengagement.controller.js';
import { ReengagementService } from './reengagement.service.js';

@Module({
  imports: [IntegrationsModule],
  controllers: [
    CandidatesController,
    CandidateNotesController,
    CandidateHistoryController,
    ReengagementController,
  ],
  providers: [
    CandidatesService,
    CandidateNotesService,
    CandidateHistoryService,
    ReengagementService,
    FileStorageService,
  ],
  exports: [CandidatesService],
})
export class CandidatesModule {}
