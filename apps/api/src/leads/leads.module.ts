import { Module } from '@nestjs/common';
import { CandidatesModule } from '../candidates/candidates.module.js';
import { LeadsController } from './leads.controller.js';
import { LeadsService } from './leads.service.js';

@Module({
  imports: [CandidatesModule],
  controllers: [LeadsController],
  providers: [LeadsService],
})
export class LeadsModule {}
