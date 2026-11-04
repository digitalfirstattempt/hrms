import { Module } from '@nestjs/common';
import { AppSettingsModule } from '../app-settings/app-settings.module.js';
import { FileStorageService } from '../common/file-storage.service.js';
import { CandidatePrivacyController } from './candidate-privacy.controller.js';
import { ConsentService } from './consent.service.js';
import { PrivacyAdminController } from './privacy-admin.controller.js';
import { PrivacyRequestsService } from './privacy-requests.service.js';

/** Candidate consent, data subject requests and the privacy review list (T-839, F-106). */
@Module({
  imports: [AppSettingsModule],
  controllers: [CandidatePrivacyController, PrivacyAdminController],
  providers: [ConsentService, PrivacyRequestsService, FileStorageService],
})
export class CandidatePrivacyModule {}
