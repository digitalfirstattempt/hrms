import { Module } from '@nestjs/common';
import { FileStorageService } from '../common/file-storage.service.js';
import { VendorDocumentRequestsController } from './vendor-document-requests.controller.js';
import { VendorDocumentRequestsService } from './vendor-document-requests.service.js';
import { VendorPortalDocumentRequestsController } from './vendor-portal-document-requests.controller.js';
import { VendorPortalDocumentRequestsService } from './vendor-portal-document-requests.service.js';
import { LimitsModule } from '../limits/limits.module.js';
import { VendorsModule } from '../vendors/vendors.module.js';

/** Vendor document correction and resubmission (T-877, F-144, D-333 to D-335): staff side and the vendor portal's own. */
@Module({
  imports: [LimitsModule, VendorsModule],
  controllers: [
    VendorDocumentRequestsController,
    VendorPortalDocumentRequestsController,
  ],
  providers: [
    VendorDocumentRequestsService,
    VendorPortalDocumentRequestsService,
    FileStorageService,
  ],
})
export class VendorDocumentRequestsModule {}
