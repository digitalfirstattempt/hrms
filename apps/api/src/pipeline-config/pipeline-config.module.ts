import { Module } from '@nestjs/common';
import { CustomStagesService } from './custom-stages.service.js';
import { PipelineConfigController } from './pipeline-config.controller.js';
import { PipelineConfigService } from './pipeline-config.service.js';

@Module({
  controllers: [PipelineConfigController],
  providers: [PipelineConfigService, CustomStagesService],
})
export class PipelineConfigModule {}
