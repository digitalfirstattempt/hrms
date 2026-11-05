import { Module } from '@nestjs/common';
import { FileStorageService } from '../common/file-storage.service.js';
import { VendorDocumentsService } from './vendor-documents.service.js';
import { VendorRequirementsService } from './vendor-requirements.service.js';
import { VendorAgreementService } from './vendor-agreement.service.js';
import { VendorPerformanceService } from './vendor-performance.service.js';
import { VendorIdentityService } from './vendor-identity.service.js';
import { VendorCommercialService } from './vendor-commercial.service.js';
import { VendorVerificationService } from './vendor-verification.service.js';
import { VendorsController } from './vendors.controller.js';
import { VendorsService } from './vendors.service.js';

@Module({
  controllers: [VendorsController],
  providers: [
    VendorsService,
    VendorPerformanceService,
    VendorAgreementService,
    VendorDocumentsService,
    VendorRequirementsService,
    VendorIdentityService,
    VendorVerificationService,
    VendorCommercialService,
    FileStorageService,
  ],
})
export class VendorsModule {}
