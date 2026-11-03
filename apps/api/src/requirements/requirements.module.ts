import { Module } from '@nestjs/common';
import { RequirementPipelineService } from './requirement-pipeline.service.js';
import { RequirementsController } from './requirements.controller.js';
import { VacancyInventoryService } from './vacancy-inventory.service.js';
import { RequirementsService } from './requirements.service.js';

@Module({
  controllers: [RequirementsController],
  providers: [
    RequirementsService,
    RequirementPipelineService,
    VacancyInventoryService,
  ],
})
export class RequirementsModule {}
