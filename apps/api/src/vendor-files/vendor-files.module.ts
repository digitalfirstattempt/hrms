import { Module } from '@nestjs/common';
import { FileStorageService } from '../common/file-storage.service.js';
import { LimitsModule } from '../limits/limits.module.js';
import {
  VendorAllDocumentsController,
  VendorFilesController,
} from './vendor-files.controller.js';
import { VendorFilesService } from './vendor-files.service.js';
import { VendorPortalFilesController } from './vendor-portal-files.controller.js';

/** Files kept on a vendor (T-2461, D-22461): staff side, the combined "All documents" read and the vendor portal's own. */
@Module({
  imports: [LimitsModule],
  controllers: [
    VendorFilesController,
    VendorAllDocumentsController,
    VendorPortalFilesController,
  ],
  providers: [VendorFilesService, FileStorageService],
})
export class VendorFilesModule {}
