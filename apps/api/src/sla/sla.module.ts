import { Module } from '@nestjs/common';
import { AppSettingsModule } from '../app-settings/app-settings.module.js';
import { SlaController } from './sla.controller.js';
import { SlaService } from './sla.service.js';

@Module({
  imports: [AppSettingsModule],
  controllers: [SlaController],
  providers: [SlaService],
})
export class SlaModule {}
