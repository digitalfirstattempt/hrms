import { Module } from '@nestjs/common';
import { FileStorageService } from '../common/file-storage.service.js';
import { CandidatesController } from './candidates.controller.js';
import { CandidatesService } from './candidates.service.js';

@Module({
  controllers: [CandidatesController],
  providers: [CandidatesService, FileStorageService],
  exports: [CandidatesService],
})
export class CandidatesModule {}
