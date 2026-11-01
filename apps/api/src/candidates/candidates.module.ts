import { Module } from '@nestjs/common';
import { FileStorageService } from '../common/file-storage.service.js';
import { CandidateHistoryController } from './candidate-history.controller.js';
import { CandidateHistoryService } from './candidate-history.service.js';
import { CandidateNotesController } from './candidate-notes.controller.js';
import { CandidateNotesService } from './candidate-notes.service.js';
import { CandidatesController } from './candidates.controller.js';
import { CandidatesService } from './candidates.service.js';

@Module({
  controllers: [
    CandidatesController,
    CandidateNotesController,
    CandidateHistoryController,
  ],
  providers: [
    CandidatesService,
    CandidateNotesService,
    CandidateHistoryService,
    FileStorageService,
  ],
  exports: [CandidatesService],
})
export class CandidatesModule {}
