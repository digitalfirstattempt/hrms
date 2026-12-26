import { Module } from '@nestjs/common';
import { IntegrationsModule } from '../integrations/integrations.module.js';
import { FileStorageService } from '../common/file-storage.service.js';
import { CandidateFieldsController } from './candidate-fields.controller.js';
import { CustomFieldsModule } from '../custom-fields/custom-fields.module.js';
import { CandidateHistoryController } from './candidate-history.controller.js';
import { CandidateHistoryService } from './candidate-history.service.js';
import { CandidateMergeController } from './candidate-merge.controller.js';
import { CandidateMergeService } from './candidate-merge.service.js';
import { CandidateReassignController } from './candidate-reassign.controller.js';
import { CandidateReassignService } from './candidate-reassign.service.js';
import { CandidateNotesController } from './candidate-notes.controller.js';
import { CandidateNotesService } from './candidate-notes.service.js';
import { CandidatesController } from './candidates.controller.js';
import { CandidatesService } from './candidates.service.js';
import { PartnerCandidatesController } from './partner-candidates.controller.js';
import { PartnerCandidatesService } from './partner-candidates.service.js';
import { ReengagementController } from './reengagement.controller.js';
import { ReengagementService } from './reengagement.service.js';
import { LimitsModule } from '../limits/limits.module.js';

@Module({
  imports: [LimitsModule, IntegrationsModule, CustomFieldsModule],
  controllers: [
    CandidatesController,
    CandidateFieldsController,
    CandidateNotesController,
    CandidateHistoryController,
    CandidateMergeController,
    CandidateReassignController,
    ReengagementController,
    PartnerCandidatesController,
  ],
  providers: [
    CandidatesService,
    CandidateNotesService,
    CandidateHistoryService,
    CandidateMergeService,
    CandidateReassignService,
    ReengagementService,
    PartnerCandidatesService,
    FileStorageService,
  ],
  exports: [CandidatesService],
})
export class CandidatesModule {}
