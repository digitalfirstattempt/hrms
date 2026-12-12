import { Module } from '@nestjs/common';
import { AppSettingsModule } from '../app-settings/app-settings.module.js';
import { FileStorageService } from '../common/file-storage.service.js';
import { AllClientEscalationsController } from './all-client-escalations.controller.js';
import { ClientAgreementsController } from './client-agreements.controller.js';
import { ClientAgreementsService } from './client-agreements.service.js';
import { ClientDocumentsController } from './client-documents.controller.js';
import { ClientDocumentsService } from './client-documents.service.js';
import { ClientGstCertificatesController } from './client-gst-certificates.controller.js';
import { ClientGstCertificatesService } from './client-gst-certificates.service.js';
import {
  AgreementRenewalsController,
  ClientAgreementRenewalsController,
} from './client-agreement-renewals.controller.js';
import { ClientAgreementRenewalsService } from './client-agreement-renewals.service.js';
import {
  ClientRateEscalationsController,
  RateEscalationsController,
} from './client-rate-escalations.controller.js';
import { ClientRateEscalationsService } from './client-rate-escalations.service.js';
import { ClientCoverRunner } from './client-cover-runner.js';
import { ClientCoversController } from './client-covers.controller.js';
import { ClientCoversService } from './client-covers.service.js';
import { FeeRevisionSyncRunner } from './fee-revision-sync-runner.js';
import { RateEscalationNoticeRunner } from './rate-escalation-notice-runner.js';
import { RateEscalationNoticesService } from './rate-escalation-notices.service.js';
import { ClientBillingMinimumController } from './client-billing-minimum.controller.js';
import { ClientCustomFieldsController } from './client-custom-fields.controller.js';
import { ClientCustomFieldsService } from './client-custom-fields.service.js';
import { ClientSubmissionFieldsController } from './client-submission-fields.controller.js';
import { ClientSubmissionFieldsService } from './client-submission-fields.service.js';
import { ClientBillingMinimumService } from './client-billing-minimum.service.js';
import { ClientMinimumRequestsService } from './client-minimum-requests.service.js';
import { ClientSiteBillingController } from './client-site-billing.controller.js';
import { ClientSiteBillingService } from './client-site-billing.service.js';
import { ClientCommercialController } from './client-commercial.controller.js';
import { ClientCommercialService } from './client-commercial.service.js';
import { ClientContactsController } from './client-contacts.controller.js';
import { ClientContactsService } from './client-contacts.service.js';
import { ClientEscalationsController } from './client-escalations.controller.js';
import { ClientEscalationsService } from './client-escalations.service.js';
import { FeeRevisionsController } from './fee-revisions.controller.js';
import { FeeRevisionsService } from './fee-revisions.service.js';
import { ClientsController } from './clients.controller.js';
import { OnboardingOwnerController } from './onboarding-owner.controller.js';
import { OnboardingOwnerService } from './onboarding-owner.service.js';
import { ClientsService } from './clients.service.js';
import { LimitsModule } from '../limits/limits.module.js';

@Module({
  imports: [LimitsModule, AppSettingsModule],
  controllers: [
    ClientsController,
    ClientCoversController,
    OnboardingOwnerController,
    ClientCommercialController,
    ClientBillingMinimumController,
    ClientSubmissionFieldsController,
    ClientCustomFieldsController,
    ClientSiteBillingController,
    FeeRevisionsController,
    ClientContactsController,
    ClientAgreementsController,
    ClientDocumentsController,
    ClientGstCertificatesController,
    ClientEscalationsController,
    AllClientEscalationsController,
    ClientAgreementRenewalsController,
    AgreementRenewalsController,
    ClientRateEscalationsController,
    RateEscalationsController,
  ],
  providers: [
    ClientsService,
    OnboardingOwnerService,
    ClientCommercialService,
    ClientBillingMinimumService,
    ClientMinimumRequestsService,
    ClientSubmissionFieldsService,
    ClientCustomFieldsService,
    ClientSiteBillingService,
    FeeRevisionsService,
    ClientContactsService,
    ClientEscalationsService,
    ClientAgreementsService,
    ClientDocumentsService,
    ClientGstCertificatesService,
    ClientAgreementRenewalsService,
    ClientRateEscalationsService,
    RateEscalationNoticesService,
    RateEscalationNoticeRunner,
    FeeRevisionSyncRunner,
    ClientCoversService,
    ClientCoverRunner,
    FileStorageService,
  ],
  exports: [
    ClientsService,
    FeeRevisionsService,
    ClientBillingMinimumService,
    ClientSiteBillingService,
    RateEscalationNoticesService,
    RateEscalationNoticeRunner,
    FeeRevisionSyncRunner,
    ClientCoverRunner,
  ],
})
export class ClientsModule {}
