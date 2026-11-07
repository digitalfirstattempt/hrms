import { Module } from '@nestjs/common';
import { PipelineConfigController } from './pipeline-config.controller.js';
import { PipelineConfigService } from './pipeline-config.service.js';

@Module({
  controllers: [PipelineConfigController],
  providers: [PipelineConfigService],
})
export class PipelineConfigModule {}
