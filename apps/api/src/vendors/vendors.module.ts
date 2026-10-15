import { Module } from '@nestjs/common';
import { FileStorageService } from '../common/file-storage.service.js';
import { VendorRequirementsService } from './vendor-requirements.service.js';
import { VendorAgreementService } from './vendor-agreement.service.js';
import { VendorPerformanceService } from './vendor-performance.service.js';
import { VendorsController } from './vendors.controller.js';
import { VendorsService } from './vendors.service.js';

@Module({
  controllers: [VendorsController],
  providers: [
    VendorsService,
    VendorPerformanceService,
    VendorAgreementService,
    VendorRequirementsService,
    FileStorageService,
  ],
})
export class VendorsModule {}
