import { Module } from '@nestjs/common';
import { CandidatesModule } from '../candidates/candidates.module.js';
import { FileStorageService } from '../common/file-storage.service.js';
import { IntegrationsModule } from '../integrations/integrations.module.js';
import { SubmissionsModule } from '../submissions/submissions.module.js';
import { VendorsModule } from '../vendors/vendors.module.js';
import { VendorVisibilityModule } from '../vendor-visibility/vendor-visibility.module.js';
import { VendorPortalNotificationsController } from './vendor-portal-notifications.controller.js';
import { VendorPortalNotificationsService } from './vendor-portal-notifications.service.js';
import { VendorPortalIdentityController } from './vendor-portal-identity.controller.js';
import { VendorPortalProfileController } from './vendor-portal-profile.controller.js';
import { VendorPortalSlaController } from './vendor-portal-sla.controller.js';
import { VendorPortalSlaService } from './vendor-portal-sla.service.js';
import { AppSettingsModule } from '../app-settings/app-settings.module.js';
import { VendorPortalSeatsController } from './vendor-portal-seats.controller.js';
import { VendorPortalSeatsService } from './vendor-portal-seats.service.js';
import { VendorPortalVerificationController } from './vendor-portal-verification.controller.js';
import { VendorPortalRequirementsController } from './vendor-portal-requirements.controller.js';
import { VendorPortalRequirementsService } from './vendor-portal-requirements.service.js';
import { VendorPortalTrendsController } from './vendor-portal-trends.controller.js';
import { VendorPortalTrendsService } from './vendor-portal-trends.service.js';
import { VendorPortalController } from './vendor-portal.controller.js';
import { VendorPortalService } from './vendor-portal.service.js';

@Module({
  imports: [
    CandidatesModule,
    SubmissionsModule,
    VendorVisibilityModule,
    IntegrationsModule,
    VendorsModule,
    AppSettingsModule,
  ],
  controllers: [
    VendorPortalController,
    VendorPortalRequirementsController,
    VendorPortalVerificationController,
    VendorPortalSeatsController,
    VendorPortalProfileController,
    VendorPortalIdentityController,
    VendorPortalSlaController,
    VendorPortalTrendsController,
    VendorPortalNotificationsController,
  ],
  providers: [
    FileStorageService,
    VendorPortalService,
    VendorPortalRequirementsService,
    VendorPortalSeatsService,
    VendorPortalSlaService,
    VendorPortalTrendsService,
    VendorPortalNotificationsService,
  ],
})
export class VendorPortalModule {}
