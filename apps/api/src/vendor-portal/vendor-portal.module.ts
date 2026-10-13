import { Module } from '@nestjs/common';
import { CandidatesModule } from '../candidates/candidates.module.js';
import { VendorPortalController } from './vendor-portal.controller.js';
import { VendorPortalService } from './vendor-portal.service.js';

@Module({
  imports: [CandidatesModule],
  controllers: [VendorPortalController],
  providers: [VendorPortalService],
})
export class VendorPortalModule {}
