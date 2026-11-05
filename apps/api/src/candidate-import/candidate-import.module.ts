import { Module } from '@nestjs/common';
import { CandidatesModule } from '../candidates/candidates.module.js';
import { CandidateImportController } from './candidate-import.controller.js';
import { CandidateImportService } from './candidate-import.service.js';

@Module({
  imports: [CandidatesModule],
  controllers: [CandidateImportController],
  providers: [CandidateImportService],
})
export class CandidateImportModule {}
