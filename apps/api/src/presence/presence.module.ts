import { Module } from '@nestjs/common';
import { AppSettingsModule } from '../app-settings/app-settings.module.js';
import { PresenceService } from './presence.service.js';

/** Import this module to record activity or read presence (T-798, D-TBD). */
@Module({
  imports: [AppSettingsModule],
  providers: [PresenceService],
  exports: [PresenceService],
})
export class PresenceModule {}
