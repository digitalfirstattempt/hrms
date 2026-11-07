import { Module } from '@nestjs/common';
import { IntegrationsModule } from '../integrations/integrations.module.js';
import { FileStorageService } from '../common/file-storage.service.js';
import { CandidateFieldsController } from './candidate-fields.controller.js';
import { CandidateFieldsService } from './candidate-fields.service.js';
import { CandidateHistoryController } from './candidate-history.controller.js';
import { CandidateHistoryService } from './candidate-history.service.js';
import { CandidateMergeController } from './candidate-merge.controller.js';
import { CandidateMergeService } from './candidate-merge.service.js';
import { CandidateNotesController } from './candidate-notes.controller.js';
import { CandidateNotesService } from './candidate-notes.service.js';
import { CandidatesController } from './candidates.controller.js';
import { CandidatesService } from './candidates.service.js';
import { ReengagementController } from './reengagement.controller.js';
import { ReengagementService } from './reengagement.service.js';
import { LimitsModule } from '../limits/limits.module.js';

@Module({
  imports: [LimitsModule, IntegrationsModule],
  controllers: [
    CandidatesController,
    CandidateFieldsController,
    CandidateNotesController,
    CandidateHistoryController,
    CandidateMergeController,
    ReengagementController,
  ],
  providers: [
    CandidatesService,
    CandidateFieldsService,
    CandidateNotesService,
    CandidateHistoryService,
    CandidateMergeService,
    ReengagementService,
    FileStorageService,
  ],
  exports: [CandidatesService],
})
export class CandidatesModule {}
