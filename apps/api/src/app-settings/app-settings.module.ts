import { Module } from '@nestjs/common';
import { APP_SETTINGS } from '@fa/shared';
import { AppSettingsController } from './app-settings.controller.js';
import {
  APP_SETTING_DEFINITIONS,
  AppSettingsService,
} from './app-settings.service.js';

/** Import this module to inject `AppSettingsService` (T-740, D-072). */
@Module({
  controllers: [AppSettingsController],
  providers: [
    { provide: APP_SETTING_DEFINITIONS, useValue: APP_SETTINGS },
    AppSettingsService,
  ],
  exports: [AppSettingsService],
})
export class AppSettingsModule {}
