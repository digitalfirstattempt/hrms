import { Module } from '@nestjs/common';
import { FileStorageService } from '../common/file-storage.service.js';
import { LimitsModule } from '../limits/limits.module.js';
import {
  AgencyBrandingController,
  PlatformAgencyBrandingController,
} from './agency-branding.controller.js';
import { AgencyBrandingService } from './agency-branding.service.js';

/** An agency's invoice look and mail wording (T-827, D-690 to D-692). Import it for `AgencyBrandingService`. */
@Module({
  imports: [LimitsModule],
  controllers: [AgencyBrandingController, PlatformAgencyBrandingController],
  providers: [AgencyBrandingService, FileStorageService],
  exports: [AgencyBrandingService],
})
export class AgencyBrandingModule {}
