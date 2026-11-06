import { Module } from '@nestjs/common';
import { CandidatesModule } from '../candidates/candidates.module.js';
import { SubmissionsModule } from '../submissions/submissions.module.js';
import { VendorVisibilityModule } from '../vendor-visibility/vendor-visibility.module.js';
import { VendorPortalVerificationController } from './vendor-portal-verification.controller.js';
import { VendorPortalRequirementsController } from './vendor-portal-requirements.controller.js';
import { VendorPortalRequirementsService } from './vendor-portal-requirements.service.js';
import { VendorPortalController } from './vendor-portal.controller.js';
import { VendorPortalService } from './vendor-portal.service.js';

@Module({
  imports: [CandidatesModule, SubmissionsModule, VendorVisibilityModule],
  controllers: [
    VendorPortalController,
    VendorPortalRequirementsController,
    VendorPortalVerificationController,
  ],
  providers: [VendorPortalService, VendorPortalRequirementsService],
})
export class VendorPortalModule {}
