import { Module } from '@nestjs/common';
import { RequirementPipelineService } from './requirement-pipeline.service.js';
import { RequirementsController } from './requirements.controller.js';
import { RequirementsService } from './requirements.service.js';

@Module({
  controllers: [RequirementsController],
  providers: [RequirementsService, RequirementPipelineService],
})
export class RequirementsModule {}
