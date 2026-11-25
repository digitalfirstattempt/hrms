import { Module } from '@nestjs/common';
import { FileStorageService } from '../common/file-storage.service.js';
import { VendorDocumentsService } from './vendor-documents.service.js';
import { VendorRequirementsService } from './vendor-requirements.service.js';
import { VendorAgreementFileService } from './vendor-agreement-file.service.js';
import { VendorAgreementService } from './vendor-agreement.service.js';
import { VendorPerformanceService } from './vendor-performance.service.js';
import { VendorIdentityService } from './vendor-identity.service.js';
import { VendorCommercialService } from './vendor-commercial.service.js';
import { VendorVerificationService } from './vendor-verification.service.js';
import { VendorAgreementTermsController } from './vendor-agreement-terms.controller.js';
import { VendorAgreementTermsService } from './vendor-agreement-terms.service.js';
import { VendorDraftsController } from './vendor-drafts.controller.js';
import { VendorDraftsService } from './vendor-drafts.service.js';
import { VendorRecruitersController } from './vendor-recruiters.controller.js';
import { VendorRecruitersService } from './vendor-recruiters.service.js';
import { VendorCoverRunner } from './vendor-cover-runner.js';
import { VendorCoversController } from './vendor-covers.controller.js';
import { VendorCoversService } from './vendor-covers.service.js';
import { VendorSeatsController } from './vendor-seats.controller.js';
import { VendorSeatsService } from './vendor-seats.service.js';
import { VendorsController } from './vendors.controller.js';
import { VendorsService } from './vendors.service.js';
import { LimitsModule } from '../limits/limits.module.js';

@Module({
  imports: [LimitsModule],
  controllers: [
    VendorAgreementTermsController,
    VendorDraftsController,
    VendorRecruitersController,
    VendorCoversController,
    VendorsController,
    VendorSeatsController,
  ],
  providers: [
    VendorsService,
    VendorSeatsService,
    VendorRecruitersService,
    VendorCoversService,
    VendorCoverRunner,
    VendorDraftsService,
    VendorAgreementTermsService,
    VendorPerformanceService,
    VendorAgreementService,
    VendorAgreementFileService,
    VendorDocumentsService,
    VendorRequirementsService,
    VendorIdentityService,
    VendorVerificationService,
    VendorCommercialService,
    FileStorageService,
  ],
  exports: [
    VendorDocumentsService,
    VendorIdentityService,
    VendorAgreementTermsService,
    VendorsService,
    VendorCoverRunner,
  ],
})
export class VendorsModule {}
