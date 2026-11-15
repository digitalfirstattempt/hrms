import { Module } from '@nestjs/common';
import { CandidatesModule } from '../candidates/candidates.module.js';
import { IntegrationsModule } from '../integrations/integrations.module.js';
import { SubmissionsModule } from '../submissions/submissions.module.js';
import { VendorsModule } from '../vendors/vendors.module.js';
import { VendorVisibilityModule } from '../vendor-visibility/vendor-visibility.module.js';
import { VendorPortalProfileController } from './vendor-portal-profile.controller.js';
import { VendorPortalSeatsController } from './vendor-portal-seats.controller.js';
import { VendorPortalSeatsService } from './vendor-portal-seats.service.js';
import { VendorPortalVerificationController } from './vendor-portal-verification.controller.js';
import { VendorPortalRequirementsController } from './vendor-portal-requirements.controller.js';
import { VendorPortalRequirementsService } from './vendor-portal-requirements.service.js';
import { VendorPortalController } from './vendor-portal.controller.js';
import { VendorPortalService } from './vendor-portal.service.js';

@Module({
  imports: [
    CandidatesModule,
    SubmissionsModule,
    VendorVisibilityModule,
    IntegrationsModule,
    VendorsModule,
  ],
  controllers: [
    VendorPortalController,
    VendorPortalRequirementsController,
    VendorPortalVerificationController,
    VendorPortalSeatsController,
    VendorPortalProfileController,
  ],
  providers: [
    VendorPortalService,
    VendorPortalRequirementsService,
    VendorPortalSeatsService,
  ],
})
export class VendorPortalModule {}
